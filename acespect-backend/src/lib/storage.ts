import { createHash, randomUUID } from 'crypto';
import sharp from 'sharp';
import { optimizePhoto } from '../modules/web/photoEdit';
import { Readable } from 'stream';
import { env, isProd } from '../config/env';
import { ApiError } from '../utils/ApiError';
import { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import { azureConfigured, azureTarget, copyBlob, deleteBlob, ensureContainer, getBlob, listBlobNames, putBlob } from './blobStorage';
import { mergeFolder, resolveInspectionFolder, type EgnyteFs, type Resolution } from './egnyteJobFolders';

// Every photo used in the review UI and the generated report is resized to
// one consistent size at upload time -- this replaces the old manual
// "select all, right-click, Resize Pictures to Medium" desktop workflow.
// 1366x768 mirrors that tool's "Medium" preset; it keeps reports fast to
// generate without a visible quality loss.
const REPORT_MAX_WIDTH = 1366;
const REPORT_MAX_HEIGHT = 768;
const REPORT_JPEG_QUALITY = 82;

/**
 * Egnyte Storage for inspection photos, via Egnyte's Public API. Express owns
 * the upload (long-lived API token) -- the mobile app never talks to Egnyte
 * directly, and the token never reaches the client. Egnyte's own shareable
 * links open a web viewer page rather than serving raw image bytes, so
 * uploadPhoto() hands back a URL on THIS backend (see media.routes.ts) which
 * proxies the file through using the same token.
 *
 * Folder layout: {EGNYTE_ROOT_FOLDER}/{inspectionId}/{sectionKey parts.../}{photoId}.jpg
 * -- one folder per inspection, then one subfolder per colon-separated part
 * of `sectionKey` (e.g. "internal_areas:ceilings" -> internal_areas/ceilings/),
 * so photos are browsable in Egnyte grouped by sub-area, not dumped into one
 * folder per section. `inspectionId`/`sectionKey` are optional on
 * `uploadPhoto()`: when absent (a caller with no section context) it falls
 * back to the old flat `{root}/inspections/{photoId}.jpg` layout.
 *
 * The public `/api/v1/media/:id` URL stays a plain opaque id either way --
 * it never leaks the folder structure to clients -- because the `photos`
 * table is a small id -> Egnyte-path index (see prisma/schema.prisma),
 * looked up on fetch.
 */
function egnyteBase(): string {
  return env.EGNYTE_BASE_URL || `https://${env.EGNYTE_DOMAIN}.egnyte.com`;
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${env.EGNYTE_API_TOKEN}` };
}

/** Local development only: with no Egnyte configured, files are kept in the `photos` table so the app and its tests still work. */
export const useDbStorage = (): boolean => !isStorageEnabled() && env.NODE_ENV !== 'production';

/**
 * Where files are kept. Azure Blob Storage is the default in production; Egnyte is still available (STORAGE_PROVIDER=egnyte) and is
 * the default elsewhere so existing local setups behave as before. With Azure an inspection's photos sit under {job number}/{section}/{photo}
 * in the container, so the office can find them by job number. The Egnyte batch folders do not apply. A photo that arrives before the job number
 * is known goes under {inspectionId}/ and is moved when the number is saved (settleBlobFolder).
 */
export const storageProvider = (): 'azure' | 'egnyte' => env.STORAGE_PROVIDER ?? (isProd ? 'azure' : 'egnyte');
const usesEgnyte = (): boolean => storageProvider() === 'egnyte';

export function isStorageEnabled(): boolean {
  return usesEgnyte() ? !!env.EGNYTE_DOMAIN && !!env.EGNYTE_API_TOKEN : azureConfigured();
}

/** Names the active provider and what it is pointed at, for the start-up log. */
export function storageDescription(): string {
  return usesEgnyte() ? 'Egnyte' : `Azure Blob Storage: ${azureTarget()}`;
}

/**
 * Outbound calls to Egnyte occasionally fail with a generic "fetch failed"
 * whose root cause (confirmed via logging, same symptom as the old Supabase
 * integration) is a transient DNS resolution miss (ENOTFOUND) from the
 * container's resolver -- the same host resolves fine moments before/after.
 * Node's fetch/undici doesn't retry DNS misses on its own, so a short bounded
 * retry absorbs the blip instead of failing the whole request.
 */
async function withRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (i < attempts - 1) await new Promise((r) => setTimeout(r, 300 * (i + 1)));
    }
  }
  throw lastErr;
}

/**
 * Every call to Egnyte goes through here. This Egnyte account allows about 2 requests a second ("Spike arrest violation",
 * HTTP 429), so calls are spaced out, and a 429 is waited out and retried rather than failing the photo upload.
 */
const MIN_GAP_MS = 550;
let nextSlot = 0;
export async function egnyteFetch(url: string, init: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const now = Date.now();
    const start = Math.max(now, nextSlot);
    nextSlot = start + MIN_GAP_MS;
    if (start > now) await new Promise((r) => setTimeout(r, start - now));
    const res = await fetch(url, init);
    if (res.status !== 429 || attempt >= 6) return res;
    await res.arrayBuffer().catch(() => undefined);
    nextSlot = Math.max(nextSlot, Date.now() + 1000 * (attempt + 1));
  }
}

/** Create the root inspection-photos folder if it doesn't exist. Safe to call on boot. */
export async function ensureBucket(): Promise<boolean> {
  if (!isStorageEnabled()) return false;
  if (!usesEgnyte()) {
    await ensureContainer();
    return true;
  }
  const path = encodeEgnytePath(env.EGNYTE_ROOT_FOLDER);
  const res = await withRetry(() =>
    fetch(`${egnyteBase()}/pubapi/v1/fs${path}`, {
      method: 'POST',
      headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add_folder' }),
    }),
  );
  // 200/201 created, 409 already exists -- both fine. This Egnyte instance
  // reports "already exists" as a 403 rather than 409, so check the body too
  // rather than trusting the status code alone. Anything else is a real problem.
  if (!res.ok && res.status !== 409) {
    const body = await res.text().catch(() => '');
    if (res.status === 403 && /already exists/i.test(body)) return true;
    throw new Error(`Failed to create Egnyte root folder (${res.status}): ${body}`);
  }
  return true;
}

/**
 * The Egnyte web-interface link to the folder where this job's photos are
 * saved -- `{EGNYTE_ROOT_FOLDER}/{job number}` (the folder is created under
 * the draft id and moved to the job number at submit, see
 * `renameInspectionFolder`; a job with no job number yet stays under its id).
 * Derived from the job number alone, so it is always the link for THIS job and
 * needs no per-job setup. Null when photo storage isn't configured.
 */
export function inspectionFolderUrl(jobNo: string | null | undefined, inspectionId: string, egnytePath?: string | null): string | null {
  if (!isStorageEnabled() || !usesEgnyte()) return null;
  // The resolved folder (inside its batch) when the job was placed; the old {root}/{job} guess for older records.
  if (egnytePath) return `${egnyteBase()}/app/index.do#storage/files/1${encodeEgnytePath(egnytePath.startsWith('/') ? egnytePath : `/${egnytePath}`)}`;
  const segment = safeSegment((jobNo ?? '').trim()) || safeSegment(inspectionId);
  const root = env.EGNYTE_ROOT_FOLDER.startsWith('/') ? env.EGNYTE_ROOT_FOLDER : `/${env.EGNYTE_ROOT_FOLDER}`;
  return `${egnyteBase()}/app/index.do#storage/files/1${encodeEgnytePath(`${root}/${segment}`)}`;
}

export interface UploadedPhoto {
  id: string;
  storageKey: string;
  url: string;
  /** SHA-256 of the stored (served) copy, so evidence can later be proven unchanged. */
  storedHash?: string;
}

/** Egnyte paths are slash-separated but each segment must be URI-encoded individually. */
function encodeEgnytePath(path: string): string {
  return path.split('/').map(encodeURIComponent).join('/');
}

/** Keep only characters safe as a single Egnyte path segment -- ids/section keys come from the client, never trust them verbatim in a path. */
function safeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
}

