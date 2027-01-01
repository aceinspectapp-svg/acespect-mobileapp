import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit, diffFields } from '../../lib/auditTrail';
import { sendMail } from '../../lib/mailer';
import { env } from '../../config/env';
import { sendPush } from '../qc/qc.notify';
import { assertNumberFree, lockNumber } from '../jobNumbers/numberUse';
import { templatesService } from '../templates/templates.service';
import type { Actor } from './assignment.rules';
import {
  defaultJobPrefix, isDay, isUnopened, jobInfoAnswers, kindProblem, officeJobNumber, OFFICE_PROPERTIES, OFFICE_STAGES, OFFICE_TYPE_IDS, OFFICE_TYPES,
  type OfficeDetails, type OfficePropertyId, type OfficeStageId, type OfficeTypeId,
} from './officeInspection.rules';

/**
 * "New inspection" on the admin's Inspections page: the office makes an inspection and sends it to its inspector with the job details
 * already filled in. (A dilapidation with a prior inspection is made in modules/postDilapidation instead.)
 *
 * It is an ordinary draft held by that inspector, with Job Information in it and nothing else: an empty section for every other part would
 * have to be approved later, and would let the phone submit an inspection nobody has done. The inspector finds it with their unfinished
 * inspections on the phone, or in My Inspections on the website, and carries on with it like any other.
 *
 * Until its inspector has opened it (inspections/officeOpened.ts), the office can change the details and what kind of inspection it is, give it
 * to another inspector or cancel it. After that it is refused, so nothing the inspector has done can be lost or changed under them.
 *
 * A job number that has been used is refused too, until an admin approves using it again: modules/jobNumbers, which then makes or changes the
 * job in the name of the person who asked (`approve`, run with it in one transaction).
 */

export interface OfficeInspectionInput extends OfficeDetails { typeId: OfficeTypeId; propertyId: OfficePropertyId; stageId?: OfficeStageId | null; inspectorId: string }
export type OfficeInspectionChange = OfficeDetails & { inspectorId: string; typeId?: OfficeTypeId; propertyId?: OfficePropertyId; stageId?: OfficeStageId | null };
type Tx = Prisma.TransactionClient;
/** Records the approval the job is made or changed with. Throws when it was answered a moment ago, and then nothing is made. */
export type Approve = (tx: Tx, inspectionId: string) => Promise<void>;

interface Person { id: string; name: string | null; email: string }
const nameOf = (p: Person) => p.name ?? p.email;

async function inspectorFor(id: string): Promise<Person> {
  const u = await prisma.user.findUnique({ where: { id }, select: { id: true, name: true, email: true, role: true, isActive: true, houspectAccess: true } });
  if (!u || u.role !== 'INSPECTOR' || !u.isActive || !u.houspectAccess) throw new ApiError(400, 'Choose an active inspector.', 'BAD_INSPECTOR');
  return { id: u.id, name: u.name, email: u.email };
}

/** The job number written as this type's published Job Information form writes it. */
async function writtenJobNo(typed: string, typeId: OfficeTypeId, propertyId: OfficePropertyId): Promise<string> {
  const form = await templatesService.getLatestPublished({ inspectionType: typeId, propertyType: propertyId, sectionKey: 'job-info' }).catch(() => null);
  const field = ((form?.fields ?? []) as unknown as { key?: string; prefix?: string }[]).find((f) => f.key === 'jobNumber');
  const jobNo = officeJobNumber(typed, field ? field.prefix ?? '' : defaultJobPrefix(typeId));
  if (!jobNo) throw new ApiError(400, 'Enter the job number.', 'JOB_NUMBER_REQUIRED');
  return jobNo;
}

/** The typed details as they are stored: tidied, with everything the job needs in them. */
async function detailsOf(input: OfficeDetails, typeId: OfficeTypeId, propertyId: OfficePropertyId): Promise<OfficeDetails> {
  const client = input.client.trim();
  const address = input.address.replace(/\s+/g, ' ').trim();
  if (!client || !address) throw new ApiError(400, 'Enter the client and the property address.', 'DETAILS_REQUIRED');
  if (input.date && !isDay(input.date)) throw new ApiError(400, 'That inspection date is not right. Check the day, month and year.', 'BAD_DATE');
  return { jobNo: await writtenJobNo(input.jobNo, typeId, propertyId), client, address, date: input.date || null };
}

/** "Construction Stage, Residential House, Slab Down" */
const kindName = (type: string, property: string, stageId: string | null | undefined): string =>
  [type, property, stageId ? OFFICE_STAGES[stageId as OfficeStageId] ?? stageId : null].filter(Boolean).join(', ');

