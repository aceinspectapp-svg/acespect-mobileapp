import { sectionHeadingOf, storedHeadings } from '../../lib/sectionHeadings';
import { savedFrom, takeSaveNumber } from './saveNumber';
import { Prisma } from '@prisma/client';
import { reportClientNameFrom, syncClientFromJobInfo, syncJobFromJobInfo } from './jobInfoClient';
import { markOpened } from './officeOpened';
import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit, diffFields, firstWithin } from '../../lib/auditTrail';
import { enqueueReview } from '../../lib/queue';
import { deletedAmong, withoutDeletedPhotos } from '../../lib/deletedPhotos';
import { signMediaLinks } from '../../lib/mediaLinks';
import { noteResubmitted, storedRevisions } from '../web/returnToInspector.service';
import { SubmitInspectionInput, SyncSectionInput, UpdateInspectionInput } from './inspections.schemas';
import { sectionCreateData } from './sectionCreateData';
import { mergeSections, MergeResult } from './sectionMerge';
import { assertHolder, holderOf } from './holder';
import { deletedPhotosService } from '../web/deletedPhotos.service';
import { removeMediaIds } from '../web/photoEdit';
import { isUntouched } from '../web/officeInspection.rules';

/**
 * The photos the inspector deleted on the phone (each section's `deletedPhotos`), deleted on the server before the sections are saved, so
 * their files leave the job's folder. Called once the inspector is known to hold the draft. The save itself takes them out of the sections.
 */
const applyPhoneDeletions = (inspectionId: string, sections: { deletedPhotos?: string[] }[], inspectorId: string): Promise<void> =>
  deletedPhotosService.removeFromPhone(inspectionId, sections.flatMap((s) => s.deletedPhotos ?? []), inspectorId);

export { sectionCreateData } from './sectionCreateData';

/**
 * Persist an inspection from the mobile app as a DRAFT owned by the inspector.
 * It deliberately does NOT go to a reviewer yet: the inspector reviews it on
 * their dashboard, edits anything that needs correcting, then calls `finalize`,
 * which is what assigns a reviewer and enqueues the AI review. (Before, submit
 * went straight to SUBMITTED and into the review queue, leaving no chance to
 * correct a mistake.)
 */
/**
 * The type a phone sends with every save. Not taken for a post-dilapidation: the office makes it and can change its property type, also after
 * the phone has fetched the job (postDilapidation.service.ts changeJobType).
 */
const kindFrom = (input: { inspectionType: string; propertyType: string }, stored: { baselineReportId: string | null } | null) =>
  stored?.baselineReportId ? {} : { inspectionType: input.inspectionType, propertyType: input.propertyType };

/**
 * Save ONE section of an inspection (creating the inspection on the first call). This is what keeps the server holding the inspection
 * while the inspector works: if the phone is lost or the final submit fails, everything up to the last saved section is already here.
 * Saving the same section again replaces it, so retries are safe.
 */