/**
 * A section key can be nested (e.g. "internal_areas:ceilings" for a photo
 * captured on the Ceilings sub-area of Internal Areas, or
 * "elevations:other_doors_ext" for the Other External Doors group) -- each
 * colon-separated segment becomes its own Egnyte subfolder, so photos land
 * grouped by sub-area rather than dumped into one flat per-section folder.
 */
function sectionFolderPath(sectionKey: string): string {
  return sectionKey
    .split(':')
    .map(safeSegment)
    .filter(Boolean)
    .join('/');
}

/**
 * The folder a QC project's files live in, named by the project's job number (the same way inspector inspections are named
 * by job number). A project without a job number, or whose job number another project also uses, gets a name that
 * cannot collide, so two projects never share a folder.
 */
export async function qcJobFolder(projectId: string): Promise<string> {
  const p = await prisma.qcProject.findUnique({ where: { id: projectId }, select: { id: true, name: true, jobNumber: true } });
  if (!p) return 'unassigned';
  const short = safeSegment(p.id).slice(0, 8);
  const job = safeSegment(p.jobNumber ?? '');
  if (!job) return `${safeSegment(p.name) || 'project'}_${short}`;
  const clash = await prisma.qcProject.count({ where: { id: { not: p.id }, jobNumber: { equals: p.jobNumber!, mode: 'insensitive' } } });
  return clash > 0 ? `${job}_${short}` : job;
}

/** The storage key of a file. In Azure it is the blob name (no leading slash, no Egnyte root); in Egnyte it is the full path. */
function photoPath(id: string, inspectionId: string | undefined, sectionKey: string | undefined, suffix = '', tenantId?: string, jobFolder?: string, destination?: string, name: string = id): string {
  const path = egnytePhotoPath(id, inspectionId, sectionKey, suffix, tenantId, jobFolder, destination, name);
  return usesEgnyte() ? path : path.replace(/^\/+/, '');
}

function egnytePhotoPath(id: string, inspectionId: string | undefined, sectionKey: string | undefined, suffix = '', tenantId?: string, jobFolder?: string, destination?: string, name: string = id): string {
  // An inspector's inspection whose job number is known: {batch}/{job}/{section}/{photo} (see lib/egnyteJobFolders.ts).
  if (destination && sectionKey) return `${destination}/${sectionFolderPath(sectionKey)}/${name}${suffix}`;
  if (destination) return `${destination}/${name}${suffix}`;
  // Client files live under their own folder so one client's files are never mixed with another's; a QC project's files
  // sit under its job-number folder instead.
  const base = usesEgnyte() ? env.EGNYTE_ROOT_FOLDER : '';
  const root = jobFolder
    ? `${base}/${safeSegment(jobFolder)}`
    : tenantId
      ? `${base}/tenants/${safeSegment(tenantId)}`
      : base;
  if (inspectionId && sectionKey) {
    return `${root}/${safeSegment(inspectionId)}/${sectionFolderPath(sectionKey)}/${name}${suffix}`;
  }
  return `${root}/inspections/${id}${suffix}`;
}

