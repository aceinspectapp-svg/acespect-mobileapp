/**
 * Deleting an inspection's photos. A deleted photo leaves every section that used it, the report and both photo downloads; its link stops
 * opening, and its files leave the job's folder for _Deleted (lib/storage.ts, settleDeletedFiles). It is kept there: an admin, or whoever
 * deleted it, sees it under "Deleted photos" and can put it back where it was (deletedPhotos.ts).
 *
 * All of a photograph goes: the original and every rotated, cropped or resized copy of it. Refused, like the other photo tools, to anyone
 * who does not hold the review, while the inspector has the inspection, and for a section that is approved.
 *
 * The inspector's phone deletes photos too, from a draft it holds (removeFromPhone): an admin can restore those once it is sent for review.
 */
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit } from '../../lib/auditTrail';
import { deletedAmong, lockInspection } from '../../lib/deletedPhotos';
import { signDeletedPhotoUrl } from '../../lib/mediaLinks';
import { DELETED_FOLDER, settleDeletedFiles } from '../../lib/storage';
import { canEdit, isAdmin, isWithInspector, type Actor } from './assignment.rules';
import { laterCopy, originalPhotoCount, putBack, putBackInOriginal, sectionWithout, type SectionPhotos } from './deletedPhotos';
import { isReplacement, photoIdsIn, removeMediaIds } from './photoEdit';

type Tx = Prisma.TransactionClient;
const json = (v: unknown) => v as Prisma.InputJsonValue;

const SECTIONS = {
  orderBy: { order: 'asc' },
  select: {
    id: true, key: true, name: true, reviewStatus: true, answers: true, fields: true, reportText: true, photos: true, excludedPhotoUrls: true, photoMeta: true, textEdits: true,
    damages: { orderBy: { order: 'asc' }, select: { id: true, photos: true, excludedPhotoUrls: true } },
  },
} as const;

/** A section as it was when photos were deleted from it (PhotoDeletion.sections). */
type Kept = SectionPhotos & { id: string; key: string; name: string };
interface KeptOriginal { id: string; sections: unknown }