async function syncSection(inspectorId: string, id: string, input: SyncSectionInput) {
  const existing = await prisma.inspection.findUnique({ where: { id }, select: { id: true, inspectorId: true, withInspectorId: true, status: true, jobNo: true, egnyteStatus: true, baselineReportId: true } });
  if (existing) assertHolder(existing, inspectorId);
  if (existing && existing.status !== 'DRAFT') throw new ApiError(409, 'This inspection has already been sent for review', 'NOT_A_DRAFT');
  if (existing) await applyPhoneDeletions(id, [input.section], inspectorId);

  const top = {
    ...kindFrom(input, existing),
    ...(input.jobNo !== undefined ? { jobNo: input.jobNo } : {}),
    ...(input.address !== undefined ? { address: input.address } : {}),
    ...(input.suburb !== undefined ? { suburb: input.suburb } : {}),
    ...(input.client !== undefined ? { client: input.client } : {}),
    ...(input.date ? { date: new Date(input.date) } : {}),
  };
  let created = false;
  if (!existing) {
    try {
      await prisma.inspection.create({ data: { id, inspectorId, status: 'DRAFT', inspectionType: input.inspectionType, propertyType: input.propertyType, ...top } });
      created = true;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; // another save created it a moment ago: carry on as an update
    }
  }
  // Saving a section again replaces its content -- but keeps the reviewer's work on it when its answers and photos did not change
  // (sectionMerge.ts). Saves of the same inspection take turns.
  // A save based on an older copy than the server holds (the inspector carried on on another device) is refused (saveNumber.ts).
  const { merged, saveNumber } = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${id} FOR UPDATE`;
    const saveNumber = await takeSaveNumber(tx, id, inspectorId, input);
    await tx.inspection.update({ where: { id }, data: top });
    const merged = await mergeSections(tx, id, [input.section], { full: false, actorId: inspectorId });
    await syncClientFromJobInfo(tx, id); // the Job Information client name is the inspection's client (jobInfoClient.ts)
    return { merged, saveNumber };
  });
  await auditChangedSections(id, input.jobNo ?? existing?.jobNo ?? null, merged, 'mobile', inspectorId);
  // The photo folder is placed once, when the inspection is first created or its job number changes -- not on every section.
  if (input.jobNo && (created || existing?.jobNo !== input.jobNo || !existing?.egnyteStatus)) await settleEgnyteFolder(id, input.jobNo);
  const receipt = await receiptFor(id);
  if (created) {
    await audit({ category: 'mobile', action: 'inspection.create', inspectionId: id, jobNo: input.jobNo ?? null, target: { type: 'Inspection', id, label: input.jobNo ?? null }, message: 'Draft created from the phone', metadata: { inspectionType: input.inspectionType, propertyType: input.propertyType } });
  } else if (existing?.jobNo !== input.jobNo && input.jobNo) {
    await audit({ category: 'mobile', action: 'inspection.job_number_set', inspectionId: id, jobNo: input.jobNo, target: { type: 'Inspection', id, label: input.jobNo }, before: { jobNo: existing?.jobNo ?? null }, after: { jobNo: input.jobNo } });
  }
  const key = `sync:${id}:${input.section.key}`;
  syncFolded.set(key, (syncFolded.get(key) ?? 0) + 1);
  if (created || firstWithin(key, 60_000)) {
    const saves = syncFolded.get(key) ?? 1;
    syncFolded.delete(key);
    await audit({
      category: 'mobile', action: 'section.sync', inspectionId: id, jobNo: input.jobNo ?? null, target: { type: 'Section', id: input.section.key, label: input.section.name },
      message: `${input.section.name} saved from the phone (${input.section.status})`,
      metadata: { sectionKey: input.section.key, status: input.section.status, photos: receipt.photos, sections: receipt.sections, savesInThisMinute: saves },
    });
  }
  return { inspectionId: id, ...receipt, saveNumber };
}

export interface RoundChanges {
  changed: { key: string; name: string; previous: unknown }[];
  added: { key: string; name: string }[];
  removed: { key: string; name: string; reviewStatus: string }[];
}

/**
 * What the inspector changed in this round (sections marked with it, and the ones removed and not added back), written as the round's
 * RESUBMITTED history entry. Returns the changes. `fromInspectorId`: an admin sent it for review in this inspector's place (moveToReview).
 */
export async function recordResubmission(tx: Prisma.TransactionClient, inspectionId: string, round: number, actorId: string, fromInspectorId?: string): Promise<RoundChanges> {
  const marked = await tx.section.findMany({ where: { inspectionId, changedInRound: round }, orderBy: { order: 'asc' }, select: { key: true, name: true, previousReview: true } });
  const present = new Set((await tx.section.findMany({ where: { inspectionId }, select: { key: true } })).map((s) => s.key));
  // The first add/remove of each key in this round says whether the section was there when the round began.
  const events = await tx.inspectionHistory.findMany({ where: { inspectionId, round, kind: { in: ['SECTION_ADDED', 'SECTION_REMOVED'] } }, orderBy: { createdAt: 'asc' }, select: { kind: true, changes: true } });
  const first = new Map<string, { kind: string; name: string; reviewStatus: string }>();
  for (const e of events) {
    const c = e.changes as { key?: string; name?: string; reviewStatus?: string };
    if (c.key && !first.has(c.key)) first.set(c.key, { kind: e.kind, name: c.name ?? c.key, reviewStatus: c.reviewStatus ?? 'PENDING' });
  }
  const changes: RoundChanges = { changed: [], added: [], removed: [] };
  for (const s of marked) {
    const prev = s.previousReview && (s.previousReview as { round?: number }).round === round ? s.previousReview : null;
    if (first.get(s.key)?.kind === 'SECTION_ADDED') changes.added.push({ key: s.key, name: s.name });
    else changes.changed.push({ key: s.key, name: s.name, previous: prev });
  }
  for (const [key, f] of first) if (f.kind === 'SECTION_REMOVED' && !present.has(key)) changes.removed.push({ key, name: f.name, reviewStatus: f.reviewStatus });
  await tx.inspectionHistory.create({ data: { inspectionId, round, kind: 'RESUBMITTED', actorId, changes: { ...changes, ...(fromInspectorId ? { fromInspectorId } : {}) } as unknown as Prisma.InputJsonValue } });
  return changes;
}

/** One trail entry for a save that changed sections of an inspection a reviewer has already had (round > 0). */
async function auditChangedSections(inspectionId: string, jobNo: string | null, merged: MergeResult, category: 'mobile' | 'web', actorId: string): Promise<void> {
  if (merged.round === 0 || (!merged.changed.length && !merged.created.length && !merged.removed.length)) return;
  const names = (l: { name: string }[]) => l.map((x) => x.name).join(', ');
  await audit({
    category, action: 'section.changed_since_review', inspectionId, jobNo, target: { type: 'Inspection', id: inspectionId, label: jobNo },
    message: [`Round ${merged.round}:`, merged.changed.length ? `changed ${names(merged.changed)}` : '', merged.created.length ? `new ${names(merged.created)}` : '', merged.removed.length ? `removed ${names(merged.removed)}` : ''].filter(Boolean).join(' '),
    metadata: { round: merged.round, by: actorId, changed: merged.changed.map((x) => x.key), created: merged.created.map((x) => x.key), removed: merged.removed.map((x) => x.key) },
  });
}

/** Every uploaded photo (by id) that these sections point at. */
export function referencedPhotoIds(sections: { answers?: unknown; photos?: unknown; damages?: unknown }[]): string[] {
  const ids = new Set<string>();
  for (const m of JSON.stringify(sections.map((s) => [s.answers, s.photos, s.damages])).matchAll(/\/api\/v1\/media\/([0-9a-f-]{36})/gi)) ids.add(m[1]!.toLowerCase());
  return [...ids];
}

/** The ids among `ids` that the server does not hold a photo for. */
export async function missingPhotoIds(ids: string[]): Promise<string[]> {
  const have = new Set<string>();
  for (let i = 0; i < ids.length; i += 1000) {
    const rows = await prisma.photo.findMany({ where: { id: { in: ids.slice(i, i + 1000) } }, select: { id: true } });
    for (const r of rows) have.add(r.id);
  }
  return ids.filter((id) => !have.has(id));
}

/** Saves of one section folded into the next audit entry (the phone saves a section every few seconds while it is being edited). */
const syncFolded = new Map<string, number>();

/**
 * What was actually stored for an inspection: its sections (other than Job Information) and the distinct uploaded photos they reference.
 * Of the photos just `sent`, those the office has deleted count too: they arrived, and are left out on purpose (lib/deletedPhotos.ts).
 */
export async function receiptFor(inspectionId: string, sent: string[] = []): Promise<{ sections: number; photos: number }> {
  const secs = await prisma.section.findMany({ where: { inspectionId }, select: { key: true, answers: true, photos: true, damages: { select: { photos: true } } } });
  const ids = new Set<string>();
  for (const s of secs) for (const m of JSON.stringify([s.answers, s.photos, s.damages]).matchAll(/\/api\/v1\/media\/([0-9a-f-]{36})/gi)) ids.add(m[1]!.toLowerCase());
  for (const id of await deletedAmong(prisma, sent)) ids.add(id);
  const found = ids.size ? await prisma.photo.count({ where: { id: { in: [...ids] } } }) : 0;
  return { sections: secs.filter((s) => s.key !== 'job-info').length, photos: found };
}

async function submit(inspectorId: string, input: SubmitInspectionInput) {
  // A blank (Job-Information-only) submission for a job that already has a real inspection from this inspector is a leftover, not a new
  // inspection: refuse it, so it cannot sit beside -- or stand in for -- the real one.
  if (input.jobNo && !input.sections.some((s) => s.key !== 'job-info')) {
    const real = await prisma.inspection.findFirst({
      where: { inspectorId, jobNo: { equals: input.jobNo, mode: 'insensitive' }, createdAt: { gte: new Date(Date.now() - 14 * 24 * 3600 * 1000) }, sections: { some: { key: { not: 'job-info' } } } },
      select: { id: true },
    });
    if (real) throw new ApiError(409, `An inspection for ${input.jobNo} with real content already exists; this blank one was not saved.`, 'BLANK_DUPLICATE');
  }
  const data = {
    inspectionType: input.inspectionType,
    propertyType: input.propertyType,
    jobNo: input.jobNo,
    address: input.address,
    suburb: input.suburb,
    client: input.client,
    date: input.date ? new Date(input.date) : new Date(),
    notes: input.notes ?? '',
    overallProgress: input.overallProgress ?? 0,
    status: 'DRAFT' as const,
    // The phone's final submit (the inspection is then checked on the dashboard and sent for review): "submitted from phone". Not one
    // started on the website (it says so): that has not been on a phone, and can still be carried on with there.
    ...(savedFrom(input.deviceId) === 'web' ? {} : { submittedFromPhoneAt: new Date() }),
    ...(input.payload ? { payload: input.payload as Prisma.InputJsonValue } : {}),
    sections: { create: input.sections.map(sectionCreateData) },
  };

  // The inspection may already be on the server: the phone saves each section as it is finished (syncSection), and an assigned
  // Post-Dilapidation job is a row admin made. Either way this call completes that one row -- it replaces its sections with the
  // full set and never makes a second inspection. Sending it again (a retry after a lost reply) is harmless.
  const targetId = input.assignmentId ?? input.id;
  const existing = targetId ? await prisma.inspection.findUnique({ where: { id: targetId }, select: { id: true, inspectorId: true, withInspectorId: true, status: true, baselineReportId: true } }) : null;
  if (input.assignmentId && !existing) throw ApiError.notFound('Assigned job not found');
  if (existing) assertHolder(existing, inspectorId, input.assignmentId ? 'This job is not assigned to you' : 'You can only change your own inspections');
  if (existing && existing.status !== 'DRAFT') {
    // Already finalised: this is a retry of something that has already arrived. Leave it exactly as it is.
    return { inspection: await prisma.inspection.findUniqueOrThrow({ where: { id: existing.id } }), mode: 'unchanged' as const };
  }
  if (existing) {
    await applyPhoneDeletions(existing.id, input.sections, inspectorId);
    const { sections: _sections, inspectionType: _type, propertyType: _property, ...rest } = data;
    const fields = { ...kindFrom(input, existing), ...rest };
    // The full set: each section is matched to the stored one and keeps its review when its answers and photos did not change; a section
    // missing from the set was removed (sectionMerge.ts).
    let merged: MergeResult | null = null;
    const inspection = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${existing.id} FOR UPDATE`;
      await takeSaveNumber(tx, existing.id, inspectorId, input);
      await tx.inspection.update({ where: { id: existing.id }, data: fields });
      merged = await mergeSections(tx, existing.id, input.sections, { full: true, actorId: inspectorId });
      await syncClientFromJobInfo(tx, existing.id);
      return tx.inspection.findUniqueOrThrow({ where: { id: existing.id } });
    });
    if (merged) await auditChangedSections(existing.id, input.jobNo ?? null, merged, 'mobile', inspectorId);
    await settleEgnyteFolder(existing.id, input.jobNo);
    return { inspection, mode: 'completed' as const };
  }

  const inspection = await prisma.$transaction(async (tx) => {
    const made = await tx.inspection.create({
      // A client-supplied id (the phone's draft id, made at the start of the inspection) is what its photos were uploaded under.
      data: { ...data, inspectorId, ...(input.id ? { id: input.id } : {}), saveNumber: 1, lastSavedById: inspectorId, lastSavedAt: new Date(), lastSavedDevice: input.deviceId ?? null },
    });
    await syncClientFromJobInfo(tx, made.id);
    return tx.inspection.findUniqueOrThrow({ where: { id: made.id } });
  });
  // The folder was created under that draft-local id the moment the first
  // photo was taken, well before the job number was known -- now that it
  // is, rename it so it's browsable in Egnyte by job number instead of a
  // UUID. Skipped when `input.id` is absent (nothing was ever uploaded
  // under a matching folder, e.g. a web-created draft).
  await settleEgnyteFolder(inspection.id, input.jobNo);
  return { inspection, mode: 'created' as const };
}