// ───────────────────────── Folder placement (see lib/egnyteJobFolders.ts for the rules) ─────────────────────────

const egnyteRoot = () => (env.EGNYTE_ROOT_FOLDER.startsWith('/') ? env.EGNYTE_ROOT_FOLDER : `/${env.EGNYTE_ROOT_FOLDER}`).replace(/\/+$/, '');

async function egnyteRequest(path: string, init: { method: string; body?: unknown; query?: string }): Promise<Response> {
  return withRetry(() =>
    egnyteFetch(`${egnyteBase()}/pubapi/v1/fs${encodeEgnytePath(path)}${init.query ?? ''}`, {
      method: init.method,
      headers: { ...authHeaders(), ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
    }),
  );
}

/** The Egnyte calls the folder rules need. */
export const egnyteFs: EgnyteFs = {
  async list(path) {
    const folders: string[] = [];
    const files: string[] = [];
    const page = 500;
    for (let offset = 0; ; offset += page) {
      const res = await egnyteRequest(path, { method: 'GET', query: `?list_content=true&count=${page}&offset=${offset}` });
      if (res.status === 404) return offset === 0 ? null : { folders, files };
      if (!res.ok) throw new Error(`Egnyte could not list ${path} (${res.status}): ${await res.text().catch(() => '')}`);
      const body = (await res.json()) as { folders?: { name: string }[]; files?: { name: string }[]; total_count?: number };
      for (const f of body.folders ?? []) folders.push(f.name);
      for (const f of body.files ?? []) files.push(f.name);
      if (offset + page >= (body.total_count ?? 0)) break;
    }
    return { folders, files };
  },
  async createFolder(path) {
    const res = await egnyteRequest(path, { method: 'POST', body: { action: 'add_folder' } });
    if (res.ok || res.status === 409) return;
    const body = await res.text().catch(() => '');
    // This Egnyte instance reports "already exists" as 403 (or 405) rather than 409.
    if ((res.status === 403 || res.status === 405) && /already exists/i.test(body)) return;
    throw new Error(`Egnyte could not create ${path} (${res.status}): ${body}`);
  },
  async move(from, to) {
    const res = await egnyteRequest(from, { method: 'POST', body: { action: 'move', destination: to } });
    if (!res.ok) throw new Error(`Egnyte could not move ${from} to ${to} (${res.status}): ${await res.text().catch(() => '')}`);
  },
  async deleteFolder(path) {
    const res = await egnyteRequest(path, { method: 'DELETE' });
    if (!res.ok && res.status !== 404) throw new Error(`Egnyte could not delete ${path} (${res.status}): ${await res.text().catch(() => '')}`);
  },
};

// One caller at a time per folder to create: in this process by chaining, across instances by a database advisory lock.
const localChains = new Map<string, Promise<unknown>>();
async function folderLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = localChains.get(key) ?? Promise.resolve();
  let release!: () => void;
  const mine = new Promise<void>((r) => { release = r; });
  const tail = previous.then(() => mine);
  localChains.set(key, tail);
  await previous.catch(() => undefined);
  try {
    return await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      return fn();
    }, { timeout: 60_000, maxWait: 60_000 });
  } finally {
    release();
    if (localChains.get(key) === tail) localChains.delete(key);
  }
}

const resolutionCache = new Map<string, { at: number; resolution: Resolution }>();
const resolutionInFlight = new Map<string, Promise<Resolution>>();
const CACHE_MS = 10 * 60 * 1000;

/**
 * The folder photos for this job go in, created if need be. `draftId` names the staging folder used when the job number cannot
 * be placed yet. Results are remembered briefly so a burst of uploads for one job lists Egnyte once, not once per photo.
 */