/** The kind of inspection that was chosen, as an inspection is stored with it. */
function kindOf(typeId: OfficeTypeId, propertyId: OfficePropertyId, stageId: string | null) {
  const problem = kindProblem(typeId, propertyId, stageId as OfficeStageId | null);
  if (problem) throw new ApiError(400, problem, 'BAD_KIND');
  return { inspectionType: OFFICE_TYPES[typeId].title, propertyType: OFFICE_PROPERTIES[propertyId] as string };
}

/** A new job as it was filled in, checked and tidied. */
export async function newOfficeJob(input: OfficeInspectionInput) {
  const stageId = input.stageId ?? null;
  const kind = kindOf(input.typeId, input.propertyId, stageId);
  const inspector = await inspectorFor(input.inspectorId);
  return { kind, stageId, inspector, details: await detailsOf(input, input.typeId, input.propertyId) };
}

/** Refuses the very same job a second time (pressed again after a lost answer), while its inspector has not opened the first. */
export async function assertNotSent(tx: Tx, { kind, stageId, inspector, details }: Awaited<ReturnType<typeof newOfficeJob>>): Promise<void> {
  const same = await tx.inspection.findFirst({
    where: {
      ...kind, inspectorId: inspector.id, jobNo: { equals: details.jobNo, mode: 'insensitive' }, address: { equals: details.address, mode: 'insensitive' },
      status: 'DRAFT', preparedById: { not: null }, openedAt: null,
      ...(stageId ? { sections: { some: { key: 'job-info', answers: { path: ['constructionStage'], equals: stageId } } } } : {}),
    },
    select: { id: true },
  });
  if (same) throw new ApiError(409, `This job was already sent to ${nameOf(inspector)}: ${details.jobNo}, ${details.address}.`, 'ALREADY_SENT', { inspectionId: same.id });
}

/** Makes the job and tells its inspector. Returns the new inspection's id. */
export async function createOfficeInspection(input: OfficeInspectionInput, actor: Actor, approve?: Approve): Promise<string> {
  const job = await newOfficeJob(input);
  const { kind, stageId, inspector, details } = job;

  const id = await prisma.$transaction(async (tx) => {
    await lockNumber(tx, details.jobNo);
    await assertNotSent(tx, job);
    if (!approve) await assertNumberFree(tx, details.jobNo, { stageId, address: details.address });
    const answers = jobInfoAnswers(details, inspector, stageId) as Prisma.InputJsonValue;
    const made = await tx.inspection.create({
      data: {
        ...kind, jobNo: details.jobNo, client: details.client, address: details.address, ...(details.date ? { date: new Date(details.date) } : {}),
        status: 'DRAFT', inspectorId: inspector.id, preparedById: actor.id,
        saveNumber: 1, lastSavedAt: new Date(), lastSavedById: actor.id,
        // As the phone saves this section: its answers are its fields too.
        sections: { create: [{ key: 'job-info', name: 'Job Information', icon: '📋', order: 1, status: 'PARTIAL', reportText: '', fields: answers, answers, photos: [] }] },
      },
      select: { id: true },
    });
    await approve?.(tx, made.id);
    return made.id;
  });

  await audit({
    category: 'web', action: 'inspection.office_create', inspectionId: id, jobNo: details.jobNo, target: { type: 'Inspection', id, label: details.jobNo },
    after: { ...kind, ...(stageId ? { stage: stageId } : {}), ...details, inspectorId: inspector.id },
    message: `New inspection made by the office and sent to ${nameOf(inspector)}: ${kindName(kind.inspectionType, kind.propertyType, stageId)}${approve ? '. Its job number had been used: using it again was approved' : ''}`,
  });
  await tell(actor, inspector, newJob(details, kindName(kind.inspectionType, kind.propertyType, stageId)), id);
  return id;
}

/** An office-made job as it stands, or why it cannot be changed or cancelled any more. */
async function unopenedJob(id: string) {
  const job = await prisma.inspection.findUnique({
    where: { id },
    select: {
      id: true, jobNo: true, client: true, address: true, date: true, createdAt: true, inspectionType: true, propertyType: true, status: true, saveNumber: true,
      preparedById: true, openedAt: true, inspector: { select: { id: true, name: true, email: true } },
      sections: { where: { key: 'job-info' }, select: { answers: true } },
    },
  });
  if (!job) throw ApiError.notFound('Inspection not found');
  if (!job.preparedById) throw new ApiError(409, 'This inspection was not made by the office, so it cannot be changed or cancelled here.', 'NOT_OFFICE_JOB');
  if (!isUnopened(job)) throw openedError(job.inspector);
  const answers = (job.sections[0]?.answers ?? {}) as Record<string, unknown>;
  const text = (key: string) => (typeof answers[key] === 'string' ? (answers[key] as string) : null);
  const details: OfficeDetails = { jobNo: job.jobNo ?? '', client: job.client ?? '', address: job.address ?? '', date: text('inspectionDate') };
  return { ...job, details, stageId: text('constructionStage') };
}
type UnopenedJob = Awaited<ReturnType<typeof unopenedJob>>;