/**
 * Place the inspection's Egnyte folder ({root}/{batch}/{job}) now that its job number is final, and record where it is and
 * whether the office needs to look at it. Non-fatal: an Egnyte outage must never block submission -- it is recorded as
 * "failed" and can be re-run from the admin page (POST /web/inspections/:id/egnyte/resolve).
 */
export async function settleEgnyteFolder(inspectionId: string, jobNo: string | null | undefined): Promise<void> {
  try {
    const { settleInspectionFolder, isStorageEnabled } = await import('../../lib/storage');
    if (!isStorageEnabled()) return;
    const previous = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { egnytePath: true } });
    const sections = previous?.egnytePath ? await prisma.section.findMany({ where: { inspectionId }, select: { answers: true, photos: true, damages: { select: { photos: true } } } }) : [];
    const r = await settleInspectionFolder(inspectionId, jobNo, previous?.egnytePath, referencedPhotoIds(sections));
    if (!r) return;
    await prisma.inspection.update({
      where: { id: inspectionId },
      data: { egnytePath: r.status === 'unassigned' ? previous?.egnytePath ?? null : r.path, egnyteStatus: r.status, egnyteMessage: r.message ?? null, egnyteCheckedAt: new Date() },
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error('⚠️  Egnyte folder placement failed.', err);
    await prisma.inspection
      .update({ where: { id: inspectionId }, data: { egnyteStatus: 'failed', egnyteMessage: err instanceof Error ? err.message.slice(0, 500) : 'Egnyte folder placement failed', egnyteCheckedAt: new Date() } })
      .catch(() => undefined);
  }
}

