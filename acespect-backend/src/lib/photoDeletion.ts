/**
 * Deleting a photo (manager feedback Dec 2026, item 11) -- not the same as "Exclude from report":
 *  - Exclude from report (#122, the section's excludedPhotoUrls): not printed, still in the original-photos zip under "Not in report".
 *  - Delete (here): a flag on the photo. It is left out of the report, every zip, the report's links and the photo counts, and its report
 *    number is free (the next report is numbered without it, and the zip's numbers follow that report: reportPhotoNumbers.ts).
 *
 * The stored file is never deleted. On Egnyte it is moved into the job folder's "Deleted photos" sub-folder (so the folder the report
 * links to no longer shows it) and moved back on Restore. A photo and its rotated / cropped copies are deleted and restored together.
 * Who: the inspector on their own draft (the phone sends it with the section, inspections.service syncSection), a reviewer who may edit
 * the inspection and an admin on the website. Only an admin restores. Audit: photo.delete / photo.restore.
 */
import { prisma } from './prisma';
import { audit } from './auditTrail';
import { egnyteFs, isStorageEnabled, storageProvider } from './storage';
import type { EgnyteFs } from './egnyteJobFolders';
import { ApiError } from '../utils/ApiError';

/** The sub-folder of the job folder deleted photos are moved into. */
export const DELETED_FOLDER = 'Deleted photos';

const MEDIA_ID_RE = /\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

/** Every photo id a value links to anywhere inside it (photo lists, answers, fields, defect details), lower case, once each, in order. */
export function photoIdsIn(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === 'string') for (const m of value.matchAll(MEDIA_ID_RE)) out.add(m[1]!.toLowerCase());
  else if (Array.isArray(value)) value.forEach((v) => photoIdsIn(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => photoIdsIn(v, out));
  return out;
}

/** The photo id of a `/api/v1/media/<id>` link (signed or not), or null. */
export function photoIdOf(url: string): string | null {
  return /\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(url)?.[1]?.toLowerCase() ?? null;
}

/** Which of these photos are deleted. */
export async function deletedAmong(ids: Iterable<string>): Promise<Set<string>> {
  const list = [...new Set(ids)];
  if (!list.length) return new Set();
  const rows = await prisma.photo.findMany({ where: { id: { in: list }, deletedAt: { not: null } }, select: { id: true } });
  return new Set(rows.map((r) => r.id.toLowerCase()));
}

/** The photos an inspection links to that are deleted (its sections' photo lists, answers, fields and defects). */
export async function deletedPhotoIdsOf(inspectionId: string): Promise<Set<string>> {
  const sections = await prisma.section.findMany({ where: { inspectionId }, select: { photos: true, answers: true, fields: true, damages: { select: { photos: true } } } });
  return deletedAmong(photoIdsIn(sections));
}

/**
 * A value with every link to a deleted photo taken out of its lists: an array item that is such a link, or a photo record whose `url` is
 * one (a post-dilapidation original's { id, url, page }), is dropped.
 */
export function withoutPhotos<T>(value: T, deleted: Set<string>): T {
  if (!deleted.size) return value;
  const linkOf = (x: unknown) => (typeof x === 'string' ? x : x && typeof x === 'object' && typeof (x as { url?: unknown }).url === 'string' ? (x as { url: string }).url : null);
  const isDeleted = (x: unknown) => { const link = linkOf(x); return !!link && deleted.has(photoIdOf(link) ?? ''); };
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.filter((x) => !isDeleted(x)).map(strip);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]));
    return v;
  };
  return strip(value) as T;
}

// ───────────────────────── Storage: Egnyte's "Deleted photos" sub-folder ─────────────────────────

/** Where a stored file goes when deleted: the same place under the job folder's "Deleted photos" sub-folder. Null if it is not in the job folder. */
export function deletedPathFor(storageKey: string, jobFolder: string): string | null {
  const job = jobFolder.replace(/\/+$/, '');
  if (!job || !storageKey.startsWith(`${job}/`)) return null;
  const rest = storageKey.slice(job.length + 1);
  if (rest.startsWith(`${DELETED_FOLDER}/`)) return null;
  return `${job}/${DELETED_FOLDER}/${rest}`;
}

const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/**
 * Moves a stored photo -- its report copy (`<n>.jpg`) and the full-quality original beside it (`<n>-original.<ext>`) -- from one path to
 * another, creating the folders on the way. Returns the report copy's new path. Nothing is ever deleted.
 */