export async function resolveInspectionDestination(jobNo: string | null | undefined, draftId?: string, opts: { createJobFolder?: boolean; fresh?: boolean } = {}): Promise<Resolution> {
  const key = `${(jobNo ?? '').trim().toUpperCase()}|${draftId ?? ''}|${opts.createJobFolder === false ? 'nc' : 'c'}`;
  const hit = resolutionCache.get(key);
  if (!opts.fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.resolution;
  // Photos of one job arrive together: they share one lookup instead of each listing Egnyte.
  const running = resolutionInFlight.get(key);
  if (running) return running;
  const work = (async () => {
    const resolution = await resolveInspectionFolder(egnyteFs, egnyteRoot(), jobNo, { draftId, lock: folderLock, createJobFolder: opts.createJobFolder });
    if (resolution.status !== 'unassigned') resolutionCache.set(key, { at: Date.now(), resolution });
    return resolution;
  })().finally(() => resolutionInFlight.delete(key));
  resolutionInFlight.set(key, work);
  return work;
}

/** Move a folder into another (merging if the target exists) and repoint the photo index. Used by the one-off tidy-up script. */
export async function moveFolderAndRepoint(from: string, to: string): Promise<void> {
  await mergeFolder(egnyteFs, from, to);
  await prisma.$executeRaw`
    UPDATE photos
    SET "storageKey" = ${to} || substring("storageKey" from ${from.length + 1}::int)
    WHERE "storageKey" LIKE ${from + '/%'}
  `;
}

export const egnyteRootFolder = egnyteRoot;

/** The Azure folder of a job. Upper-cased so "v260950" and "V260950" are one folder (blob names are case sensitive). Nothing while there is no number. */
export function blobJobFolder(jobNo: string | null | undefined): string | undefined {
  const job = (jobNo ?? '').trim().toUpperCase();
  return job ? safeSegment(job) : undefined;
}

/** `wanted`, or the same name with the photo's id when another photo has it: two inspections of one job share its folder, and must not overwrite each other. */
async function freeKey(photoId: string, wanted: string): Promise<string> {
  const taken = await prisma.photo.findFirst({ where: { storageKey: wanted, id: { not: photoId } }, select: { id: true } });
  return taken ? wanted.replace(/\.jpg$/, `-${photoId.slice(0, 8)}.jpg`) : wanted;
}

/** Moves one photo and its full-quality original to `wanted`. The index is repointed before the old copies go, so the photo is never unreachable. */
async function moveBlobPhoto(photo: { id: string; storageKey: string }, wanted: string): Promise<void> {
  const target = await freeKey(photo.id, wanted);
  const oldBase = photo.storageKey.replace(/\.jpg$/, '');
  const newBase = target.replace(/\.jpg$/, '');
  const originals = await listBlobNames(`${oldBase}-original.`);
  if (!(await copyBlob(photo.storageKey, target))) return; // nothing there to move; the index keeps pointing where it did
  for (const original of originals) await copyBlob(original, `${newBase}${original.slice(oldBase.length)}`);
  await prisma.photo.update({ where: { id: photo.id }, data: { storageKey: target } });
  for (const old of [photo.storageKey, ...originals]) await deleteBlob(old);
}

/**
 * Azure: the job number is final (saved, or corrected by the office), so make sure the inspection's photos are in its job folder. Everything in
 * the inspection's own {inspectionId}/ folder moves. After a job number correction only this inspection's photos leave the old job folder
 * (`ownPhotoIds`), because another inspection of that job may share it. Safe to repeat. Null while there is no job number.
 */
async function settleBlobFolder(inspectionId: string, jobNo: string | null | undefined, previousPath: string | null | undefined, ownPhotoIds: string[]): Promise<Resolution | null> {
  const folder = blobJobFolder(jobNo);
  if (!folder) return null;
  const draftPrefix = `${safeSegment(inspectionId)}/`;
  const select = { id: true, storageKey: true } as const;
  const groups: Array<{ prefix: string; rows: Array<{ id: string; storageKey: string | null }> }> = [
    { prefix: draftPrefix, rows: await prisma.photo.findMany({ where: { storageKey: { startsWith: draftPrefix } }, select }) },
  ];
  if (previousPath && previousPath !== folder && ownPhotoIds.length > 0) {
    const prefix = `${previousPath}/`;
    groups.push({ prefix, rows: await prisma.photo.findMany({ where: { id: { in: ownPhotoIds }, storageKey: { startsWith: prefix } }, select }) });
  }
  for (const { prefix, rows } of groups) {
    for (const row of rows) if (row.storageKey) await moveBlobPhoto({ id: row.id, storageKey: row.storageKey }, `${folder}/${row.storageKey.slice(prefix.length)}`);
  }
  return { status: 'ok', path: folder, jobFolder: folder };
}

/**
 * Once the job number is final (submit, or an admin correcting it), put the inspection's photos where they belong: move them
 * out of the draft's own folder (older app builds upload there) or the _Unassigned staging folder into the job's folder, and
 * repoint the photo index. Safe to repeat. Returns where the inspection's folder is, or null when storage is not configured.
 */
export async function settleInspectionFolder(inspectionId: string, jobNo: string | null | undefined, previousPath?: string | null, ownPhotoIds: string[] = []): Promise<Resolution | null> {
  if (!isStorageEnabled()) return null;
  if (!usesEgnyte()) return settleBlobFolder(inspectionId, jobNo, previousPath, ownPhotoIds);
  const resolution = await resolveInspectionDestination(jobNo, inspectionId, { createJobFolder: false, fresh: true });
  if (resolution.status === 'unassigned') return resolution;

  const root = egnyteRoot();
  const seg = safeSegment(inspectionId);
  const sources = [`${root}/${seg}`, `${root}/_Unassigned/${seg}`, ...(previousPath && previousPath !== resolution.path ? [previousPath] : [])];
  for (const from of sources) {
    await mergeFolder(egnyteFs, from, resolution.path);
    await prisma.$executeRaw`
      UPDATE photos
      SET "storageKey" = ${resolution.path} || substring("storageKey" from ${from.length + 1}::int)
      WHERE "storageKey" LIKE ${from + '/%'}
    `;
  }
  // An inspection that never had photos still gets its folder, so the office finds it.
  await egnyteFs.createFolder(resolution.path);
  return resolution;
}

// ───────────────────────── Deleted photos (modules/web/deletedPhotos.service.ts) ─────────────────────────

/** Where the files of deleted photos are kept: beside the job folders, never inside one, so no job folder and no download has them. */
export const DELETED_FOLDER = '_Deleted';

/** On Egnyte a file moves in one call, into a folder that has to exist. */
async function moveEgnytePhoto(photo: { id: string; storageKey: string }, wanted: string): Promise<void> {
  const target = await freeKey(photo.id, wanted);
  const slash = photo.storageKey.lastIndexOf('/');
  const from = photo.storageKey.slice(0, slash);
  const file = photo.storageKey.slice(slash + 1);
  const files = (await egnyteFs.list(from))?.files ?? [];
  if (!files.includes(file)) return; // nothing there to move; the index keeps pointing where it did
  const root = egnyteRoot();
  const folders = target.slice(root.length + 1).split('/').slice(0, -1);
  for (let i = 1; i <= folders.length; i++) await egnyteFs.createFolder([root, ...folders.slice(0, i)].join('/'));
  await egnyteFs.move(photo.storageKey, target);
  await prisma.photo.update({ where: { id: photo.id }, data: { storageKey: target } });
  const [base, newBase] = [file, target].map((k) => k.replace(/\.jpg$/, '')) as [string, string];
  for (const f of files.filter((n) => n.startsWith(`${base}-original.`))) await egnyteFs.move(`${from}/${f}`, `${newBase}${f.slice(base.length)}`);
}

const photoMoves = new Map<string, Promise<void>>();
/** One move of a photo at a time: a deletion undone at once must not overtake itself. */
async function inTurn(id: string, move: () => Promise<void>): Promise<void> {
  const turn = (photoMoves.get(id) ?? Promise.resolve()).catch(() => undefined).then(move);
  photoMoves.set(id, turn);
  try {
    await turn;
  } finally {
    if (photoMoves.get(id) === turn) photoMoves.delete(id);
  }
}

/**
 * Puts the files of these photos where they belong: a deleted photo's (its report copy and its full-quality original) under
 * _Deleted/{the path it had}, a restored one's back where they were -- in `folder.to` when its job's folder was `folder.from` and has been
 * renamed since. The photo is out of reach (or back) whether or not this succeeds. Safe to repeat. Returns how many are still to be moved.
 */
export async function settleDeletedFiles(ids: string[], folder?: { from: string; to: string }): Promise<number> {
  ids.forEach(forgetPhoto);
  if (!isStorageEnabled()) return 0;
  const root = usesEgnyte() ? `${egnyteRoot()}/` : '';
  const apart = `${root}${DELETED_FOLDER}/`;
  let waiting = 0;
  const settle = async (id: string): Promise<void> => {
    const row = await prisma.photo.findUnique({ where: { id }, select: { storageKey: true, deletionId: true } });
    if (!row?.storageKey || !!row.deletionId === row.storageKey.startsWith(apart)) return;
    const photo = { id, storageKey: row.storageKey };
    let wanted = row.deletionId ? apart + (usesEgnyte() ? row.storageKey.slice(root.length) : row.storageKey.replace(/^\/+/, '')) : root + row.storageKey.slice(apart.length);
    if (!row.deletionId && folder && wanted.startsWith(`${folder.from}/`)) wanted = folder.to + wanted.slice(folder.from.length);
    await (usesEgnyte() ? moveEgnytePhoto(photo, wanted) : moveBlobPhoto(photo, wanted));
  };
  const queue = [...ids];
  await Promise.all(Array.from({ length: Math.min(6, ids.length) }, async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const photo = id;
      await inTurn(photo, () => settle(photo)).catch((err: unknown) => {
        waiting++;
        // eslint-disable-next-line no-console
        console.error(`⚠️  The files of photo ${photo} could not be moved yet.`, err);
      });
    }
  }));
  return waiting;
}

