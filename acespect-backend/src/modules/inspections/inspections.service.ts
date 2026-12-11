import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit, diffFields, firstWithin } from '../../lib/auditTrail';
import { enqueueReview } from '../../lib/queue';
import { signMediaLinks } from '../../lib/mediaLinks';
import { noteResubmitted, storedRevisions } from '../web/returnToInspector.service';
import { SubmitInspectionInput, SyncSectionInput, UpdateInspectionInput } from './inspections.schemas';

const SEC_STATUS: Record<string, 'COMPLETE' | 'PARTIAL' | 'PENDING'> = {
  complete: 'COMPLETE',
  partial: 'PARTIAL',
  pending: 'PENDING',
};

/** Shared shape for writing a section (+ its damages) from the mobile payload. */
export function sectionCreateData(s: SubmitInspectionInput['sections'][number]) {
  return {
    key: s.key,
    name: s.name,
    icon: s.icon,
    order: s.order,
    status: SEC_STATUS[s.status] ?? 'PENDING',
    reportText: s.reportText,
    fields: s.fields as Prisma.InputJsonValue,
    // Raw answers are what makes the section editable again later.
    ...(s.answers ? { answers: s.answers as Prisma.InputJsonValue } : {}),
    photos: s.photos as unknown as Prisma.InputJsonValue,
    damages: {
      create: s.damages.map((d) => ({
        type: d.type,
        location: d.location,
        direction: d.direction,
        widthMm: d.widthMm,
        lengthMm: d.lengthMm,
        notes: d.notes,
        photos: d.photos as unknown as Prisma.InputJsonValue,
        order: d.order,
      })),
    },
  };
}

/**
 * Persist an inspection from the mobile app as a DRAFT owned by the inspector.
 * It deliberately does NOT go to a reviewer yet: the inspector reviews it on
 * their dashboard, edits anything that needs correcting, then calls `finalize`,
 * which is what assigns a reviewer and enqueues the AI review. (Before, submit
 * went straight to SUBMITTED and into the review queue, leaving no chance to
 * correct a mistake.)
 */
/**
 * Save ONE section of an inspection (creating the inspection on the first call). This is what keeps the server holding the inspection
 * while the inspector works: if the phone is lost or the final submit fails, everything up to the last saved section is already here.
 * Saving the same section again replaces it, so retries are safe.
 */