export async function moveStoredPhoto(fs: EgnyteFs, from: string, to: string, createFrom: string): Promise<string> {
  const toDir = parentOf(to);
  // Create each folder below `createFrom` (the job folder, which exists).
  const below = toDir.startsWith(`${createFrom}/`) ? toDir.slice(createFrom.length + 1).split('/') : [];
  let at = createFrom;
  for (const part of below) {
    at = `${at}/${part}`;
    await fs.createFolder(at);
  }
  const base = nameOf(from).replace(/\.jpg$/i, '');
  const listed = await fs.list(parentOf(from));
  const originals = (listed?.files ?? []).filter((f) => f.startsWith(`${base}-original.`));
  await fs.move(from, to);
  const toBase = nameOf(to).replace(/\.jpg$/i, '');
  for (const f of originals) await fs.move(`${parentOf(from)}/${f}`, `${toDir}/${toBase}${f.slice(base.length)}`);
  return to;
}

const egnyteInUse = () => isStorageEnabled() && storageProvider() === 'egnyte';

export interface DeletionDeps {
  /** The Egnyte calls, or null where photos are not kept in Egnyte folders (Azure, the database): nothing is moved there. */
  fs: EgnyteFs | null;
}
const defaultDeps = (): DeletionDeps => ({ fs: egnyteInUse() ? egnyteFs : null });

// ───────────────────────── Delete / restore ─────────────────────────

type Actor = { id: string; role: string; name?: string | null };

/** The photo and its rotated / cropped copies (a copy's editedFromId is always the original it was made from). */
async function chainOf(photoId: string) {
  const row = await prisma.photo.findUnique({ where: { id: photoId }, select: { id: true, editedFromId: true } });
  if (!row) throw ApiError.notFound('That photo could not be found');
  const root = row.editedFromId ?? row.id;
  return prisma.photo.findMany({
    where: { OR: [{ id: root }, { editedFromId: root }] },
    select: { id: true, editedFromId: true, storageKey: true, storageKeyBeforeDelete: true, deletedAt: true, deletedInspectionId: true, deletedSectionId: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
}

async function loadInspection(inspectionId: string) {
  const inspection = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    select: {
      id: true, jobNo: true, egnytePath: true,
      sections: { orderBy: { order: 'asc' }, select: { id: true, key: true, name: true, photos: true, answers: true, fields: true, damages: { select: { photos: true } } } },
    },
  });
  if (!inspection) throw ApiError.notFound('Inspection not found');
  return inspection;
}

/**
 * Deletes a photo of an inspection (see the top of this file). The caller has checked the actor may. `photoId` is the photo as the
 * inspection links to it; its copies go with it. Deleting a photo already deleted changes nothing.
 */
export async function deletePhoto(
  input: { inspectionId: string; photoId: string; actor: Actor; reason?: string | null; source: 'web' | 'mobile' },
  deps: DeletionDeps = defaultDeps(),
): Promise<{ deleted: boolean; moved: number }> {
  const photoId = input.photoId.toLowerCase();
  const inspection = await loadInspection(input.inspectionId);
  const chain = await chainOf(photoId);
  if (chain.every((r) => r.deletedAt)) return { deleted: false, moved: 0 };
  const ids = new Set(chain.map((r) => r.id.toLowerCase()));
  const section = inspection.sections.find((s) => [...photoIdsIn(s)].some((id) => ids.has(id)));
  if (!section) throw ApiError.notFound('That photo is not in this inspection');
  const now = new Date();
  const reason = input.reason?.trim().slice(0, 500) || null;
  await prisma.photo.updateMany({
    where: { id: { in: chain.map((r) => r.id) } },
    data: { deletedAt: now, deletedById: input.actor.id, deleteReason: reason, deletedInspectionId: inspection.id, deletedSectionId: section.id, deletionChangedAt: now },
  });
  // The file goes into the job folder's "Deleted photos" sub-folder. A move that fails leaves the photo deleted (the report, zips and
  // counts already leave it out); the audit entry says so.
  let moved = 0;
  const failed: string[] = [];
  if (deps.fs && inspection.egnytePath) {
    for (const r of chain) {
      const to = r.storageKey ? deletedPathFor(r.storageKey, inspection.egnytePath) : null;
      if (!r.storageKey || !to) continue;
      try {
        await moveStoredPhoto(deps.fs, r.storageKey, to, inspection.egnytePath.replace(/\/+$/, ''));
        await prisma.photo.update({ where: { id: r.id }, data: { storageKey: to, storageKeyBeforeDelete: r.storageKey } });
        moved += 1;
      } catch (e) {
        failed.push(`${r.id}: ${(e as Error).message}`.slice(0, 300));
      }
    }
  }
  await audit({
    category: input.source, action: 'photo.delete', inspectionId: inspection.id, jobNo: inspection.jobNo,
    target: { type: 'Section', id: section.id, label: section.name },
    message: `${section.name}: a photo was deleted (removed from the report and the photo downloads)${reason ? `: ${reason}` : ''}`,
    metadata: { sectionKey: section.key, photo: photoId, copies: chain.length - 1, reason, softDelete: true, movedFiles: moved, ...(failed.length ? { moveFailed: failed } : {}) },
  });
  return { deleted: true, moved };
}

/** The photos deleted from an inspection, newest first, one entry per photo (its copies with it): for the admin's list. */
export async function listDeletedPhotos(inspectionId: string) {
  const rows = await prisma.photo.findMany({
    where: { deletedInspectionId: inspectionId, deletedAt: { not: null } },
    select: { id: true, editedFromId: true, deletedAt: true, deletedById: true, deleteReason: true, deletedSectionId: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  });
  // One per photo: the latest copy is the one the inspection showed.
  const byRoot = new Map<string, (typeof rows)[number]>();
  for (const r of rows) byRoot.set(r.editedFromId ?? r.id, r);
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.deletedById).filter((v): v is string => !!v))] } }, select: { id: true, name: true } });
  const sections = await prisma.section.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.deletedSectionId).filter((v): v is string => !!v))] } }, select: { id: true, name: true } });
  return [...byRoot.values()]
    .sort((a, b) => b.deletedAt!.getTime() - a.deletedAt!.getTime())
    .map((r) => ({
      photoId: r.id,
      url: `/api/v1/media/${r.id}`,
      deletedAt: r.deletedAt!.toISOString(),
      deletedBy: people.find((p) => p.id === r.deletedById)?.name ?? null,
      reason: r.deleteReason,
      sectionId: r.deletedSectionId,
      sectionName: sections.find((s) => s.id === r.deletedSectionId)?.name ?? null,
    }));
}