/** Writes one file to the active provider under the given key. */
async function putObject(path: string, buffer: Buffer, contentType: string): Promise<void> {
  if (!usesEgnyte()) return putBlob(path, buffer, contentType);
  return uploadToEgnyte(path, buffer, contentType);
}

async function uploadToEgnyte(path: string, buffer: Buffer, contentType: string): Promise<void> {
  // A temporary Egnyte fault (5xx, request timeout) answers with a status rather than throwing, so withRetry alone never retried it: one
  // blip lost a file for good (the full-size original is stored on a best-effort basis). Try again a few times before giving up.
  for (let attempt = 0; ; attempt++) {
    const res = await withRetry(() =>
      egnyteFetch(`${egnyteBase()}/pubapi/v1/fs-content${encodeEgnytePath(path)}`, {
        method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': contentType },
        body: buffer,
      }),
    );
    if (res.ok) return;
    const body = await res.text().catch(() => '');
    const temporary = res.status >= 500 || res.status === 408 || res.status === 429;
    if (!temporary || attempt >= 3) throw new Error(`Egnyte upload failed (${res.status}): ${body}`, { cause: body });
    await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
  }
}

/**
 * Upload one image, keeping two copies in Egnyte on purpose (not the earlier
 * accidental duplication, which this replaces with a deliberate, documented
 * one): the untouched full-quality original for archival/future reference,
 * and a resized/compressed copy for fast report and dashboard display. The
 * public `/api/v1/media/:id` URL and the returned `storageKey` always point
 * at the compressed copy -- that's what every in-app view renders, so
 * nothing downstream needs to know the original exists. `inspectionId`/
 * `sectionKey`, when given, group both files under that inspection's own
 * section subfolder in Egnyte (see the module doc above); omit them for a
 * flat, ungrouped upload.
 */
/**
 * The compressed report copy of an uploaded image. iPhones keep library photos as HEIC (HEVC), which the image library built into this
 * server cannot decode: every such upload failed with a 500, the phone retried it for ever, and the inspection behind it never arrived.
 * Those are now decoded by a pure-JavaScript HEIC reader instead. A file that cannot be read at all is refused with a clear 422 (a
 * permanent "no", so the phone stops retrying it) rather than a 500 (a temporary "try again").
 */