async function syncSection(inspectorId: string, id: string, input: SyncSectionInput) {
  const existing = await prisma.inspection.findUnique({ where: { id }, select: { id: true, inspectorId: true, status: true, jobNo: true, egnyteStatus: true } });
  if (existing && existing.inspectorId !== inspectorId) throw ApiError.forbidden('You can only change your own inspections');
  if (existing && existing.status !== 'DRAFT') throw new ApiError(409, 'This inspection has already been sent for review', 'NOT_A_DRAFT');

  const top = {
    inspectionType: input.inspectionType,
    propertyType: input.propertyType,
    ...(input.jobNo !== undefined ? { jobNo: input.jobNo } : {}),
    ...(input.address !== undefined ? { address: input.address } : {}),
    ...(input.suburb !== undefined ? { suburb: input.suburb } : {}),
    ...(input.client !== undefined ? { client: input.client } : {}),
    ...(input.date ? { date: new Date(input.date) } : {}),
  };
  let created = false;
  if (!existing) {
    try {
      await prisma.inspection.create({ data: { id, inspectorId, status: 'DRAFT', ...top } });
      created = true;
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e; // another save created it a moment ago: carry on as an update
    }
  }
  await prisma.$transaction(async (tx) => {
    await tx.section.deleteMany({ where: { inspectionId: id, key: input.section.key } });
    await tx.inspection.update({ where: { id }, data: { ...top, sections: { create: sectionCreateData(input.section) } } });
  });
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
  return { inspectionId: id, ...receipt };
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

/** What was actually stored for an inspection: its sections (other than Job Information) and the distinct uploaded photos they reference. */
export async function receiptFor(inspectionId: string): Promise<{ sections: number; photos: number }> {
  const secs = await prisma.section.findMany({ where: { inspectionId }, select: { key: true, answers: true, photos: true, damages: { select: { photos: true } } } });
  const ids = new Set<string>();
  for (const s of secs) for (const m of JSON.stringify([s.answers, s.photos, s.damages]).matchAll(/\/api\/v1\/media\/([0-9a-f-]{36})/gi)) ids.add(m[1]!.toLowerCase());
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
    ...(input.payload ? { payload: input.payload as Prisma.InputJsonValue } : {}),
    sections: { create: input.sections.map(sectionCreateData) },
  };

  // The inspection may already be on the server: the phone saves each section as it is finished (syncSection), and an assigned
  // Post-Dilapidation job is a row admin made. Either way this call completes that one row -- it replaces its sections with the
  // full set and never makes a second inspection. Sending it again (a retry after a lost reply) is harmless.
  const targetId = input.assignmentId ?? input.id;
  const existing = targetId ? await prisma.inspection.findUnique({ where: { id: targetId }, select: { id: true, inspectorId: true, status: true } }) : null;
  if (input.assignmentId && !existing) throw ApiError.notFound('Assigned job not found');
  if (existing && existing.inspectorId !== inspectorId) throw ApiError.forbidden(input.assignmentId ? 'This job is not assigned to you' : 'You can only change your own inspections');
  if (existing && existing.status !== 'DRAFT') {
    // Already finalised: this is a retry of something that has already arrived. Leave it exactly as it is.
    return { inspection: await prisma.inspection.findUniqueOrThrow({ where: { id: existing.id } }), mode: 'unchanged' as const };
  }
  if (existing) {
    const { sections: _sections, ...fields } = data;
    const inspection = await prisma.$transaction(async (tx) => {
      await tx.section.deleteMany({ where: { inspectionId: existing.id } });
      return tx.inspection.update({ where: { id: existing.id }, data: { ...fields, sections: data.sections } });
    });
    await settleEgnyteFolder(existing.id, input.jobNo);
    return { inspection, mode: 'completed' as const };
  }

  const inspection = await prisma.inspection.create({
    // A client-supplied id (the phone's draft id, made at the start of the inspection) is what its photos were uploaded under.
    data: { ...data, inspectorId, ...(input.id ? { id: input.id } : {}) },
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
    select: { id: true, inspectorId: true, status: true, version: true },
  });
  if (!existing) throw ApiError.notFound('Inspection not found');
  if (existing.inspectorId !== inspectorId) {
    throw ApiError.forbidden('You can only change your own inspections');
  }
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
  const before = await prisma.inspection.findUnique({ where: { id }, select: { jobNo: true, address: true, suburb: true, client: true, notes: true, overallProgress: true } });

  const updated = await prisma.$transaction(async (tx) => {
    if (input.sections) {
      // Saves of the same draft take turns. The editor autosaves a second after typing stops and has a Save Draft button (and a draft
      // can be open in two tabs), so two saves can overlap: each would delete the sections it can see and then add a full set, leaving
      // every section twice. Locking the row makes the second save wait until the first has committed, then replace that set.
      await tx.$queryRaw`SELECT id FROM inspections WHERE id = ${id} FOR UPDATE`;
      // Damages cascade from sections, so deleting sections clears them too.
      await tx.section.deleteMany({ where: { inspectionId: id } });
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
        ...(input.sections ? { sections: { create: input.sections.map(sectionCreateData) } } : {}),
      },
    });
  });
  // A corrected job number moves the photo folder to the right batch.
  if (input.jobNo) await settleEgnyteFolder(id, input.jobNo);
  const now = { jobNo: updated.jobNo, address: updated.address, suburb: updated.suburb, client: updated.client, notes: updated.notes, overallProgress: updated.overallProgress };
  const diff = diffFields(before as Record<string, unknown> | null, now, Object.keys(input).filter((k) => k in now));
  if (diff || input.sections) {
    await audit({
      category: 'web', action: 'inspection.edit', inspectionId: id, jobNo: updated.jobNo, target: { type: 'Inspection', id, label: updated.jobNo },
      before: diff?.before, after: diff?.after, message: input.sections ? `Draft edited (${input.sections.length} sections saved)` : 'Draft details edited',
      metadata: input.sections ? { sectionsReplaced: input.sections.length } : undefined,
    });
  }
  return updated;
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
  if (held && held.inspectorId === inspectorId && held.status === 'SUBMITTED') {
    const inspection = await prisma.inspection.findUniqueOrThrow({ where: { id } });
    const reviewJob = await prisma.reviewJob.findFirst({ where: { inspectionId: id }, orderBy: { queuedAt: 'desc' } });
    return { inspection, reviewJob: reviewJob ?? (await prisma.reviewJob.create({ data: { inspectionId: id, version: inspection.version } })) };
  }
  await requireOwnDraft(id, inspectorId);

  // Deliberately NOT given to a reviewer: it waits unassigned until a reviewer (or an admin) takes it. One that its reviewer returned for
  // changes still has that reviewer, so it goes straight back to them; the "returned" marks are cleared (the trail keeps them).
  const before = await prisma.inspection.findUniqueOrThrow({ where: { id }, select: { returnedAt: true } });
  const inspection = await prisma.inspection.update({
    where: { id },
    data: { status: 'SUBMITTED', submittedAt: new Date(), ...(before.returnedAt ? { returnedAt: null, returnedById: null, returnReason: null, returnRevisions: Prisma.DbNull } : {}) },
  });
  if (before.returnedAt) await noteResubmitted(id).catch(() => undefined);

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
    where: { inspectorId, baselineInspectionId: { not: null }, sections: { none: {} } },
    include: { baselineInspection: { select: { id: true, jobNo: true, address: true, client: true, propertyType: true } } },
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
    baseline: r.baselineInspection,
  }));
}

