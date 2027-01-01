import type { JobNumberRequest, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit } from '../../lib/auditTrail';
import { sendMail } from '../../lib/mailer';
import { env } from '../../config/env';
import type { Actor } from '../web/assignment.rules';
import { OFFICE_PROPERTIES, OFFICE_TYPE_IDS, OFFICE_TYPES, type OfficePropertyId } from '../web/officeInspection.rules';
import { assertNotSentWith } from '../postDilapidation/postDilapidation.service';
import { assertNotSent, changedOfficeJob, changeOfficeInspection, createOfficeInspection, newOfficeJob, type OfficeInspectionChange, type OfficeInspectionInput } from '../web/officeInspection.service';
import { mayDecide, numberKey, type NumberPlace } from './jobNumbers.rules';
import { numberUse, type NumberJob } from './numberUse';
import type { AskInput, CheckInput } from './jobNumbers.schemas';

/**
 * A job number that has already been used: the office is told where while it is typed, and may use it again only once an admin other than the
 * person who asks has approved it (point 21 of the supervisor's list). What is asked for waits here:
 *  - a new job, or a change of one its inspector has not opened yet, is kept as it was filled in. Approving it makes the job or the change at
 *    once, in the name of the person who asked;
 *  - for a post-dilapidation only the number is approved. It is then sent from its own page (postDilapidation.service.ts createJob).
 */

const json = (v: unknown) => v as Prisma.InputJsonValue;
const PERSON = { id: true, name: true, email: true } as const;
type Person = { id: string; name: string | null; email: string };
const nameOf = (p: Person | null | undefined) => p?.name ?? p?.email ?? 'Somebody who is no longer here';

/** Where the number is used, and how using it for this job stands. */
export async function checkNumber(input: CheckInput, actor: Actor) {
  const job: NumberJob = { stageId: input.stageId, address: input.address, inspectionId: input.inspectionId, reportId: input.reportId };
  const use = await numberUse(prisma, input.jobNo, job);
  const own = input.reportId ? { kind: 'post', baselineReportId: input.reportId, inspectionId: null, numberKey: numberKey(input.jobNo) } : input.inspectionId ? { kind: 'change', inspectionId: input.inspectionId } : null;
  const last = own && (await prisma.jobNumberRequest.findFirst({ where: { ...own, status: { not: 'withdrawn' } }, orderBy: { askedAt: 'desc' } }));
  // (A change that was answered is over: the job has the number, or somebody starts again.)
  return { ...use, request: last && (input.reportId || last.status === 'pending') ? (await forScreen([last], actor))[0] : null };
}

/** Who a request is from and for, in words, and as the website shows it. */
async function forScreen(rows: JobNumberRequest[], viewer: Actor) {
  const jobs = rows.map((r) => r.job as Partial<OfficeInspectionInput> | null);
  const people = new Map((await prisma.user.findMany({
    where: { id: { in: [...new Set([...rows.flatMap((r) => [r.askedById, r.decidedById]), ...jobs.map((j) => j?.inspectorId)].filter((x): x is string => !!x))] } }, select: PERSON,
  })).map((p) => [p.id, p]));
  const reports = new Map((await prisma.baselineReport.findMany({
    where: { id: { in: rows.flatMap((r) => r.baselineReportId ?? []) } }, select: { id: true, propertyType: true, client: true, address: true, pdfName: true },
  })).map((r) => [r.id, r]));
  return rows.map((r, i) => {
    const [job, report] = [jobs[i], r.baselineReportId ? reports.get(r.baselineReportId) : undefined];
    return {
      id: r.id, kind: r.kind as 'new' | 'change' | 'post', status: r.status as 'pending' | 'approved' | 'declined', jobNo: r.jobNo, reason: r.reason, note: r.note,
      askedAt: r.askedAt, askedBy: nameOf(people.get(r.askedById)), decidedAt: r.decidedAt, decidedBy: r.decidedById ? nameOf(people.get(r.decidedById)) : null,
      type: job?.typeId ? OFFICE_TYPES[job.typeId].title : 'Dilapidation', propertyType: job?.propertyId ? OFFICE_PROPERTIES[job.propertyId] : report?.propertyType ?? '',
      stageId: job?.stageId ?? null, client: (report ? report.client : job?.client) ?? '', address: (report ? report.address ?? report.pdfName : job?.address) ?? '',
      inspector: job?.inspectorId ? nameOf(people.get(job.inspectorId)) : null, reportId: r.baselineReportId, inspectionId: r.inspectionId,
      mine: viewer.id === r.askedById, mayDecide: mayDecide(viewer, r),
    };
  });
}