async function toReportJpeg(buffer: Buffer): Promise<Buffer> {
  // Every report copy fits 1024 x 768 and is under 200 KB, at the highest JPEG quality that allows it (see optimizePhoto).
  const shrink = async (input: Buffer) => (await optimizePhoto(input)).bytes;
  try {
    return await shrink(buffer);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    if (/heif|heic|decoding plugin|bad seek/i.test(why)) {
      try {
        const { default: convert } = await import('heic-convert');
        return await shrink(Buffer.from(await convert({ buffer, format: 'JPEG', quality: 0.92 })));
      } catch (heicErr) {
        // eslint-disable-next-line no-console
        console.error('⚠️  Could not decode a HEIC photo.', heicErr);
      }
    }
    throw new ApiError(422, 'This photo could not be read (unsupported or damaged image). Please take or choose it again.', 'PHOTO_UNREADABLE');
  }
}

type StoredPhoto = UploadedPhoto & { folder?: { status: string; message?: string; path: string } };

/** Photos being stored right now, by the phone's photo id: the same photo sent twice at once (a slow upload retried by the phone) is stored once. */
const photoUploadsInFlight = new Map<string, Promise<StoredPhoto>>();

export function uploadPhoto(
  buffer: Buffer,
  contentType: string,
  ext: string,
  inspectionId?: string,
  sectionKey?: string,
  tenantId?: string,
  jobFolder?: string,
  opts: { jobNo?: string | null; photoId?: string; photoNumber?: number } = {},
): Promise<StoredPhoto> {
  const key = opts.photoId;
  if (!key) return storePhoto(buffer, contentType, ext, inspectionId, sectionKey, tenantId, jobFolder, opts);
  const running = photoUploadsInFlight.get(key);
  if (running) return running;
  const work = storePhoto(buffer, contentType, ext, inspectionId, sectionKey, tenantId, jobFolder, opts).finally(() => photoUploadsInFlight.delete(key));
  photoUploadsInFlight.set(key, work);
  return work;
}

/** Records the photo in the index; if the same photo id is already there (a retry that raced the first attempt) that is not an error. */
async function recordPhoto(data: { id: string; storageKey?: string; data?: Uint8Array<ArrayBuffer>; contentType: string }): Promise<void> {
  try {
    await prisma.photo.create({ data });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return;
    throw e;
  }
}

async function storePhoto(
  buffer: Buffer,
  contentType: string,
  ext: string,
  inspectionId?: string,
  sectionKey?: string,
  tenantId?: string,
  jobFolder?: string,
  opts: { jobNo?: string | null; photoId?: string; photoNumber?: number } = {},
): Promise<StoredPhoto> {
  if (!isStorageEnabled() && !useDbStorage()) throw new Error('Photo storage is not configured');

  // The phone gives each photo a fixed id, so sending it again (after a dropped connection) returns the stored copy
  // instead of making a second one.
  if (opts.photoId) {
    const existing = await prisma.photo.findUnique({ where: { id: opts.photoId }, select: { id: true, storageKey: true } });
    if (existing) return { id: existing.id, storageKey: existing.storageKey ?? `db:${existing.id}`, url: `/api/v1/media/${existing.id}` };
  }
  const id = opts.photoId ?? randomUUID();

  // rotate() with no args bakes in the EXIF orientation tag (phone photos are
  // often stored sideways/upside-down relative to how they should display)
  // then strips it, so the resized copy always renders right-side-up.
  const resized = await toReportJpeg(buffer);

  if (useDbStorage()) {
    await recordPhoto({ id, data: new Uint8Array(resized), contentType: 'image/jpeg' });
    return { id, storageKey: `db:${id}`, url: `/api/v1/media/${id}`, storedHash: createHash('sha256').update(resized).digest('hex') };
  }
  // An inspector's photo with a job number goes straight into {batch}/{job}/; one without (an older app build) goes in the draft's own folder
  // and is moved at submit (settleInspectionFolder).
  const place = usesEgnyte() && !tenantId && !jobFolder && inspectionId && opts.jobNo !== undefined ? await resolveInspectionDestination(opts.jobNo, inspectionId) : undefined;
  const destination = place?.path ?? (!usesEgnyte() && !tenantId && !jobFolder && inspectionId ? blobJobFolder(opts.jobNo) : undefined);
  // The photo's number in its inspection is its file name (1.jpg, 2.jpg ...). If another photo already has that exact name in the same folder
  // (a second inspection of the same job and section), the id is added so nothing is ever overwritten.
  let name = id;
  if (opts.photoNumber && !tenantId && !jobFolder) {
    name = String(opts.photoNumber);
    const taken = await prisma.photo.findFirst({ where: { storageKey: photoPath(id, inspectionId, sectionKey, '.jpg', tenantId, jobFolder, destination, name), id: { not: id } }, select: { id: true } });
    if (taken) name = `${opts.photoNumber}-${id.slice(0, 8)}`;
  }
  const storageKey = photoPath(id, inspectionId, sectionKey, '.jpg', tenantId, jobFolder, destination, name);
  await putObject(storageKey, resized, 'image/jpeg');

  // Full-quality original, alongside the compressed copy above. Non-fatal:
  // every in-app view depends on the compressed copy having uploaded (which
  // already happened by this point), not this one.
  try {
    await putObject(photoPath(id, inspectionId, sectionKey, `-original.${ext}`, tenantId, jobFolder, destination, name), buffer, contentType);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('⚠️  Failed to store the full-quality original (compressed report copy still saved).', err);
  }

  // Index id -> real path so the public URL can stay a plain opaque id.
  await recordPhoto({ id, storageKey, contentType: 'image/jpeg' });

  // Relative, not `${PUBLIC_BASE_URL}/api/v1/media/${id}`: PUBLIC_BASE_URL is a
  // Cloudflare quick tunnel that gets a new hostname every restart, so a
  // baked-in absolute URL would go dead (and break every already-submitted
  // photo) the next time the tunnel restarts. Clients resolve this path
  // against whatever API host they're currently configured for.
  return {
    id, storageKey, url: `/api/v1/media/${id}`, storedHash: createHash('sha256').update(resized).digest('hex'),
    ...(place ? { folder: { status: place.status, path: place.path, ...(place.message ? { message: place.message } : {}) } } : {}),
  };
}