/**
 * Restores a deleted photo (admin): the flag is cleared on it and its copies and the files are moved back. If the inspection no longer
 * links to it (the phone takes a deleted photo off the inspection), it is put back on the section it was deleted from, as one of its
 * photos (not printed until a reviewer places it; in the original-photos zip under "Not in report").
 */
export async function restorePhoto(input: { inspectionId: string; photoId: string; actor: Actor }, deps: DeletionDeps = defaultDeps()): Promise<{ restored: boolean }> {
  const photoId = input.photoId.toLowerCase();
  const chain = await chainOf(photoId);
  if (!chain.some((r) => r.deletedAt && r.deletedInspectionId === input.inspectionId)) throw ApiError.notFound('That photo is not deleted from this inspection');
  const inspection = await loadInspection(input.inspectionId);
  const failed: string[] = [];
  for (const r of chain) {
    if (!deps.fs || !r.storageKeyBeforeDelete || !r.storageKey) continue;
    try {
      await moveStoredPhoto(deps.fs, r.storageKey, r.storageKeyBeforeDelete, parentOf(r.storageKeyBeforeDelete));
      await prisma.photo.update({ where: { id: r.id }, data: { storageKey: r.storageKeyBeforeDelete, storageKeyBeforeDelete: null } });
    } catch (e) {
      failed.push(`${r.id}: ${(e as Error).message}`.slice(0, 300));
    }
  }
  const sectionId = chain.find((r) => r.deletedSectionId)?.deletedSectionId ?? null;
  await prisma.photo.updateMany({
    where: { id: { in: chain.map((r) => r.id) } },
    data: { deletedAt: null, deletedById: null, deleteReason: null, deletedInspectionId: null, deletedSectionId: null, deletionChangedAt: new Date() },
  });
  const ids = new Set(chain.map((r) => r.id.toLowerCase()));
  const linked = inspection.sections.some((s) => [...photoIdsIn(s)].some((id) => ids.has(id)));
  const section = inspection.sections.find((s) => s.id === sectionId) ?? null;
  let putBack = false;
  if (!linked && section) {
    const shown = chain[chain.length - 1]!;
    const photos = Array.isArray(section.photos) ? (section.photos as unknown[]) : [];
    await prisma.section.update({ where: { id: section.id }, data: { photos: [...photos, `/api/v1/media/${shown.id}`] as unknown as object } });
    putBack = true;
  }
  await audit({
    category: 'web', action: 'photo.restore', inspectionId: inspection.id, jobNo: inspection.jobNo,
    target: { type: 'Section', id: section?.id ?? sectionId ?? inspection.id, label: section?.name ?? null },
    message: `${section?.name ?? 'Inspection'}: a deleted photo was restored`,
    metadata: { photo: photoId, copies: chain.length - 1, putBackOnSection: putBack, ...(failed.length ? { moveFailed: failed } : {}) },
  });
  return { restored: true };
}