const openedError = (inspector: Person) =>
  new ApiError(409, `${nameOf(inspector)} has already opened this job, so it can no longer be changed or cancelled here.`, 'OPENED');

/** Only as it was read: not if its inspector opened it, or another admin changed it, a moment ago. */
const asRead = (job: UnopenedJob) => ({ id: job.id, status: 'DRAFT' as const, preparedById: { not: null }, openedAt: null, saveNumber: job.saveNumber });

/** Why a change that found nothing to change did nothing. */
async function overtaken(id: string): Promise<ApiError> {
  try {
    await unopenedJob(id);
  } catch (e) {
    if (e instanceof ApiError) return e;
    throw e;
  }
  return new ApiError(409, 'This job changed a moment ago. Refresh and try again.', 'CHANGED');
}

/** What a change makes of a job its inspector has not opened yet: checked and tidied. `diff`: null when nothing is different. */
export async function changedOfficeJob(id: string, input: OfficeInspectionChange) {
  const job = await unopenedJob(id);
  const typeId = input.typeId ?? OFFICE_TYPE_IDS.find((t) => OFFICE_TYPES[t].title === job.inspectionType)!;
  const propertyId = input.propertyId ?? (Object.keys(OFFICE_PROPERTIES) as OfficePropertyId[]).find((p) => OFFICE_PROPERTIES[p] === job.propertyType)!;
  const stageId = input.typeId ? input.stageId ?? null : (job.stageId as OfficeStageId | null);
  const kind = kindOf(typeId, propertyId, stageId);
  const details = await detailsOf(input, typeId, propertyId);
  const moved = input.inspectorId !== job.inspector.id;
  const inspector = moved ? await inspectorFor(input.inspectorId) : job.inspector;
  const diff = diffFields(
    { ...job.details, inspectorId: job.inspector.id, inspectionType: job.inspectionType, propertyType: job.propertyType, stage: job.stageId },
    { ...details, inspectorId: inspector.id, ...kind, stage: stageId },
  );
  return { job, kind, stageId, details, moved, inspector, diff };
}

/**
 * New details, another inspector, another kind of inspection, or all of them. It holds only Job Information yet, so a wrong type is simply put
 * right: the inspector gets the sections of the new one. `reportFreed`: the previous stage's report that was tied to it was for another stage.
 */
export async function changeOfficeInspection(id: string, input: OfficeInspectionChange, actor: Actor, approve?: Approve): Promise<{ reportFreed: boolean }> {
  const { job, kind, stageId, details, moved, inspector, diff } = await changedOfficeJob(id, input);
  if (!diff) {
    await approve?.(prisma, id);
    return { reportFreed: false };
  }

  const answers = jobInfoAnswers(details, inspector, stageId) as Prisma.InputJsonValue;
  let reportFreed = false;
  const done = await prisma.$transaction(async (tx) => {
    if (!approve) {
      await lockNumber(tx, details.jobNo);
      await assertNumberFree(tx, details.jobNo, { stageId, address: details.address, inspectionId: id });
    }
    const { count } = await tx.inspection.updateMany({
      where: asRead(job),
      data: {
        ...kind, jobNo: details.jobNo, client: details.client, address: details.address, date: details.date ? new Date(details.date) : job.createdAt, inspectorId: inspector.id,
        saveNumber: { increment: 1 }, lastSavedAt: new Date(), lastSavedById: actor.id,
      },
    });
    if (!count) return false;
    await tx.section.updateMany({ where: { inspectionId: id, key: 'job-info' }, data: { answers, fields: answers } });
    if (stageId !== job.stageId) reportFreed = (await tx.previousStageReport.updateMany({ where: { linkedInspectionId: id }, data: FREED })).count > 0;
    else if (moved) await tx.previousStageReport.updateMany({ where: { linkedInspectionId: id }, data: { linkedInspectorId: inspector.id } });
    if (approve) await approve(tx, id);
    // What somebody asked an admin to make of this job was asked of the job as it was.
    else await tx.jobNumberRequest.updateMany({ where: { inspectionId: id, kind: 'change', status: 'pending' }, data: { status: 'withdrawn' } });
    return true;
  });
  if (!done) throw await overtaken(id);

  await audit({
    category: 'web', action: 'inspection.office_change', inspectionId: id, jobNo: details.jobNo, target: { type: 'Inspection', id, label: details.jobNo },
    before: diff.before, after: diff.after,
    message: moved ? `Job given to ${nameOf(inspector)} by the office, before ${nameOf(job.inspector)} opened it` : `Job details changed by the office, before ${nameOf(inspector)} opened it`,
  });
  const name = kindName(kind.inspectionType, kind.propertyType, stageId);
  if (moved) {
    await tell(actor, job.inspector, takenBack(job.details, 'given'), id);
    await tell(actor, inspector, newJob(details, name), id);
  } else {
    await tell(actor, inspector, changedJob(job.details, details, name), id);
  }
  return { reportFreed };
}