/**
 * For the panel on Inspections and the dashboard: what waits for an answer (an admin sees all of it, others what they asked for), and the
 * answers the person has not put away yet. An approved post-dilapidation stays until it is sent.
 */
export async function listRequests(actor: Actor) {
  const rows = await prisma.jobNumberRequest.findMany({
    where: { OR: [
      { status: 'pending', ...(actor.role === 'ADMIN' ? {} : { askedById: actor.id }) },
      { status: { in: ['approved', 'declined'] }, askedById: actor.id, seenAt: null, NOT: { kind: 'post', status: 'approved', inspectionId: { not: null } } },
    ] },
    orderBy: { askedAt: 'desc' }, take: 100,
  });
  const shown = await forScreen(rows, actor);
  // Where the number is used matters while there is something to decide.
  const places = await Promise.all(rows.map((r) => (r.status === 'pending' ? numberUse(prisma, r.jobNo, jobOf(r)).then((u) => u.places) : Promise.resolve<NumberPlace[]>([]))));
  return shown.map((r, i) => ({ ...r, places: places[i]! }));
}
function jobOf(r: JobNumberRequest): NumberJob {
  const job = r.job as Partial<OfficeInspectionInput> | null;
  return { stageId: job?.stageId, address: job?.address, inspectionId: r.kind === 'change' ? r.inspectionId : null, reportId: r.baselineReportId };
}

/** What is asked for, checked like the job itself would be, so that an admin is not asked to approve something that cannot be made. */
async function asked(input: AskInput): Promise<Pick<JobNumberRequest, 'kind' | 'jobNo' | 'inspectionId' | 'baselineReportId'> & { job: unknown; for: NumberJob }> {
  if (input.kind === 'post') {
    const report = await prisma.baselineReport.findUnique({ where: { id: input.reportId }, select: { id: true } });
    if (!report) throw ApiError.notFound('Prior report not found');
    await assertNotSentWith(prisma, report.id, input.jobNo);
    return { kind: 'post', jobNo: input.jobNo, inspectionId: null, baselineReportId: report.id, job: null, for: { reportId: report.id } };
  }
  if (input.kind === 'new') {
    const job = await newOfficeJob(input.job);
    await assertNotSent(prisma, job);
    const { details, stageId, inspector } = job;
    return {
      kind: 'new', jobNo: details.jobNo, inspectionId: null, baselineReportId: null,
      job: { typeId: input.job.typeId, propertyId: input.job.propertyId, stageId, ...details, inspectorId: inspector.id }, for: { stageId, address: details.address },
    };
  }
  const { kind, stageId, details, inspector } = await changedOfficeJob(input.inspectionId, input.job);
  const typeId = OFFICE_TYPE_IDS.find((t) => OFFICE_TYPES[t].title === kind.inspectionType);
  const propertyId = (Object.keys(OFFICE_PROPERTIES) as OfficePropertyId[]).find((p) => OFFICE_PROPERTIES[p] === kind.propertyType);
  return {
    kind: 'change', jobNo: details.jobNo, inspectionId: input.inspectionId, baselineReportId: null,
    job: { typeId, propertyId, stageId, ...details, inspectorId: inspector.id }, for: { stageId, address: details.address, inspectionId: input.inspectionId },
  };
}

