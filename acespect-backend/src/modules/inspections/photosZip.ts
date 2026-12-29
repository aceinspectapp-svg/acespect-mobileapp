import { NextFunction, Request, RequestHandler, Response } from 'express';
import { Readable } from 'node:stream';
import { ZipArchive } from 'archiver';
import { asyncHandler } from '../../utils/asyncHandler';
import { ApiError } from '../../utils/ApiError';
import { ZIP_LINK_SECONDS, signOriginalPhotosQuery, signSectionZipQuery, verifyOriginalPhotosSignature, verifySectionZipSignature } from '../../lib/mediaLinks';
import type { logSecurityEvent } from '../../lib/securityLog';
import type { PrintedPhotoNumbers } from '../../lib/reportPhotoNumbers';

type User = { id: string; role: string };

/** What the "download all photos" endpoints need from the outside, so a test can stand in for the database, storage and audit log. */
export interface ZipDeps {
  /** Throws unless the signed-in user may open the inspection the section belongs to (the same rule as viewing it in the web app). */
  assertCanViewSection: (sectionId: string, user: User) => Promise<void>;
  getSectionPhotos: (sectionId: string) => Promise<{ name: string; photos: string[] }>;
  fetchPhotoStream: (id: string) => Promise<{ body: unknown; contentType: string } | null>;
  audit: (e: Record<string, unknown>) => Promise<unknown>;
  logSecurityEvent: typeof logSecurityEvent;
  /** The normal sign-in check (sets req.user, or fails with 401). */
  requireAuth: RequestHandler;
}

/** A photo URL is this backend's own `/api/v1/media/:id` proxy link -- pull the id back off the end of it. */
const photoIdFromUrl = (url: string): string | null => /\/media\/([0-9a-f-]+)\/?(?:\?.*)?$/i.exec(url)?.[1] ?? null;

const noStore = (res: Response) => res.setHeader('Cache-Control', 'private, no-store');