/**
 * Inspections the inspector's reviewer sent back to be corrected (drafts again, with a reason), newest first. The phone lists these under
 * "Returned to you" and can open one for editing (getReturnedForEdit).
 */
async function listReturned(inspectorId: string) {
  const rows = await prisma.inspection.findMany({
    where: { inspectorId, status: 'DRAFT', returnedAt: { not: null } },
    orderBy: { returnedAt: 'desc' },
    select: { id: true, inspectionType: true, propertyType: true, jobNo: true, address: true, suburb: true, client: true, returnedAt: true, returnedById: true, returnReason: true, returnRevisions: true, returnCount: true, updatedAt: true },
  });
  const names = await returnerNames(rows.map((r) => r.returnedById));
  return rows.map((r) => ({
    id: r.id, inspectionType: r.inspectionType, propertyType: r.propertyType, jobNo: r.jobNo, address: r.address, suburb: r.suburb, client: r.client,
    returnedAt: r.returnedAt!.toISOString(), returnedBy: r.returnedById ? names.get(r.returnedById) ?? null : null, reason: r.returnReason ?? '', returnCount: r.returnCount,
    updatedAt: r.updatedAt.toISOString(), revisions: storedRevisions(r.returnRevisions),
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
  const row = await prisma.inspection.findUnique({
    where: { id },
    include: { sections: { orderBy: { order: 'asc' }, include: { damages: { orderBy: { order: 'asc' } } } } },
  });
  if (!row) throw ApiError.notFound('Inspection not found');
  if (row.inspectorId !== inspectorId) throw ApiError.forbidden('You can only change your own inspections');
  if (row.status !== 'DRAFT' || !row.returnedAt) throw new ApiError(409, 'This inspection is not waiting for your changes.', 'NOT_RETURNED');
  const ids = referencedPhotoIds(row.sections);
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
    payload: row.payload ?? null,
    returnedAt: row.returnedAt.toISOString(),
    returnedBy: row.returnedById ? names.get(row.returnedById) ?? null : null,
    reason: row.returnReason ?? '',
    revisions: storedRevisions(row.returnRevisions),
    nextPhotoNumber: maxNumber + 1,
    photoCount: ids.length,
    sections: row.sections.map((s) => ({
      key: s.key, name: s.name, icon: s.icon, order: s.order,
      status: s.status === 'COMPLETE' ? 'complete' : s.status === 'PARTIAL' ? 'partial' : 'pending',
      reportText: s.reportText, fields: s.fields ?? {}, answers: s.answers ?? null, photos: s.photos ?? [],
      damages: s.damages.map((d) => ({ type: d.type, location: d.location, direction: d.direction, widthMm: d.widthMm, lengthMm: d.lengthMm, notes: d.notes, photos: d.photos ?? [] })),
    })),
  }, RETURNED_LINK_MINUTES);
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

  return signMediaLinks(assigned.baselineInspection.sections.map((s) => ({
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
  const section = await prisma.section.findUnique({ where: { id: sectionId }, select: { name: true, photos: true } });
  if (!section) throw ApiError.notFound('Section not found');
  return { name: section.name, photos: (section.photos as unknown as string[] | null) ?? [] };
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
 * Photos a reviewer left out of the report are still included -- they are still the inspection's original photos.
 */
async function getInspectionPhotos(inspectionId: string): Promise<{ jobNo: string | null; sections: { name: string; photoIds: string[] }[] }> {
  const inspection = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    select: {
      jobNo: true,
      sections: { orderBy: { order: 'asc' }, select: { name: true, photos: true, answers: true, damages: { orderBy: { order: 'asc' }, select: { photos: true } } } },
    },
  });
  if (!inspection) throw ApiError.notFound('Inspection not found');
  const seen = new Set<string>();
  const sections = inspection.sections
    .map((s) => {
      const ids: string[] = [];
      mediaIdsIn(s.photos, ids);
      mediaIdsIn(s.answers, ids);
      for (const d of s.damages) mediaIdsIn(d.photos, ids);
      const photoIds = ids.filter((id) => (seen.has(id) ? false : (seen.add(id), true)));
      return { name: s.name, photoIds };
    })
    .filter((s) => s.photoIds.length > 0);
  return { jobNo: inspection.jobNo, sections };
}

export const inspectionsService = {
  listReturned,
  getReturnedForEdit,
  syncSection,
  submit,
  update,
  finalize,
  getById,
  reportJobNo,
  uploadPhoto,
  listAssigned,
  getBaselineSections,
  getSectionPhotos,
  getInspectionPhotos,
};