/** Asks the admins to approve a number that has been used. Asking again for the same job takes the place of the request that waits. */
export async function askForApproval(input: AskInput, actor: Actor) {
  const { for: job, ...request } = await asked(input);
  const { places, needsApproval } = await numberUse(prisma, request.jobNo, job);
  if (!needsApproval) throw new ApiError(409, `${request.jobNo} needs no approval. Send it without asking.`, 'NUMBER_FREE');
  const key = numberKey(request.jobNo);
  const before = request.kind === 'change' ? { kind: 'change', inspectionId: request.inspectionId } : request.kind === 'post' ? { kind: 'post', baselineReportId: request.baselineReportId, numberKey: key }
    : { id: { in: (await prisma.jobNumberRequest.findMany({ where: { kind: 'new', status: 'pending', askedById: actor.id, numberKey: key } })).filter((r) => sameJob(r.job, request.job)).map((r) => r.id) } };
  const row = await prisma.$transaction(async (tx) => {
    await tx.jobNumberRequest.updateMany({ where: { ...before, status: 'pending' }, data: { status: 'withdrawn' } });
    return tx.jobNumberRequest.create({ data: { ...request, job: request.job ? json(request.job) : undefined, numberKey: key, reason: input.reason, askedById: actor.id } });
  });
  const [shown] = await forScreen([row], actor);
  await audit({
    category: 'web', action: 'job_number.requested', jobNo: row.jobNo, inspectionId: row.inspectionId, target: { type: 'job_number_request', id: row.id, label: row.jobNo }, reason: row.reason || null,
    after: { jobNo: row.jobNo, ...(row.job ? { job: row.job } : { reportId: row.baselineReportId }) }, message: `Asked an admin to approve using ${row.jobNo} again. ${usedIn(places)}`,
  });
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true, id: { not: actor.id } }, select: PERSON });
  await Promise.all(admins.map((a) => mail(a, `Approve job number ${row.jobNo}?`, [
    `${shown!.askedBy} wants to use job number ${row.jobNo} again, for ${described(shown!)}.`, '', usedIn(places), ...(row.reason ? ['', `Their reason: ${row.reason}`] : []),
    '', 'Approve or decline it on the website, at the top of Inspections.',
  ])));
  return { ...shown!, places };
}
const sameJob = (a: unknown, b: unknown): boolean => {
  const of = (j: unknown) => { const { typeId, propertyId, stageId, address } = (j ?? {}) as Partial<OfficeInspectionInput>; return [typeId, propertyId, stageId ?? null, address?.toLowerCase()].join('|'); };
  return of(a) === of(b);
};

/**
 * Approves or declines. Approving makes the job (or the change) in the same moment: whatever stops it, such as an inspector whose account was
 * switched off, leaves the request waiting and is told to the admin.
 */