export function makeSectionPhotosZip(deps: ZipDeps) {
  /**
   * Signed-in users get a link to the zip, after the same visibility check as opening the inspection. The web app's plain `<a href>` cannot
   * send the sign-in token, so the download itself is opened with this short-lived link.
   */
  const link = asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const sectionId = String(req.params.sectionId ?? '');
    if (!sectionId) throw ApiError.badRequest('Section id is required');
    await deps.assertCanViewSection(sectionId, req.user);
    noStore(res);
    res.status(200).json({ url: `/api/v1/inspections/sections/${sectionId}/photos.zip?${signSectionZipQuery(sectionId)}`, expiresInSeconds: ZIP_LINK_SECONDS });
  });

  /** Opens the download: a valid unexpired link (made above) passes; otherwise the caller must be signed in and allowed to see the inspection. */
  const access: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const sectionId = String(req.params.sectionId ?? '');
    if (verifySectionZipSignature(sectionId, req.query.e, req.query.s)) {
      res.locals.zipViaLink = true;
      return next();
    }
    if (!req.headers.authorization) {
      void deps.logSecurityEvent({ type: 'MEDIA_DENIED', detail: { zip: sectionId, hasSignature: req.query.s !== undefined }, ip: req.ip ?? null });
      return next(ApiError.unauthorized('Sign in, or open the download again from ACE SPECT.', 'NO_TOKEN'));
    }
    deps.requireAuth(req, res, next);
  };

  const download = asyncHandler(async (req: Request, res: Response) => {
    const sectionId = String(req.params.sectionId ?? '');
    if (!sectionId) throw ApiError.badRequest('Section id is required');
    const viaLink = res.locals.zipViaLink === true;
    if (!viaLink) {
      if (!req.user) throw ApiError.unauthorized();
      await deps.assertCanViewSection(sectionId, req.user);
    }
    const { name, photos } = await deps.getSectionPhotos(sectionId);
    if (photos.length === 0) throw ApiError.notFound('No additional photos for this section');

    await deps.audit({
      category: 'web', action: 'photos.download',
      ...(req.user ? {} : { actor: { id: null, name: 'Signed download link', type: 'user' } }),
      target: { type: 'Section', id: sectionId, label: name },
      message: `${photos.length} photo(s) downloaded as a zip`,
      metadata: { count: photos.length, authenticated: !!req.user, viaLink },
    });
    const fileName = `${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'section'}-photos.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    noStore(res);

    const archive = new ZipArchive({ zlib: { level: 9 } });
    archive.on('error', (err: Error) => res.destroy(err));
    archive.pipe(res);
    for (const [i, url] of photos.entries()) {
      const id = photoIdFromUrl(url);
      const stored = id ? await deps.fetchPhotoStream(id) : null;
      if (!stored) continue;
      // fetchPhotoStream hands back the raw WHATWG stream fetch() returns -- archiver wants a Node Readable.
      archive.append(Readable.fromWeb(stored.body as import('stream/web').ReadableStream), { name: `photo-${i + 1}.jpg` });
    }
    await archive.finalize();
  });

  return { link, access, download };
}

/** What the "download all original photos" endpoints need from the outside (see makeOriginalPhotosZip). */
export interface OriginalsZipDeps {
  /** Throws unless the signed-in user may open the inspection. */
  assertCanViewInspection: (inspectionId: string, user: User) => Promise<void>;
  getInspectionPhotos: (inspectionId: string) => Promise<{ jobNo: string | null; sections: { name: string; photoIds: string[] }[] }>;
  fetchOriginalPhoto: (id: string) => Promise<{ body: Readable; fileName: string; original: boolean } | null>;
  /** The photo numbers the latest report of the inspection printed (lib/reportPhotoNumbers.ts); null for a report made before they were kept. */
  getReportPhotoNumbers?: (inspectionId: string) => Promise<PrintedPhotoNumbers | null>;
  /** Which of these photos are deleted (lib/photoDeletion.ts): a report made before a photo was deleted still lists it; the zip does not. */
  deletedAmong?: (ids: string[]) => Promise<Set<string>>;
  audit: (e: Record<string, unknown>) => Promise<unknown>;
  logSecurityEvent: typeof logSecurityEvent;
  requireAuth: RequestHandler;
}

/** Folders of the zip laid out by the report's numbers (see planByReportNumbers). */
export const NOT_IN_REPORT = 'Not in report';
export const WITHOUT_NUMBER = 'In report without a number';

/** One file of the zip: which photo, and where it goes. `name` null: the photo's own current name (known once it is read). */
interface Entry { id: string; folder: string | null; name: string | null }

/**
 * The zip in the report's order, by the numbers the report printed: "Photo 012 - Driveway.jpg" for "Photo 12" (padded to the
 * number of digits of the last number, at least 3, so the files sort in report order), all at the top of the zip. The inspection's
 * other photos keep their current names: those the report shows without a number in "In report without a number", the rest in
 * "Not in report". A number whose photograph could not be read when the report was made is listed in MISSING PHOTOS.txt.
 */
export function planByReportNumbers(numbers: PrintedPhotoNumbers, sections: { name: string; photoIds: string[] }[], deleted: Set<string> = new Set()): { entries: Entry[]; unreadNumbers: number[] } {
  const sectionOf = new Map<string, string>();
  for (const s of sections) for (const id of s.photoIds) if (!sectionOf.has(id)) sectionOf.set(id, s.name);
  const width = Math.max(3, String(numbers.printed.length).length);
  const entries: Entry[] = [];
  const unreadNumbers: number[] = [];
  const printed = new Set<string>();
  numbers.printed.forEach((id, i) => {
    if (!id) { unreadNumbers.push(i + 1); return; }
    // Deleted since that report was made: not in the zip at all (the next report is numbered without it).
    if (deleted.has(id.toLowerCase())) return;
    printed.add(id);
    const section = zipName(sectionOf.get(id) ?? '', '');
    entries.push({ id, folder: null, name: `Photo ${String(i + 1).padStart(width, '0')}${section ? ` - ${section}` : ''}` });
  });
  const shown = new Set(numbers.unnumbered);
  for (const id of sections.flatMap((s) => s.photoIds)) {
    if (printed.has(id)) continue;
    printed.add(id); // once each
    entries.push({ id, folder: shown.has(id) ? WITHOUT_NUMBER : NOT_IN_REPORT, name: null });
  }
  return { entries, unreadNumbers };
}

/** A folder or file name inside the zip: no slashes or odd characters, never empty. */
const zipName = (raw: string, fallback: string): string => raw.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80) || fallback;

/** Shown to someone who opens an expired or altered report link in a browser (they are not signed in, so JSON would mean nothing to them). */
const EXPIRED_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Download link not available</title></head>
<body style="font-family: Inter, system-ui, sans-serif; color: #1a2a4a; padding: 48px 24px; text-align: center;">
<h1 style="font-size: 20px;">This download link is no longer available</h1>
<p style="font-size: 15px; color: #475569;">The link to the original photographs has expired or is not valid. Please contact Houspect for a new link.</p>
</body></html>`;

/**
 * "Download all original photos" for a whole inspection: one zip of every photo's full-quality original, one folder per section, in
 * report order. The report prints a long-lived signed link to it (ORIGINAL_PHOTOS_LINK_DAYS), so the client can download without an
 * account; a signed-in user who may open the inspection can also download it directly.
 *
 * The zip is streamed as each photo is read from storage, never held in memory, and the photos are stored, not compressed again
 * (JPEG/HEIC are already compressed -- recompressing a gigabyte gains nothing and costs the server time).
 */
export function makeOriginalPhotosZip(deps: OriginalsZipDeps) {
  /** The link to print in the report, after the same check as opening the inspection. `count` 0 means there is nothing to download. */
  const link = asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const inspectionId = String(req.params.id ?? '');
    if (!inspectionId) throw ApiError.badRequest('Inspection id is required');
    await deps.assertCanViewInspection(inspectionId, req.user);
    const { sections } = await deps.getInspectionPhotos(inspectionId);
    const count = sections.reduce((n, s) => n + s.photoIds.length, 0);
    const { query, expiresAt } = signOriginalPhotosQuery(inspectionId);
    noStore(res);
    res.status(200).json({ url: `/api/v1/inspections/${inspectionId}/original-photos.zip?${query}`, count, expiresAt: expiresAt.toISOString() });
  });

  /** A valid unexpired report link passes; otherwise the caller must be signed in (and is checked in `download`). */
  const access: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    const inspectionId = String(req.params.id ?? '');
    if (verifyOriginalPhotosSignature(inspectionId, req.query.e, req.query.s)) {
      res.locals.zipViaLink = true;
      return next();
    }
    if (!req.headers.authorization) {
      void deps.logSecurityEvent({ type: 'MEDIA_DENIED', detail: { originals: inspectionId, hasSignature: req.query.s !== undefined }, ip: req.ip ?? null });
      noStore(res);
      res.status(401).type('html').send(EXPIRED_PAGE);
      return;
    }
    deps.requireAuth(req, res, next);
  };

  const download = asyncHandler(async (req: Request, res: Response) => {
    const inspectionId = String(req.params.id ?? '');
    if (!inspectionId) throw ApiError.badRequest('Inspection id is required');
    const viaLink = res.locals.zipViaLink === true;
    if (!viaLink) {
      if (!req.user) throw ApiError.unauthorized();
      await deps.assertCanViewInspection(inspectionId, req.user);
    }
    const { jobNo, sections } = await deps.getInspectionPhotos(inspectionId);
    const count = sections.reduce((n, s) => n + s.photoIds.length, 0);
    if (count === 0) throw ApiError.notFound('This inspection has no photos');

    await deps.audit({
      category: 'web', action: 'photos.download_originals',
      ...(req.user ? {} : { actor: { id: null, name: 'Report download link', type: 'user' } }),
      target: { type: 'Inspection', id: inspectionId, label: jobNo ?? inspectionId },
      message: `${count} original photo(s) downloaded as a zip`,
      metadata: { count, authenticated: !!req.user, viaLink },
    });
    const job = (jobNo ?? '').replace(/[^a-z0-9.-]+/gi, '-').replace(/^-+|-+$/g, '') || 'inspection';
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${job}-original-photos.zip"`);
    noStore(res);

    const archive = new ZipArchive({ store: true });
    archive.on('error', (err: Error) => res.destroy(err));
    // A client that gives up half-way stops the work too.
    res.on('close', () => { if (!res.writableFinished) archive.abort(); });
    archive.pipe(res);
    const missing: string[] = [];
    // In the report's own numbers when the report that was made last kept them (lib/reportPhotoNumbers.ts).
    const numbers = deps.getReportPhotoNumbers ? await deps.getReportPhotoNumbers(inspectionId).catch(() => null) : null;
    if (numbers) {
      const deleted = deps.deletedAmong ? await deps.deletedAmong([...numbers.printed, ...numbers.unnumbered].filter(Boolean)) : new Set<string>();
      const { entries, unreadNumbers } = planByReportNumbers(numbers, sections, deleted);
      const used = new Set<string>();
      for (const entry of entries) {
        if (res.destroyed) return;
        const photo = await deps.fetchOriginalPhoto(entry.id).catch(() => null);
        if (!photo) { missing.push(entry.id); continue; }
        const own = zipName(photo.fileName, `${entry.id}.jpg`);
        const ext = /\.[a-z0-9]{1,5}$/i.exec(own)?.[0]?.toLowerCase() ?? '.jpg';
        let path = `${entry.folder ? `${entry.folder}/` : ''}${entry.name ? `${entry.name}${ext}` : own}`;
        if (used.has(path)) path = path.replace(/(\.[^./]*)?$/, `-${entry.id.slice(0, 8)}$1`);
        used.add(path);
        await new Promise<void>((resolve, reject) => {
          photo.body.once('end', resolve).once('error', reject);
          archive.append(photo.body, { name: path });
        }).catch(() => missing.push(entry.id));
      }
      if (unreadNumbers.length > 0) {
        archive.append(`The report could not show ${unreadNumbers.length === 1 ? 'this photograph' : 'these photographs'} when it was made, so ${unreadNumbers.length === 1 ? 'it is' : 'they are'} not in this download: Photo ${unreadNumbers.join(', ')}\n`, { name: 'PHOTOS NOT SHOWN IN THE REPORT.txt' });
      }
      if (missing.length > 0) {
        archive.append(`${missing.length} photo(s) could not be read from storage and are not in this download:\n${missing.join('\n')}\n`, { name: 'MISSING PHOTOS.txt' });
      }
      await archive.finalize();
      return;
    }
    const folders = new Set<string>();
    for (const [i, section] of sections.entries()) {
      let folder = `${String(i + 1).padStart(2, '0')} ${zipName(section.name, 'Section')}`;
      while (folders.has(folder)) folder += '_';
      folders.add(folder);
      const names = new Set<string>();
      for (const id of section.photoIds) {
        if (res.destroyed) return;
        const photo = await deps.fetchOriginalPhoto(id).catch(() => null);
        if (!photo) { missing.push(id); continue; }
        let name = zipName(photo.fileName, `${id}.jpg`);
        if (names.has(name)) name = name.replace(/(\.[^.]*)?$/, `-${id.slice(0, 8)}$1`);
        names.add(name);
        // One photo at a time: the next is read only once this one has gone into the zip, so memory stays flat however big the inspection.
        await new Promise<void>((resolve, reject) => {
          photo.body.once('end', resolve).once('error', reject);
          archive.append(photo.body, { name: `${folder}/${name}` });
        }).catch(() => missing.push(id));
      }
    }
    if (missing.length > 0) {
      archive.append(`${missing.length} photo(s) could not be read from storage and are not in this download:\n${missing.join('\n')}\n`, { name: 'MISSING PHOTOS.txt' });
    }
    await archive.finalize();
  });

  return { link, access, download };
}