/** A previous stage's report that belongs to no job any more: it can be offered to another. */
const FREED = { linkedInspectionId: null, linkedInspectorId: null, linkedAt: null };

/** Takes the job back before its inspector has opened it. The previous stage's report, if one was tied to it, can be offered to another. */
export async function cancelOfficeInspection(id: string, actor: Actor): Promise<void> {
  const job = await unopenedJob(id);
  const done = await prisma.$transaction(async (tx) => {
    const { count } = await tx.inspection.deleteMany({ where: asRead(job) });
    if (count) await tx.previousStageReport.updateMany({ where: { linkedInspectionId: id }, data: FREED });
    return count > 0;
  });
  if (!done) throw await overtaken(id);
  await audit({
    category: 'web', action: 'inspection.office_cancel', inspectionId: id, jobNo: job.jobNo, target: { type: 'Inspection', id, label: job.jobNo },
    before: { inspectionType: job.inspectionType, propertyType: job.propertyType, ...(job.stageId ? { stage: job.stageId } : {}), ...job.details, inspectorId: job.inspector.id },
    message: `Job cancelled by the office before ${nameOf(job.inspector)} opened it`,
  });
  await tell(actor, job.inspector, takenBack(job.details, 'cancelled'), id);
}

// ─────────────────────────────── Telling the inspector ───────────────────────────────

interface Message { subject: string; lines: (by: string) => string[]; push: { title: string; text: string }; type: string }

const dayText = (day: string | null) => (day ? new Date(day).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : 'Not set: it is the day you start');
const jobLines = (d: OfficeDetails, kind: string) => [`Job number: ${d.jobNo}`, `Inspection: ${kind}`, `Client: ${d.client}`, `Address: ${d.address}`, `Inspection date: ${dayText(d.date)}`];
const labelOf = (d: OfficeDetails) => `${d.jobNo} – ${d.address}`;
const WHERE = [
  'On the phone it is under "Unfinished inspections". You need internet the first time you open it.',
  'You can also do it on the website, under "My Inspections".',
];

const newJob = (d: OfficeDetails, kind: string): Message => ({
  subject: `New inspection for you: ${d.jobNo}`,
  lines: (by) => [`${by} has sent you a new inspection. The job details are already filled in.`, '', ...jobLines(d, kind), '', ...WHERE],
  push: { title: `New inspection: ${d.jobNo}`, text: `${d.address}. It is in your unfinished inspections.` },
  type: 'inspection.office_new',
});

const changedJob = (before: OfficeDetails, now: OfficeDetails, kind: string): Message => ({
  subject: `The office changed the details of ${now.jobNo}`,
  lines: (by) => [`${by} has changed the details of an inspection you have not started yet${before.jobNo === now.jobNo ? '' : ` (it was ${before.jobNo})`}. It is now:`, '', ...jobLines(now, kind), '', ...WHERE],
  push: { title: `${now.jobNo}: the details changed`, text: `${now.address}. The office changed them before you started.` },
  type: 'inspection.office_changed',
});

const takenBack = (d: OfficeDetails, how: 'given' | 'cancelled'): Message => ({
  subject: how === 'given' ? `${d.jobNo} was given to another inspector` : `${d.jobNo} was cancelled`,
  lines: (by) => [`${by} has ${how === 'given' ? 'given' : 'cancelled'} ${labelOf(d)}${how === 'given' ? ' to another inspector' : ''}, so you do not need to do it. It is no longer in your list.`],
  push: { title: `${d.jobNo} ${how === 'given' ? 'was given to another inspector' : 'was cancelled'}`, text: 'You do not need to do it.' },
  type: how === 'given' ? 'inspection.office_given_away' : 'inspection.office_cancelled',
});

/** By email, and as a notification on the phone where the app has one set up. Never fails what was done. */
async function tell(actor: Actor, to: Person, m: Message, inspectionId: string): Promise<void> {
  const by = await prisma.user.findUnique({ where: { id: actor.id }, select: { id: true, name: true, email: true } }).catch(() => null);
  const text = [`Hi ${to.name ?? ''}`.trim() + ',', '', ...m.lines(by ? nameOf(by) : 'The office'), ...(env.WEB_APP_URL ? ['', env.WEB_APP_URL] : [])].join('\n');
  await sendMail(to.email, `[ACE SPECT] ${m.subject}`, text).catch(() => undefined);
  await sendPush(to.id, m.push.title, m.push.text, { type: m.type, inspectionId }).catch(() => undefined);
}