export async function decide(id: string, input: { approve: boolean; note: string }, actor: Actor) {
  const r = await prisma.jobNumberRequest.findUnique({ where: { id } });
  if (!r || r.status === 'withdrawn') throw new ApiError(404, 'This request is no longer there: it was withdrawn.', 'NOT_FOUND');
  if (r.status !== 'pending') throw ANSWERED();
  if (!mayDecide(actor, r)) throw new ApiError(403, r.askedById === actor.id ? 'You asked for this yourself: another admin has to approve it.' : 'Only an admin can approve a job number.', 'NOT_YOURS_TO_DECIDE');

  const answer = (tx: Prisma.TransactionClient, inspectionId: string | null) => tx.jobNumberRequest.updateMany({
    where: { id, status: 'pending' },
    data: { status: input.approve ? 'approved' : 'declined', decidedById: actor.id, decidedAt: new Date(), note: input.note, inspectionId },
  }).then(({ count }) => { if (!count) throw ANSWERED(); });
  // Made in the name of the person who asked: the inspector hears from them, and the list says they made it.
  const asker = await prisma.user.findUnique({ where: { id: r.askedById }, select: { ...PERSON, role: true } });
  let inspectionId = r.inspectionId;
  if (!input.approve || r.kind === 'post') {
    await answer(prisma, r.inspectionId);
  } else if (!asker) {
    throw new ApiError(409, 'The person who asked for this is no longer here. Decline it, and send the job yourself.', 'ASKER_GONE');
  } else if (r.kind === 'new') {
    inspectionId = await createOfficeInspection(r.job as unknown as OfficeInspectionInput, asker, answer);
  } else {
    await changeOfficeInspection(r.inspectionId!, r.job as unknown as OfficeInspectionChange, asker, answer);
  }

  const now = await prisma.jobNumberRequest.findUniqueOrThrow({ where: { id } });
  const [shown] = await forScreen([now], actor);
  const what = input.approve ? 'approved' : 'declined';
  await audit({
    category: 'web', action: `job_number.${what}`, jobNo: r.jobNo, inspectionId, target: { type: 'job_number_request', id, label: r.jobNo }, reason: input.note || null,
    message: `Using ${r.jobNo} again was ${what}. ${shown!.askedBy} had asked for it`,
  });
  if (asker) {
    await mail(asker, `Job number ${r.jobNo} was ${what}`, [
      `${shown!.decidedBy} has ${what} using job number ${r.jobNo} again, for ${described(shown!)}.`, ...(input.note ? ['', `Their note: ${input.note}`] : []),
      '', input.approve ? { new: `The job was sent to ${shown!.inspector}.`, change: 'The job was changed.', post: 'You can now send it from its page under Inspections.' }[shown!.kind] : 'Use another number, or talk to them.',
    ]);
  }
  return { request: shown!, inspectionId };
}
const ANSWERED = () => new ApiError(409, 'Another admin answered this a moment ago.', 'ANSWERED');

/** The person who asked takes it back, or puts the answer away. */
export async function dismiss(id: string, actor: Actor): Promise<void> {
  const mine = { id, askedById: actor.id };
  const { count } = await prisma.jobNumberRequest.updateMany({ where: { ...mine, status: 'pending' }, data: { status: 'withdrawn' } });
  if (!count) {
    const seen = await prisma.jobNumberRequest.updateMany({ where: { ...mine, status: { in: ['approved', 'declined'] } }, data: { seenAt: new Date() } });
    if (!seen.count) throw ApiError.notFound('Request not found');
    return;
  }
  const r = await prisma.jobNumberRequest.findUniqueOrThrow({ where: { id } });
  await audit({ category: 'web', action: 'job_number.withdrawn', jobNo: r.jobNo, inspectionId: r.inspectionId, target: { type: 'job_number_request', id, label: r.jobNo }, message: `No longer asks to use ${r.jobNo} again` });
}

// ─────────────────────────────── In words ───────────────────────────────

const described = (r: { type: string; propertyType: string; client: string; address: string; kind: string }) =>
  `${r.kind === 'post' ? 'a post-dilapidation' : r.type}${[r.propertyType, r.client, r.address].filter(Boolean).map((t) => `, ${t}`).join('')}`;
const usedIn = (places: readonly NumberPlace[]) =>
  `It is already used in: ${places.slice(0, 3).map((p) => [p.jobNo, p.type, p.propertyType, p.address].filter(Boolean).join(', ')).join('; ')}${places.length > 3 ? `; and ${places.length - 3} more` : ''}.`;

async function mail(to: Person, subject: string, lines: string[]): Promise<void> {
  const text = [`Hi ${to.name ?? ''}`.trim() + ',', '', ...lines, ...(env.WEB_APP_URL ? ['', env.WEB_APP_URL] : [])].join('\n');
  await sendMail(to.email, `[ACE SPECT] ${subject}`, text).catch(() => undefined);
}