const linksOf = ({ answers, fields, reportText, photos, excludedPhotoUrls, photoMeta, textEdits, damages }: SectionPhotos): SectionPhotos => ({
  answers, fields, reportText, photos, excludedPhotoUrls, photoMeta, textEdits, damages: damages.map((d) => ({ photos: d.photos, excludedPhotoUrls: d.excludedPhotoUrls })),
});
const uses = (value: unknown, ids: Set<string>): boolean => [...photoIdsIn(value)].some((id) => ids.has(id));
const listed = (names: string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const photosWord = (n: number): string => `${n} photo${n === 1 ? '' : 's'}`;

/** The inspection, held until the change is saved. */
async function load(tx: Tx, inspectionId: string) {
  await lockInspection(tx, inspectionId);
  const insp = await tx.inspection.findUnique({ where: { id: inspectionId }, select: { id: true, jobNo: true, reviewerId: true, status: true, returnedAt: true, egnytePath: true, sections: SECTIONS } });
  if (!insp) throw ApiError.notFound('Inspection not found');
  return insp;
}

/** The same, once `actor` may change its photos. */
async function hold(tx: Tx, inspectionId: string, actor: Actor) {
  const insp = await load(tx, inspectionId);
  if (!canEdit(actor, insp)) {
    throw new ApiError(403, insp.reviewerId ? 'This inspection is assigned to another reviewer, so only they (or an admin) can change it.' : 'Assign this inspection to yourself before editing it.', 'NOT_ASSIGNEE');
  }
  if (isWithInspector(insp)) throw new ApiError(409, 'This inspection has been returned to the inspector. It can be changed again once they send it back for review.', 'WITH_INSPECTOR');
  return insp;
}

function refuseApproved(sections: { name: string; reviewStatus: string }[]): void {
  const names = sections.filter((s) => s.reviewStatus === 'APPROVED').map((s) => s.name);
  if (names.length) throw new ApiError(409, `${listed(names)} ${names.length === 1 ? 'is' : 'are'} approved. Reopen ${names.length === 1 ? 'it' : 'them'} before changing the photos there.`, 'SECTION_APPROVED');
}

/** Which photograph each of `photos` is a version of: itself, or the one it was rotated, cropped or resized from. */
function photographOf(photos: { id: string; editedFromId: string | null; edit: unknown }[]): (id: string) => string {
  const from = new Map(photos.filter((p) => p.editedFromId && !isReplacement(p.edit)).map((p) => [p.id, p.editedFromId!]));
  const here = new Set(photos.map((p) => p.id));
  const original = (id: string): string => { const f = from.get(id); return f && here.has(f) ? original(f) : id; };
  return original;
}

/** These photos with every other version of them: what a copy was made from, and its other copies. Not the photo a swapped-in one replaced -- that is another picture. */
async function everyVersion(tx: Tx, ids: Iterable<string>): Promise<Set<string>> {
  const all = new Set(ids);
  for (let look = [...all]; look.length > 0; ) {
    const rows = await tx.photo.findMany({ where: { OR: [{ id: { in: look } }, { editedFromId: { in: look } }] }, select: { id: true, editedFromId: true, edit: true } });
    look = [];
    for (const row of rows) {
      if (!row.editedFromId || isReplacement(row.edit)) continue;
      for (const id of [row.id, row.editedFromId]) if (!all.has(id)) { all.add(id); look.push(id); }
    }
  }
  return all;
}

async function save(tx: Tx, section: { id: string; damages: { id: string }[] }, next: SectionPhotos): Promise<void> {
  for (const [i, d] of next.damages.entries()) {
    await tx.damage.update({ where: { id: section.damages[i]!.id }, data: { photos: json(d.photos ?? []), excludedPhotoUrls: json(d.excludedPhotoUrls ?? []) } });
  }
  await tx.section.update({
    where: { id: section.id },
    data: {
      ...(next.answers === null || next.answers === undefined ? {} : { answers: json(next.answers) }),
      fields: json(next.fields ?? {}), reportText: next.reportText, photos: json(next.photos ?? []), excludedPhotoUrls: json(next.excludedPhotoUrls ?? []),
      photoMeta: json(next.photoMeta ?? {}), textEdits: json(next.textEdits ?? {}),
    },
  });
}

const saveOriginal = (tx: Tx, id: string, sections: unknown) =>
  tx.baselineReport.update({ where: { id }, data: { sections: json(sections), photoCount: originalPhotoCount(sections) } });

/** Marks the photos `asked` that are in this inspection as deleted, with a copy of the sections as they are. Null: none of them is in it. */
async function setApart(tx: Tx, insp: Awaited<ReturnType<typeof load>>, asked: Set<string>, byId: string, reason: string | null) {
  const inspectionId = insp.id;
  const here = photoIdsIn(insp.sections.map(linksOf));
  const already = new Set(await deletedAmong(tx, asked));
  const photos = [...asked].filter((id) => here.has(id) && !already.has(id));
  if (photos.length === 0) return null;
  const gone = await everyVersion(tx, photos);
  const sections = insp.sections.filter((s) => uses(linksOf(s), gone));
  const originals = (await tx.baselineReport.findMany({ where: { sourceInspectionId: inspectionId }, select: { id: true, sections: true } })).filter((o) => uses(o.sections, gone));
  const deletion = await tx.photoDeletion.create({
    data: { inspectionId, byId, folder: insp.egnytePath, originals: json(originals), sections: json(sections.map((s) => ({ id: s.id, key: s.key, name: s.name, ...linksOf(s) }) satisfies Kept)) },
  });
  await tx.photo.updateMany({ where: { id: { in: [...gone] }, deletionId: null }, data: { deletionId: deletion.id, deleteReason: reason } });
  for (const o of originals) await saveOriginal(tx, o.id, removeMediaIds(o.sections, gone));
  const versions = await tx.photo.findMany({ where: { id: { in: [...gone] } }, select: { id: true, editedFromId: true, edit: true } });
  return { jobNo: insp.jobNo, photos: [...new Set(photos.map(photographOf(versions)))], gone, sections };
}

/** Moves the files of photos just deleted out of the job's folder, and records it. */
async function finish(inspectionId: string, done: NonNullable<Awaited<ReturnType<typeof setApart>>>, category: 'web' | 'mobile', reason: string | null) {
  const waiting = await settleDeletedFiles([...done.gone]);
  const names = done.sections.map((s) => s.name);
  await audit({
    category, action: 'photo.delete', inspectionId, jobNo: done.jobNo, target: { type: 'Inspection', id: inspectionId, label: done.jobNo },
    message: `${photosWord(done.photos.length)} deleted from ${listed(names)}${reason ? `: ${reason}` : ''}`,
    metadata: { photos: done.photos, sections: done.sections.map((s) => s.key), ...(reason ? { reason } : {}), ...(waiting ? { filesWaiting: waiting } : {}) },
  });
  return { photos: done.photos, versions: [...done.gone], sections: names };
}

async function remove(inspectionId: string, urls: string[], actor: Actor, why?: string) {
  const asked = photoIdsIn(urls);
  if (asked.size === 0) throw ApiError.badRequest('That is not a photo link');
  const reason = why?.trim() || null;
  const done = await prisma.$transaction(async (tx) => {
    const got = await setApart(tx, await hold(tx, inspectionId, actor), asked, actor.id, reason);
    if (!got) throw new ApiError(404, 'Those photos are not in this inspection any more. Reload the page to see its photos as they are now.', 'PHOTO_NOT_HERE');
    refuseApproved(got.sections);
    for (const s of got.sections) await save(tx, s, sectionWithout(linksOf(s), got.gone));
    return got;
  }, { timeout: 30_000, maxWait: 10_000 });
  return finish(inspectionId, done, 'web', reason);
}

/**
 * Photos the inspector deleted on the phone, which holds the draft (the caller has checked that). The sections are left alone: the phone's
 * own save takes the photos out of them, so it still counts as the inspector's change (sectionMerge.ts) and an approved section is reviewed
 * again. The phone sends its whole list with every save: a photo deleted already, or not in the inspection, is passed over.
 */
async function removeFromPhone(inspectionId: string, urls: string[], inspectorId: string): Promise<void> {
  const asked = photoIdsIn(urls);
  if (asked.size === 0 || (await deletedAmong(prisma, asked)).length === asked.size) return;
  const reason = 'Deleted on the phone';
  const done = await prisma.$transaction(async (tx) => setApart(tx, await load(tx, inspectionId), asked, inspectorId, reason), { timeout: 30_000, maxWait: 10_000 });
  if (done) await finish(inspectionId, done, 'mobile', reason);
}

/** The deleted photos `actor` may put back, the latest first: an admin all of them, a reviewer those they deleted. */
async function list(inspectionId: string, actor: Actor) {
  const insp = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { reviewerId: true, status: true } });
  if (!insp) throw ApiError.notFound('Inspection not found');
  if (!canEdit(actor, insp)) return [];
  const deletions = await prisma.photoDeletion.findMany({
    where: { inspectionId, ...(isAdmin(actor) ? {} : { byId: actor.id }) },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    include: { photos: { select: { id: true, editedFromId: true, edit: true, storageKey: true, deleteReason: true } } },
  });
  // Files that could not be moved when they were deleted (storage was out of reach) are moved now.
  const left = deletions.flatMap((d) => d.photos).filter((p) => p.storageKey && !p.storageKey.includes(`${DELETED_FOLDER}/`));
  if (left.length > 0) void settleDeletedFiles(left.map((p) => p.id));

  const people = await prisma.user.findMany({ where: { id: { in: deletions.map((d) => d.byId).filter((x): x is string => !!x) } }, select: { id: true, name: true, email: true } });
  return deletions.flatMap((d) => {
    const photos = new Set(d.photos.map((p) => p.id));
    const original = photographOf(d.photos);
    // One entry per photograph, whichever versions of it the sections showed.
    const entries = new Map<string, { id: string; sections: string[] }>();
    for (const s of d.sections as unknown as Kept[]) {
      for (const id of photoIdsIn([s.photos, s.answers, s.damages, s.excludedPhotoUrls, s.fields])) {
        if (!photos.has(id)) continue;
        const entry = entries.get(original(id)) ?? { id, sections: [] };
        if (!entry.sections.includes(s.name)) entry.sections.push(s.name);
        entries.set(original(id), entry);
      }
    }
    const by = people.find((p) => p.id === d.byId);
    return [...entries.values()].map((e) => ({ ...e, url: signDeletedPhotoUrl(e.id), at: d.at.toISOString(), by: by ? by.name ?? by.email : null, reason: d.photos[0]?.deleteReason ?? null }));
  });
}

