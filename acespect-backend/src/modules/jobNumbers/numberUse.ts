import { Prisma } from '@prisma/client';
import { ApiError } from '../../utils/ApiError';
import { INS_STATUS_TO_WEB } from '../web/web.serializers';
import { shownStatus } from '../web/shownStatus';
import { needsApproval, numberKey, type NumberFor, type NumberPlace } from './jobNumbers.rules';

/**
 * Where a job number is used already. "New inspection" shows it while the number is typed (jobNumbers.service.ts); the services that make a
 * job ask `assertNumberFree` last, so that nothing is sent with a used number that no admin has approved.
 */

type Db = Prisma.TransactionClient;
/** What the number is for. What it has itself is not another use of it. */
export interface NumberJob extends NumberFor {
  inspectionId?: string | null;
  /** The prior report of a post-dilapidation. */
  reportId?: string | null;
}

/** numberKey of a column, worked out by the database. */
const keyOf = (column: 'jobNo' | 'originalJobNo') => Prisma.sql`regexp_replace(regexp_replace(lower(${Prisma.raw(`"${column}"`)}), '[^a-z0-9]', '', 'g'), '^(vic|v)', '')`;

/** One job at a time for each number, until the transaction ends: two sent at the same moment do not both find it free. */
export const lockNumber = (tx: Db, jobNo: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`job-number:${numberKey(jobNo)}`}))`;

/** Every place, newest first: also an inspector's own draft. What was cancelled or discarded is gone. */
export async function placesOf(db: Db, jobNo: string, job: NumberJob = {}): Promise<NumberPlace[]> {
  const key = numberKey(jobNo);
  if (!key) return [];
  const found = await db.$queryRaw<{ id: string }[]>`SELECT "id" FROM "inspections" WHERE ${keyOf('jobNo')} = ${key}`;
  const inspections = await db.inspection.findMany({
    where: { id: { in: found.map((r) => r.id).filter((id) => id !== job.inspectionId) } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, jobNo: true, inspectionType: true, propertyType: true, client: true, address: true, suburb: true, status: true, reviewerId: true, returnedAt: true,
      sections: { select: { key: true, name: true, reviewStatus: true } },
    },
  });
  // (Only Job Information has the stage: the other sections can be very large.)
  const stages = new Map((await db.section.findMany({
    where: { inspectionId: { in: inspections.filter((i) => i.inspectionType === 'Construction Stage').map((i) => i.id) }, key: 'job-info' }, select: { inspectionId: true, answers: true },
  })).map((s) => [s.inspectionId, (s.answers as { constructionStage?: unknown } | null)?.constructionStage]));
  const reports = await db.$queryRaw<{ id: string; isNew: boolean | null }[]>`
    SELECT "id", ${keyOf('jobNo')} = ${key} AS "isNew" FROM "baseline_reports" WHERE ${keyOf('jobNo')} = ${key} OR ${keyOf('originalJobNo')} = ${key}`;
  const rows = await db.baselineReport.findMany({
    where: { id: { in: reports.map((r) => r.id) } },
    orderBy: { createdAt: 'desc' },
    select: { id: true, source: true, status: true, jobNo: true, originalJobNo: true, propertyType: true, client: true, address: true, pdfName: true, _count: { select: { inspections: true } } },
  });
  const isNew = new Set(reports.filter((r) => r.isNew).map((r) => r.id));
  const of = { type: 'Dilapidation', stageId: null, returned: false };
  // A prior inspection done in the app is one of the inspections above; of one that was uploaded, its report is all there is.
  const prior = inspections.length ? undefined : rows.find((r) => r.source === 'pdf' && numberKey(r.originalJobNo) === key);
  return [
    ...inspections.map((i): NumberPlace => {
      const stage = stages.get(i.id);
      return {
        kind: 'inspection', id: i.id, jobNo: i.jobNo ?? '', type: i.inspectionType, propertyType: i.propertyType, stageId: typeof stage === 'string' && stage ? stage : null,
        client: i.client ?? '', address: [i.address, i.suburb].filter(Boolean).join(', '), status: INS_STATUS_TO_WEB[shownStatus(i)], returned: !!i.returnedAt, preparing: null,
      };
    }),
    ...rows.filter((r) => isNew.has(r.id) && r.id !== job.reportId && r._count.inspections === 0).map((r): NumberPlace => (
      { ...of, kind: 'preparing', id: r.id, jobNo: r.jobNo ?? '', propertyType: r.propertyType ?? '', client: r.client ?? '', address: r.address ?? r.pdfName ?? '', status: 'draft', preparing: r.status }
    )),
    ...(prior ? [{ ...of, kind: 'prior' as const, id: prior.id, jobNo: prior.originalJobNo ?? '', propertyType: '', client: prior.client ?? '', address: prior.address ?? prior.pdfName ?? '', status: null, preparing: null }] : []),
  ];
}

/** An admin has approved this number for this very job. */
async function isApproved(db: Db, jobNo: string, job: NumberJob): Promise<boolean> {
  const own = [...(job.inspectionId ? [{ inspectionId: job.inspectionId }] : []), ...(job.reportId ? [{ baselineReportId: job.reportId, inspectionId: null }] : [])];
  return own.length > 0 && (await db.jobNumberRequest.count({ where: { status: 'approved', numberKey: numberKey(jobNo), OR: own } })) > 0;
}

/** A job that is being changed has shared the number with these places all along: nothing new is asked of anybody. */
async function hasItAlready(db: Db, jobNo: string, places: NumberPlace[], inspectionId: string): Promise<boolean> {
  const was = await db.inspection.findUnique({ where: { id: inspectionId }, select: { jobNo: true, address: true, sections: { where: { key: 'job-info' }, select: { answers: true } } } });
  const stage = (was?.sections[0]?.answers as { constructionStage?: unknown } | null | undefined)?.constructionStage;
  return !!was && numberKey(was.jobNo) === numberKey(jobNo) && needsApproval(places, { stageId: typeof stage === 'string' ? stage : null, address: was.address });
}

/** Where the number is used, and whether an admin still has to approve it for this job. */
export async function numberUse(db: Db, jobNo: string, job: NumberJob): Promise<{ places: NumberPlace[]; needsApproval: boolean }> {
  const places = await placesOf(db, jobNo, job);
  const needed = needsApproval(places, job) && !(await isApproved(db, jobNo, job)) && !(job.inspectionId && (await hasItAlready(db, jobNo, places, job.inspectionId)));
  return { places, needsApproval: needed };
}

/** Refuses a number that has been used, unless using it again was approved for this job. Hold the number first (`lockNumber`). */
export async function assertNumberFree(tx: Db, jobNo: string, job: NumberJob): Promise<void> {
  const { places, needsApproval: needed } = await numberUse(tx, jobNo, job);
  if (!needed) return;
  const first = places[0]!;
  const where = [first.type, first.address, first.client].filter(Boolean).join(', ');
  throw new ApiError(409, `${jobNo} has already been used: ${where}${places.length > 1 ? `, and ${places.length - 1} more` : ''}. To use it again, an admin has to approve it. (Reload this page if it does not offer that.)`, 'NUMBER_USED', { places });
}