/**
 * Store a non-image file (PDF, report, document) unchanged. Same opaque
 * `/api/v1/media/:id` URL as photos; the index row remembers the content type.
 * `folder` groups files in Egnyte, e.g. "documents/<projectId>".
 */
export async function uploadDocument(buffer: Buffer, contentType: string, ext: string, folder = 'documents', tenantId?: string, jobFolder?: string): Promise<UploadedPhoto> {
  if (!isStorageEnabled() && !useDbStorage()) throw new Error('File storage is not configured');
  const id = randomUUID();
  if (useDbStorage()) {
    await prisma.photo.create({ data: { id, data: new Uint8Array(buffer), contentType } });
    return { id, storageKey: `db:${id}`, url: `/api/v1/media/${id}`, storedHash: createHash('sha256').update(buffer).digest('hex') };
  }
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').slice(0, 8) || 'bin';
  const storageKey = `${usesEgnyte() ? env.EGNYTE_ROOT_FOLDER : ''}${jobFolder ? `/${safeSegment(jobFolder)}` : tenantId ? `/tenants/${safeSegment(tenantId)}` : ''}/${folder.split('/').map(safeSegment).filter(Boolean).join('/')}/${id}.${safeExt}`;
  const key = usesEgnyte() ? storageKey : storageKey.replace(/^\/+/, '');
  await putObject(key, buffer, contentType);
  await prisma.photo.create({ data: { id, storageKey: key, contentType } });
  return { id, storageKey: key, url: `/api/v1/media/${id}`, storedHash: createHash('sha256').update(buffer).digest('hex') };
}

// ---- serving photos back ---------------------------------------------------------------------------------------------------
// A report page (and so a PDF or Word build) asks for all of its photographs at the same moment, and Egnyte allows only about two
// requests a second -- so a download goes through the same spacing and 429 wait as an upload (`egnyteFetch`), and the photographs are
// kept in memory once fetched: a photograph never changes, so a second request (the PDF after the preview, the Word file after the PDF,
// the same photograph used twice) is answered without asking Egnyte again, and requests for one photograph that arrive together share
// a single call.
const PHOTO_CACHE_MAX_BYTES = 100 * 1024 * 1024;
/** Report photographs are resized to a few hundred KB; anything bigger (a QC document, say) is streamed through and not kept. */
const PHOTO_CACHE_MAX_ITEM_BYTES = 4 * 1024 * 1024;

type FetchedPhoto =
  | { kind: 'bytes'; bytes: Buffer; contentType: string }
  | { kind: 'stream'; body: ReadableStream; contentType: string }
  | { kind: 'none' };

/** A photograph can be deleted through another server, so each server asks about the ones it keeps again after this long. */
const PHOTO_CACHE_CHECK_MS = 60_000;

const photoCache = new Map<string, { bytes: Buffer; contentType: string; checkedAt: number }>(); // oldest first
let photoCacheBytes = 0;
const photoInFlight = new Map<string, Promise<FetchedPhoto>>();

/** Empties the in-memory photo cache (for tests). */
export function clearPhotoCache(): void {
  photoCache.clear();
  photoCacheBytes = 0;
}

function forgetPhoto(id: string): void {
  photoCacheBytes -= photoCache.get(id)?.bytes.length ?? 0;
  photoCache.delete(id);
}

function keepPhoto(id: string, bytes: Buffer, contentType: string): void {
  photoCache.set(id, { bytes, contentType, checkedAt: Date.now() });
  photoCacheBytes += bytes.length;
  for (const [oldId, old] of photoCache) {
    if (photoCacheBytes <= PHOTO_CACHE_MAX_BYTES) break;
    photoCache.delete(oldId);
    photoCacheBytes -= old.bytes.length;
  }
}

async function loadPhotoFromAzure(id: string, deleted: boolean): Promise<FetchedPhoto> {
  const indexed = await prisma.photo.findUnique({ where: { id } });
  if (!!indexed?.deletionId !== deleted) return { kind: 'none' };
  const blob = await getBlob(indexed?.storageKey ?? photoPath(id, undefined, undefined, '.jpg'));
  if (!blob) return { kind: 'none' };
  const contentType = indexed?.contentType ?? blob.contentType ?? 'image/jpeg';
  if (Number.isFinite(blob.length) && blob.length > PHOTO_CACHE_MAX_ITEM_BYTES) {
    return { kind: 'stream', body: Readable.toWeb(blob.stream as Readable) as unknown as ReadableStream, contentType };
  }
  const chunks: Buffer[] = [];
  for await (const chunk of blob.stream) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  if (bytes.length <= PHOTO_CACHE_MAX_ITEM_BYTES && !deleted) keepPhoto(id, bytes, contentType);
  return { kind: 'bytes', bytes, contentType };
}