/** Load a draft the given inspector owns, or explain why it can't be edited. */
async function requireOwnDraft(id: string, inspectorId: string) {
  const existing = await prisma.inspection.findUnique({
    where: { id },
    select: { id: true, inspectorId: true, withInspectorId: true, status: true, version: true },
  });
  if (!existing) throw ApiError.notFound('Inspection not found');
  assertHolder(existing, inspectorId);
  if (existing.status !== 'DRAFT') {
    throw new ApiError(409, 'Only a draft inspection can be edited', 'NOT_A_DRAFT');
  }
  return existing;
}

/**
 * Update a draft. When `sections` is supplied it replaces the stored set
 * outright -- the mobile form always holds the whole inspection, so merging
 * partial sections would risk leaving stale ones behind.
 */
async function update(id: string, inspectorId: string, input: UpdateInspectionInput) {
  await requireOwnDraft(id, inspectorId);
  if (input.sections) await applyPhoneDeletions(id, input.sections, inspectorId);
  const before = await prisma.inspection.findUnique({ where: { id }, select: { jobNo: true, address: true, suburb: true, client: true, notes: true, overallProgress: true } });

  let merged: MergeResult | null = null;
  const updated = await prisma.$transaction(async (tx) => {
    // Saves of the same draft take turns. The editor autosaves a second after typing stops and has a Save Draft button (and a draft
    // can be open in two tabs), so two saves can overlap. Locking the row makes the second save wait until the first has committed.
    await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${id} FOR UPDATE`;
    // Saved on the inspector's phone since this page loaded it: refused, so the page never overwrites newer work (saveNumber.ts).
    await takeSaveNumber(tx, id, inspectorId, { baseSaveNumber: input.baseSaveNumber, deviceId: input.deviceId ?? 'web' });
    if (input.sections) {
      // Each section keeps its review when its answers and photos did not change; one missing from the set was removed (sectionMerge.ts).
      merged = await mergeSections(tx, id, input.sections, { full: true, actorId: inspectorId });
    }
    return tx.inspection.update({
      where: { id },
      data: {
        ...(input.jobNo !== undefined ? { jobNo: input.jobNo } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.suburb !== undefined ? { suburb: input.suburb } : {}),
        ...(input.client !== undefined ? { client: input.client } : {}),
        ...(input.date !== undefined ? { date: new Date(input.date) } : {}),
        ...(input.notes !== undefined ? { notes: input.notes } : {}),
        ...(input.overallProgress !== undefined ? { overallProgress: input.overallProgress } : {}),
      },
    }).then(async (row) => {
      if (!input.sections) return row;
      await syncClientFromJobInfo(tx, id);
      if (row.preparedById) await syncJobFromJobInfo(tx, id);
      return tx.inspection.findUniqueOrThrow({ where: { id } });
    });
  });
  if (merged) await auditChangedSections(id, updated.jobNo, merged, 'web', inspectorId);
  // A corrected job number moves the photo folder to the right batch.
  if (input.jobNo || (updated.preparedById && updated.jobNo !== before?.jobNo)) await settleEgnyteFolder(id, updated.jobNo);
  const now = { jobNo: updated.jobNo, address: updated.address, suburb: updated.suburb, client: updated.client, notes: updated.notes, overallProgress: updated.overallProgress };
  const diff = diffFields(before as Record<string, unknown> | null, now, Object.keys(input).filter((k) => k in now));
  if (diff || input.sections) {
    await audit({
      category: 'web', action: 'inspection.edit', inspectionId: id, jobNo: updated.jobNo, target: { type: 'Inspection', id, label: updated.jobNo },
      before: diff?.before, after: diff?.after, message: input.sections ? `Draft edited (${input.sections.length} sections saved)` : 'Draft details edited',
      metadata: input.sections ? { sectionsSaved: input.sections.length } : undefined,
    });
  }
  return updated;
}

/** What sending for review writes. One that was returned loses its "returned" marks (the history keeps them) and is a new version. */
export const sentForReview = (returned: boolean) => ({
  status: 'SUBMITTED' as const, submittedAt: new Date(), withInspectorId: null,
  // A resubmission is a new version: its review job is keyed by inspection + version, so the same version again was refused (409).
  ...(returned ? { returnedAt: null, returnedById: null, returnReason: null, returnRevisions: Prisma.DbNull, version: { increment: 1 } } : {}),
});

/** Queues the automatic review of an inspection that was just sent for review. */
export async function queueReview(inspection: { id: string; version: number }) {
  const reviewJob = await prisma.reviewJob.create({
    data: { inspectionId: inspection.id, version: inspection.version },
  });

  // The inspection is already submitted and in the reviewers' list. The automatic review is a bonus, so a queue that is down
  // must never fail the submission (the phone would retry a submission the server already holds). The job stays QUEUED and
  // the `reviews.requeue` job picks it up again once the queue is back.
  try {
    // De-duplicated by inspection + version, so a duplicate enqueue is a no-op.
    await enqueueReview({ reviewJobId: reviewJob.id, inspectionId: inspection.id, version: inspection.version });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    // eslint-disable-next-line no-console
    console.error(`[queue:FAILED] could not queue the review of ${inspection.id}: ${message}`);
    await prisma.reviewJob.update({ where: { id: reviewJob.id }, data: { error: `Not queued: ${message}`.slice(0, 500) } }).catch(() => undefined);
  }
  return reviewJob;
}

/**
 * Finalize a draft: mark it SUBMITTED (unassigned -- any reviewer can take it) and enqueue the async
 * multi-agent review. This is the point of no return for the inspector -- after
 * this the inspection is in the reviewer's queue and no longer editable.
 */
async function finalize(id: string, inspectorId: string) {
  // Asking again for an inspection the server already holds as submitted (a phone retrying after an answer was lost) is a success, not a
  // conflict: the phone must be able to clear it from its queue.
  const held = await prisma.inspection.findUnique({ where: { id }, select: { inspectorId: true, status: true } });
  // ...also for the inspector it was passed to, who sent it back (they no longer hold it once it is submitted).
  const sentBackByThem = held?.status === 'SUBMITTED' && held.inspectorId !== inspectorId
    && (await prisma.inspectionHistory.findFirst({ where: { inspectionId: id, kind: 'RESUBMITTED' }, orderBy: { createdAt: 'desc' }, select: { actorId: true } }))?.actorId === inspectorId;
  if (held && (held.inspectorId === inspectorId || sentBackByThem) && held.status === 'SUBMITTED') {
    const inspection = await prisma.inspection.findUniqueOrThrow({ where: { id } });
    const reviewJob = await prisma.reviewJob.findFirst({ where: { inspectionId: id }, orderBy: { queuedAt: 'desc' } });
    return { inspection, reviewJob: reviewJob ?? (await prisma.reviewJob.create({ data: { inspectionId: id, version: inspection.version } })) };
  }
  await requireOwnDraft(id, inspectorId);

  // Deliberately NOT given to a reviewer: it waits unassigned until a reviewer (or an admin) takes it. One that its reviewer returned for
  // changes still has that reviewer, so it goes straight back to them; the "returned" marks are cleared (the trail keeps them).
  const before = await prisma.inspection.findUniqueOrThrow({ where: { id }, select: { returnedAt: true } });
  const inspection = await prisma.$transaction(async (tx) => {
    const sent = await tx.inspection.update({ where: { id }, data: sentForReview(!!before.returnedAt) });
    // Sent back after a return: close the round with what changed in it, for the reviewer's banner and the history.
    if (before.returnedAt) await recordResubmission(tx, id, sent.returnCount ?? 0, inspectorId);
    return sent;
  });
  if (before.returnedAt) await noteResubmitted(id).catch(() => undefined);

  const reviewJob = await queueReview(inspection);
  return { inspection, reviewJob };
}

/**
 * Jobs admin has pushed to this inspector as a Post-Dilapidation baseline
 * comparison, not yet picked up (no sections filled in yet -- once the
 * inspector submits, `submit`'s `assignmentId` path fills the row in and it
 * naturally drops off this list). What the mobile app's "Assigned Jobs"
 * entry point polls.
 */
async function listAssigned(inspectorId: string) {
  const rows = await prisma.inspection.findMany({
    where: {
      inspectorId,
      OR: [
        { baselineInspectionId: { not: null }, sections: { none: {} } },
        // From an original report: listed until it is sent for review (the phone saves sections to the server as the inspector works).
        { baselineReportId: { not: null }, submittedAt: null, status: 'DRAFT', returnedAt: null },
      ],
    },
    include: {
      _count: { select: { sections: true } },
      baselineInspection: { select: { id: true, jobNo: true, address: true, client: true, propertyType: true } },
      baselineReport: { select: { id: true, originalJobNo: true, originalDateText: true, address: true, meta: true } },
    },
    orderBy: { createdAt: 'desc' },
  });
  return rows.map((r) => ({
    id: r.id,
    inspectionType: r.inspectionType,
    propertyType: r.propertyType,
    jobNo: r.jobNo,
    address: r.address,
    suburb: r.suburb,
    client: r.client,
    // Already started (on this or another phone, or on the web): opening it carries on from the server's copy (GET /inspections/:id/continue).
    started: r._count.sections > 0,
    saveNumber: r.saveNumber,
    lastSavedAt: r.lastSavedAt ? r.lastSavedAt.toISOString() : null,
    baseline: r.baselineInspection,
    baselineReport: r.baselineReport
      ? {
          id: r.baselineReport.id,
          originalJobNo: r.baselineReport.originalJobNo,
          originalDateText: r.baselineReport.originalDateText,
          descriptionOverview: (r.baselineReport.meta as { descriptionOverview?: string } | null)?.descriptionOverview ?? null,
        }
      : null,
  }));
}

/**
 * Inspections the inspector's reviewer sent back to be corrected (drafts again, with a reason), newest first. The phone lists these under
 * "Returned to you" and can open one for editing (getReturnedForEdit).
 */
async function listReturned(inspectorId: string) {
  const rows = await prisma.inspection.findMany({
    // The ones this inspector holds: their own (unless passed to someone else) and the ones passed to them with "Send to…".
    where: { status: 'DRAFT', returnedAt: { not: null }, OR: [{ withInspectorId: inspectorId }, { inspectorId, withInspectorId: null }] },
    orderBy: { returnedAt: 'desc' },
    select: { id: true, inspectionType: true, propertyType: true, jobNo: true, address: true, suburb: true, client: true, returnedAt: true, returnedById: true, returnReason: true, returnRevisions: true, returnCount: true, updatedAt: true, inspectorId: true, withInspectorId: true },
  });
  const names = await returnerNames(rows.flatMap((r) => [r.returnedById, r.withInspectorId ? r.inspectorId : null]));
  return rows.map((r) => ({
    id: r.id, inspectionType: r.inspectionType, propertyType: r.propertyType, jobNo: r.jobNo, address: r.address, suburb: r.suburb, client: r.client,
    returnedAt: r.returnedAt!.toISOString(), returnedBy: r.returnedById ? names.get(r.returnedById) ?? null : null, reason: r.returnReason ?? '', returnCount: r.returnCount,
    updatedAt: r.updatedAt.toISOString(), revisions: storedRevisions(r.returnRevisions),
    // Passed to this inspector by "Send to…": whose inspection it is (they stay its inspector on the report). null for their own.
    originalInspector: r.withInspectorId ? names.get(r.inspectorId) ?? null : null,
  }));
}

async function returnerNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))];
  const users = want.length ? await prisma.user.findMany({ where: { id: { in: want } }, select: { id: true, name: true, email: true } }) : [];
  return new Map(users.map((u) => [u.id, u.name ?? u.email]));
}

/** The number a photo was saved under in Egnyte ("…/12.jpg" or "…/12-ab12cd34.jpg"), if it has one. */
export function photoNumberOfKey(storageKey: string | null | undefined): number | null {
  const m = /(?:^|\/)(\d{1,5})(?:-[0-9a-f]{8})?\.[a-z0-9]+$/i.exec(storageKey ?? '');
  return m ? Number(m[1]) : null;
}

/**
 * Everything the phone needs to carry on editing a returned inspection: its top fields, every section with its raw answers, and photo links
 * signed for long enough to download them all onto the phone. Only the inspector's own, and only while it is a returned draft. Also says
 * which number the next new photo should get, so a photo taken now never reuses an existing photo's name.
 */
async function getReturnedForEdit(id: string, inspectorId: string) {
  return draftForEdit(id, inspectorId, 'returned');
}

/**
 * The same, for any unfinished inspection the inspector holds (Continue on another phone): started on one phone, carried on on another
 * -- A -> B -> A any number of times -- each time from the latest copy on the server. Says how many photos have not reached the server
 * yet (the phone they were taken on still holds them), so the phone can say so before opening it.
 */
async function getForContinue(id: string, inspectorId: string) {
  await markOpened(id, inspectorId); // one the office made: theirs from now on
  return draftForEdit(id, inspectorId, 'continue');
}

async function draftForEdit(id: string, inspectorId: string, mode: 'returned' | 'continue') {
  const row = await prisma.inspection.findUnique({
    where: { id },
    include: { sections: { orderBy: { order: 'asc' }, include: { damages: { orderBy: { order: 'asc' } } } } },
  });
  if (!row) throw ApiError.notFound('Inspection not found');
  assertHolder(row, inspectorId);
  if (mode === 'returned' && (row.status !== 'DRAFT' || !row.returnedAt)) throw new ApiError(409, 'This inspection is not waiting for your changes.', 'NOT_RETURNED');
  if (mode === 'continue' && row.status !== 'DRAFT') throw new ApiError(409, 'This inspection has already been sent for review', 'NOT_A_DRAFT');
  const ids = referencedPhotoIds(row.sections);
  // A deleted photo does not go back to the phone.
  const deleted = await deletedAmong(prisma, ids.map((i) => i.toLowerCase()));
  for (const s of deleted.length ? row.sections : []) {
    const { answers, fields, reportText, photos } = s;
    Object.assign(s, removeMediaIds({ answers, fields, reportText, photos }, deleted));
    for (const d of s.damages) d.photos = removeMediaIds(d.photos, deleted);
  }
  let maxNumber = 0;
  for (let i = 0; i < ids.length; i += 1000) {
    const photos = await prisma.photo.findMany({ where: { id: { in: ids.slice(i, i + 1000) } }, select: { storageKey: true } });
    for (const p of photos) maxNumber = Math.max(maxNumber, photoNumberOfKey(p.storageKey) ?? 0);
  }
  const names = await returnerNames([row.returnedById]);
  return signMediaLinks({
    id: row.id,
    inspectionType: row.inspectionType,
    propertyType: row.propertyType,
    jobNo: row.jobNo,
    address: row.address,
    suburb: row.suburb,
    client: row.client,
    date: row.date.toISOString().slice(0, 10),
    notes: row.notes,
    overallProgress: row.overallProgress,
    baselineInspectionId: row.baselineInspectionId,
    // A Post-Dilapidation job from an original report: the phone reads the original through this job's own id.
    baselineReportId: row.baselineReportId,
    // Made by the office ("New inspection"): discarding it on the phone leaves this copy.
    fromOffice: !!row.preparedById,
    payload: row.payload ?? null,
    returnedAt: row.returnedAt ? row.returnedAt.toISOString() : null,
    returnedBy: row.returnedById ? names.get(row.returnedById) ?? null : null,
    reason: row.returnReason ?? '',
    revisions: storedRevisions(row.returnRevisions),
    nextPhotoNumber: maxNumber + 1,
    photoCount: ids.length,
    // Which copy this is (saveNumber.ts): the phone's next save is based on it.
    saveNumber: row.saveNumber,
    lastSavedAt: row.lastSavedAt ? row.lastSavedAt.toISOString() : null,
    lastSavedFrom: savedFrom(row.lastSavedDevice),
    pendingPhotos: row.sections.reduce((n, s) => n + (s.pendingPhotos ?? 0), 0),
    sections: row.sections.map((s) => ({
      key: s.key, name: s.name, icon: s.icon, order: s.order,
      status: s.status === 'COMPLETE' ? 'complete' : s.status === 'PARTIAL' ? 'partial' : 'pending',
      reportText: s.reportText, fields: s.fields ?? {}, answers: s.answers ?? null, photos: s.photos ?? [],
      pendingPhotos: s.pendingPhotos ?? 0,
      damages: s.damages.map((d) => ({ type: d.type, location: d.location, direction: d.direction, widthMm: d.widthMm, lengthMm: d.lengthMm, notes: d.notes, photos: d.photos ?? [] })),
    })),
  }, RETURNED_LINK_MINUTES);
}

/** The unfinished inspections this inspector holds (not ones returned by a reviewer, listed under "Returned to you"), newest save first. */
const heldBy = (inspectorId: string): Prisma.InspectionWhereInput => ({ OR: [{ withInspectorId: inspectorId }, { inspectorId, withInspectorId: null }] });

/**
 * The inspector's unfinished inspections on the server: what another phone lists as "On another device" (the ones it does not hold), with
 * "Last saved 10:42" and how much is in each, and the ones the office made for them (`newFromOffice`). An assigned Post-Dilapidation job
 * nobody has started yet is not here (it is under Assigned Jobs).
 */
/** The construction stage chosen in Job Information ("slab"), or null. */
function stageIdOf(sections: { key: string; answers: unknown }[]): string | null {
  const id = (sections.find((s) => s.key === 'job-info')?.answers as { constructionStage?: unknown } | null | undefined)?.constructionStage;
  return typeof id === 'string' && id ? id : null;
}

async function listInProgress(inspectorId: string) {
  const rows = await prisma.inspection.findMany({
    where: { status: 'DRAFT', returnedAt: null, submittedAt: null, submittedFromPhoneAt: null, ...heldBy(inspectorId), sections: { some: {} } },
    orderBy: [{ lastSavedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
    take: 200,
    select: {
      id: true, inspectionType: true, propertyType: true, jobNo: true, address: true, suburb: true, client: true, date: true, createdAt: true, updatedAt: true,
      saveNumber: true, lastSavedAt: true, lastSavedDevice: true, baselineInspectionId: true, baselineReportId: true,
      status: true, inspectorId: true, preparedById: true, lastSavedById: true,
      sections: { select: { key: true, status: true, pendingPhotos: true, answers: true, photos: true, damages: { select: { photos: true } } } },
    },
  });
  return rows.map((r) => ({
    id: r.id, inspectionType: r.inspectionType, propertyType: r.propertyType, jobNo: r.jobNo, address: r.address, suburb: r.suburb, client: r.client,
    date: r.date.toISOString().slice(0, 10),
    sections: r.sections.filter((s) => s.key !== 'job-info').length,
    completeSections: r.sections.filter((s) => s.key !== 'job-info' && s.status === 'COMPLETE').length,
    photos: referencedPhotoIds(r.sections).length,
    pendingPhotos: r.sections.reduce((n, s) => n + (s.pendingPhotos ?? 0), 0),
    saveNumber: r.saveNumber,
    lastSavedAt: (r.lastSavedAt ?? r.updatedAt).toISOString(),
    lastSavedFrom: savedFrom(r.lastSavedDevice),
    // Two stages of one building job have the same number: the phone names the stage as well.
    stageId: stageIdOf(r.sections),
    // Made by the office and nothing done in it yet: the phone lists it as "New from the office".
    newFromOffice: isUntouched(r),
    assignmentId: r.baselineInspectionId || r.baselineReportId ? r.id : null,
    baselineInspectionId: r.baselineInspectionId,
    baselineReportId: r.baselineReportId,
  }));
}

export type DraftState =
  | { state: 'draft'; saveNumber: number; lastSavedAt: string | null; lastSavedFrom: 'phone' | 'web' | 'office'; byThisPhone: boolean; returned: boolean }
  | { state: 'submitted'; submittedAt: string | null }
  | { state: 'passed-on' }
  | { state: 'gone' };

/**
 * How each of a phone's unfinished inspections stands on the server, asked right after signing in: still a draft (and which copy the server
 * holds, so the phone can tell whether its own copy is still the latest), already sent for review, passed to another inspector, or not on
 * the server (never sent, or discarded). Another inspector's inspection reads as "gone": it says nothing about it.
 */
async function draftStates(inspectorId: string, ids: string[], deviceId?: string): Promise<Record<string, DraftState>> {
  const rows = ids.length
    ? await prisma.inspection.findMany({
        where: { id: { in: ids } },
        select: { id: true, status: true, inspectorId: true, withInspectorId: true, submittedAt: true, submittedFromPhoneAt: true, returnedAt: true, saveNumber: true, lastSavedAt: true, lastSavedDevice: true },
      })
    : [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const out: Record<string, DraftState> = {};
  for (const id of ids) {
    const r = byId.get(id);
    if (!r || (r.inspectorId !== inspectorId && r.withInspectorId !== inspectorId)) { out[id] = { state: 'gone' }; continue; }
    if (r.status !== 'DRAFT') { out[id] = { state: 'submitted', submittedAt: r.submittedAt ? r.submittedAt.toISOString() : null }; continue; }
    // Submitted from a phone (waiting on the dashboard to be sent for review), and not returned since.
    if (r.submittedFromPhoneAt && (!r.returnedAt || r.submittedFromPhoneAt > r.returnedAt)) { out[id] = { state: 'submitted', submittedAt: r.submittedFromPhoneAt.toISOString() }; continue; }
    if (holderOf(r) !== inspectorId) { out[id] = { state: 'passed-on' }; continue; }
    out[id] = {
      state: 'draft', saveNumber: r.saveNumber, lastSavedAt: r.lastSavedAt ? r.lastSavedAt.toISOString() : null, lastSavedFrom: savedFrom(r.lastSavedDevice),
      byThisPhone: !!deviceId && r.lastSavedDevice === deviceId, returned: !!r.returnedAt,
    };
  }
  return out;
}

/** Long enough for a phone on a slow connection to download every photo of a large inspection. */
const RETURNED_LINK_MINUTES = 120;

/**
 * Read-only reference data for a Post-Dilapidation job: every section of the
 * assigned job's baseline, as last recorded. Restricted to the inspector the
 * job is assigned to -- this is what lets DynamicSectionScreen show "what
 * was recorded last time" while the inspector fills in the comparison.
 */
async function getBaselineSections(assignedInspectionId: string, inspectorId: string) {
  const assigned = await prisma.inspection.findUnique({
    where: { id: assignedInspectionId },
    include: { baselineInspection: { include: { sections: true } } },
  });
  if (!assigned) throw ApiError.notFound('Inspection not found');
  if (assigned.inspectorId !== inspectorId) throw ApiError.forbidden('This job is not assigned to you');
  if (!assigned.baselineInspection) throw ApiError.notFound('This job has no baseline set');

  // A photo deleted since is not shown from the baseline either.
  const sections = await withoutDeletedPhotos(prisma, assigned.baselineInspection.sections);
  return signMediaLinks(sections.map((s) => ({
    key: s.key,
    name: s.name,
    reportText: s.reportText,
    fields: s.fields,
    photos: s.photos,
  })));
}

/** Fetch an inspection with its latest review job + summary. */
async function getById(id: string) {
  const inspection = await prisma.inspection.findUnique({
    where: { id },
    include: {
      reviewSummary: true,
      reviewJobs: { orderBy: { queuedAt: 'desc' }, take: 1, include: { results: true } },
    },
  });
  if (!inspection) throw ApiError.notFound('Inspection not found');
  return inspection;
}

/**
 * The job number a report prints (its footer): the one a reviewer typed into Job Information when they corrected it, otherwise the
 * inspection's own. The inspection's own job number (its folder, its lists) is not touched by that correction.
 */
/** The client name the report prints (the cover and the PDF / Word footers): see jobInfoClient.ts. */
async function reportClientName(id: string, client: string | null): Promise<string> {
  const section = await prisma.section.findFirst({ where: { inspectionId: id, key: { startsWith: 'job-info' } }, select: { fields: true } });
  return reportClientNameFrom(section?.fields, client);
}

async function reportJobNo(id: string, jobNo: string | null): Promise<string> {
  const section = await prisma.section.findFirst({ where: { inspectionId: id, key: { startsWith: 'job-info' } }, select: { fields: true } });
  const typed = (section?.fields as Record<string, unknown> | null)?.jobNo;
  return typeof typed === 'string' && typed.trim() ? typed.trim() : jobNo ?? '';
}

/**
 * Upload one inspection photo; returns a URL that proxies through this
 * backend. `inspectionId`/`sectionKey`, when given, group the file under
 * that inspection's own section folder in Egnyte -- mobile passes them
 * alongside each photo (it has a draft-local inspection id from the moment
 * the inspection starts, well before submit, precisely so uploads can be
 * grouped correctly as they happen).
 */
async function uploadPhoto(
  buffer: Buffer,
  contentType: string,
  originalName: string,
  inspectionId?: string,
  sectionKey?: string,
  jobNo?: string,
  photoId?: string,
  photoNumber?: number,
) {
  const { uploadPhoto: store } = await import('../../lib/storage');
  const ext = (originalName.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  return store(buffer, contentType || 'image/jpeg', ext, inspectionId, sectionKey, undefined, undefined, { jobNo, photoId, photoNumber });
}

/**
 * A section's `photos` array holds any images the inspector attached that
 * aren't tied to a specific template field (e.g. extra shots from an
 * external camera) -- everything field-bound lives in `answers` instead.
 * Used to build the "download all" zip so a reviewer doesn't have to open
 * each image individually.
 */
async function getSectionPhotos(sectionId: string): Promise<{ name: string; photos: string[] }> {
  const section = await prisma.section.findUnique({ where: { id: sectionId }, select: { key: true, name: true, photos: true, inspection: { select: { sectionHeadings: true } } } });
  if (!section) throw ApiError.notFound('Section not found');
  // A deleted photo is in no download. Named by its heading as the reviewer edited it, if they did (item 13).
  const photos = await withoutDeletedPhotos(prisma, (section.photos as unknown as string[] | null) ?? []);
  return { name: sectionHeadingOf(storedHeadings(section.inspection.sectionHeadings), section.key, section.name), photos };
}

/** The photo ids a value holds anywhere inside it (photo lists, answers, defect details): every `/api/v1/media/<id>` link, in order. */
function mediaIdsIn(value: unknown, out: string[]): void {
  if (typeof value === 'string') {
    for (const m of value.matchAll(/\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi)) out.push(m[1]!.toLowerCase());
  } else if (Array.isArray(value)) {
    for (const v of value) mediaIdsIn(v, out);
  } else if (value && typeof value === 'object') {
    for (const v of Object.values(value)) mediaIdsIn(v, out);
  }
}

/**
 * Every photo of one inspection, grouped by section in report order: the section's own photos, then the photos inside its answers
 * (rows, defect details) and its damage records. A photo used in several places is listed once, under the first section it appears in.
 * Photos a reviewer left out of the report are still included -- they are still the inspection's original photos. Deleted photos are
 * not (web/deletedPhotos.service.ts): they are in no download and in no count. A section is named by its heading as the reviewer edited it, if
 * they did (item 13, lib/sectionHeadings.ts), as in the report.
 */
async function getInspectionPhotos(inspectionId: string): Promise<{ jobNo: string | null; sections: { name: string; photoIds: string[] }[] }> {
  const inspection = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    select: {
      jobNo: true,
      sectionHeadings: true,
      sections: { orderBy: { order: 'asc' }, select: { key: true, name: true, photos: true, answers: true, damages: { orderBy: { order: 'asc' }, select: { photos: true } } } },
    },
  });
  if (!inspection) throw ApiError.notFound('Inspection not found');
  const headings = storedHeadings(inspection.sectionHeadings);
  const seen = new Set<string>();
  const sections = (await withoutDeletedPhotos(prisma, inspection.sections))
    .map((s) => {
      const ids: string[] = [];
      mediaIdsIn(s.photos, ids);
      mediaIdsIn(s.answers, ids);
      for (const d of s.damages) mediaIdsIn(d.photos, ids);
      const photoIds = ids.filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
      return { name: sectionHeadingOf(headings, s.key, s.name), photoIds };
    })
    .filter((s) => s.photoIds.length > 0);
  return { jobNo: inspection.jobNo, sections };
}

export const inspectionsService = {
  listReturned,
  getReturnedForEdit,
  getForContinue,
  listInProgress,
  draftStates,
  syncSection,
  submit,
  update,
  finalize,
  getById,
  reportJobNo,
  reportClientName,
  uploadPhoto,
  listAssigned,
  getBaselineSections,
  getSectionPhotos,
  getInspectionPhotos,
};