async function restore(inspectionId: string, ids: string[], actor: Actor) {
  const done = await prisma.$transaction(async (tx) => {
    const insp = await hold(tx, inspectionId, actor);
    const deletions = (await tx.photoDeletion.findMany({ where: { inspectionId }, orderBy: [{ at: 'asc' }, { id: 'asc' }], include: { photos: { select: { id: true } } } }))
      .map((d) => ({ ...d, ids: new Set(d.photos.map((p) => p.id)), kept: d.sections as unknown as Kept[], originals: d.originals as unknown as KeptOriginal[], keptChanged: false }));
    const mayPutBack = new Set(deletions.filter((d) => isAdmin(actor) || d.byId === actor.id).flatMap((d) => [...d.ids]));
    const asked = ids.map((id) => id.toLowerCase()).filter((id) => mayPutBack.has(id));
    if (asked.length === 0) throw new ApiError(404, 'Those photos are not among the deleted photos any more.', 'NOT_DELETED');
    const back = new Set([...(await everyVersion(tx, asked))].filter((id) => mayPutBack.has(id)));
    const deleted = new Set(deletions.flatMap((d) => [...d.ids]).filter((id) => !back.has(id)));

    const now = new Map(insp.sections.map((s) => [s.id, { ...s, next: linksOf(s), exact: true, changed: false }]));
    const originals = new Map<string, unknown>();
    // The latest deletion first: its copy of a section is the closest to how the section is now.
    for (const [i, d] of [...deletions.entries()].reverse()) {
      for (const was of d.kept) {
        if (![...photoIdsIn(linksOf(was))].some((id) => back.has(id) && d.ids.has(id))) continue;
        const section = now.get(was.id) ?? [...now.values()].find((s) => s.key === was.key);
        if (!section) throw new ApiError(409, `${was.name} is not in this inspection any more, so its photos cannot be put back.`, 'SECTION_GONE');
        const put = putBack(linksOf(was), section.next, back, deleted);
        Object.assign(section, { next: put.next, exact: section.exact && put.exact, changed: true });
        // What was kept of this section by the deletions after this one gets the photos too.
        const between = new Set<string>();
        for (let k = i; k + 1 < deletions.length; k++) {
          deletions[k]!.ids.forEach((id) => between.add(id));
          const later = deletions[k + 1]!;
          later.kept = later.kept.map((x) => (x.id === was.id ? { ...x, ...laterCopy(linksOf(was), linksOf(x), between, back) } : x));
          later.keptChanged = true;
        }
      }
      for (const was of d.originals) {
        if (![...photoIdsIn(was.sections)].some((id) => back.has(id) && d.ids.has(id))) continue;
        const current = originals.get(was.id) ?? (await tx.baselineReport.findUnique({ where: { id: was.id }, select: { sections: true } }))?.sections;
        if (current) originals.set(was.id, putBackInOriginal(was.sections, current, back));
      }
    }
    const changed = [...now.values()].filter((s) => s.changed);
    refuseApproved(changed);

    await tx.photo.updateMany({ where: { id: { in: [...back] } }, data: { deletionId: null, deleteReason: null } });
    for (const s of changed) await save(tx, s, s.next);
    for (const [id, sections] of originals) await saveOriginal(tx, id, sections);
    for (const d of deletions) {
      if ([...d.ids].every((id) => back.has(id))) await tx.photoDeletion.delete({ where: { id: d.id } });
      else if (d.keptChanged) await tx.photoDeletion.update({ where: { id: d.id }, data: { sections: json(d.kept) } });
    }
    // Back into the job's folder as it is called now (its number may have been corrected since).
    const files = deletions.map((d) => ({ ids: [...d.ids].filter((id) => back.has(id)), from: d.folder })).filter((f) => f.ids.length > 0);
    return {
      jobNo: insp.jobNo, folder: insp.egnytePath, files, photos: asked, back: [...back],
      sections: changed.map((s) => ({ key: s.key, name: s.name })), atEnd: changed.filter((s) => !s.exact).map((s) => s.name),
    };
  }, { timeout: 30_000, maxWait: 10_000 });

  let waiting = 0;
  for (const f of done.files) waiting += await settleDeletedFiles(f.ids, f.from && done.folder && f.from !== done.folder ? { from: f.from, to: done.folder } : undefined);
  const names = done.sections.map((s) => s.name);
  await audit({
    category: 'web', action: 'photo.restore', inspectionId, jobNo: done.jobNo, target: { type: 'Inspection', id: inspectionId, label: done.jobNo },
    message: `${photosWord(done.photos.length)} restored to ${listed(names)}`,
    metadata: { photos: done.photos, sections: done.sections.map((s) => s.key), ...(done.atEnd.length ? { atEndOf: done.atEnd } : {}), ...(waiting ? { filesWaiting: waiting } : {}) },
  });
  return { photos: done.photos, versions: done.back, sections: names, atEnd: done.atEnd };
}

export const deletedPhotosService = { remove, removeFromPhone, list, restore };