async function loadPhotoFromEgnyte(id: string, deleted = false): Promise<FetchedPhoto> {
  if (!usesEgnyte()) return loadPhotoFromAzure(id, deleted);
  // Look up the real Egnyte path from the index; fall back to the old flat
  // guess for photos uploaded before this index existed.
  const indexed = await prisma.photo.findUnique({ where: { id } });
  if (!!indexed?.deletionId !== deleted) return { kind: 'none' };
  const path = indexed?.storageKey ?? photoPath(id, undefined, undefined, '.jpg');

  const res = await withRetry(() => egnyteFetch(`${egnyteBase()}/pubapi/v1/fs-content${encodeEgnytePath(path)}`, { headers: authHeaders() }));
  if (res.status === 404) return { kind: 'none' };
  if (!res.ok || !res.body) {
    const body = await res.text().catch(() => '');
    throw new Error(`Egnyte fetch failed (${res.status}): ${body}`);
  }
  const contentType = indexed?.contentType ?? res.headers.get('content-type') ?? 'image/jpeg';
  const length = Number(res.headers.get('content-length'));
  if (Number.isFinite(length) && length > PHOTO_CACHE_MAX_ITEM_BYTES) return { kind: 'stream', body: res.body, contentType };
  const bytes = Buffer.from(await res.arrayBuffer());
  if (bytes.length <= PHOTO_CACHE_MAX_ITEM_BYTES && !deleted) keepPhoto(id, bytes, contentType);
  return { kind: 'bytes', bytes, contentType };
}

/**
 * Streams the resized report copy for a given photo id straight from the storage provider. Used by the media proxy route. A deleted photo is
 * not found -- except by the "Deleted photos" list, which asks for deleted ones (`deleted`) and finds no others.
 */
export async function fetchPhotoStream(
  id: string,
  { deleted = false }: { deleted?: boolean } = {},
): Promise<{ body: ReadableStream; contentType: string } | null> {
  if (useDbStorage()) {
    const row = await prisma.photo.findUnique({ where: { id } });
    if (!row?.data || !!row.deletionId !== deleted) return null;
    const bytes = Buffer.from(row.data);
    return { body: new Response(bytes).body as unknown as ReadableStream, contentType: row.contentType };
  }
  if (!isStorageEnabled()) return null;
  if (deleted) return opened(await loadPhotoFromEgnyte(id, true));

  const cached = photoCache.get(id);
  if (cached && Date.now() - cached.checkedAt > PHOTO_CACHE_CHECK_MS) {
    if ((await prisma.photo.findUnique({ where: { id }, select: { deletionId: true } }))?.deletionId) {
      forgetPhoto(id);
      return null;
    }
    cached.checkedAt = Date.now();
  }
  if (cached) {
    photoCache.delete(id); // most recently used goes last
    photoCache.set(id, cached);
    return { body: new Response(cached.bytes).body as unknown as ReadableStream, contentType: cached.contentType };
  }

  let pending = photoInFlight.get(id);
  const owner = !pending;
  if (!pending) {
    pending = loadPhotoFromEgnyte(id).finally(() => photoInFlight.delete(id));
    photoInFlight.set(id, pending);
  }
  let photo = await pending;
  // A streamed (large) file can be read only once, by whoever asked first; anyone else who was waiting fetches their own.
  if (!owner && photo.kind === 'stream') photo = await loadPhotoFromEgnyte(id);
  return opened(photo);
}

function opened(photo: FetchedPhoto): { body: ReadableStream; contentType: string } | null {
  if (photo.kind === 'none') return null;
  if (photo.kind === 'stream') return { body: photo.body, contentType: photo.contentType };
  return { body: new Response(photo.bytes).body as unknown as ReadableStream, contentType: photo.contentType };
}

/**
 * The full-quality original of a photo, for the "download all original photos" zip: the untouched file kept beside the report copy as
 * `{name}-original.{ext}` (see storePhoto). Streamed, never cached -- originals are large and each is read once per download.
 *
 * When there is no original to give -- photos kept in the database (local development), the Egnyte provider (whose originals are not
 * listed here), or an upload whose original failed to save -- the report copy is given instead, marked `original: false`, so the
 * download is still complete. Null only when the photo itself is missing, or deleted.
 */
export async function fetchOriginalPhoto(id: string): Promise<{ body: Readable; fileName: string; original: boolean } | null> {
  const indexed = await prisma.photo.findUnique({ where: { id }, select: { storageKey: true, deletionId: true } });
  if (indexed?.deletionId) return null;
  const key = indexed?.storageKey ?? '';
  const base = key.replace(/\.jpg$/i, '');
  const shortName = (base.split('/').pop() || id).replace(/[^a-zA-Z0-9_-]/g, '_');
  if (!useDbStorage() && isStorageEnabled() && !usesEgnyte() && key && !key.startsWith('db:')) {
    const [original] = (await listBlobNames(`${base}-original.`)).sort();
    if (original) {
      const blob = await getBlob(original);
      if (blob) {
        const ext = (original.slice(original.lastIndexOf('.') + 1) || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
        return { body: blob.stream as Readable, fileName: `${shortName}.${ext}`, original: true };
      }
    }
  }
  const copy = await fetchPhotoStream(id);
  if (!copy) return null;
  return { body: Readable.fromWeb(copy.body as import('stream/web').ReadableStream), fileName: `${shortName}.jpg`, original: false };
}
