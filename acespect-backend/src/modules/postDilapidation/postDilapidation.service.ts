import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { uploadDocument, uploadPhoto } from '../../lib/storage';
import { signMediaLinks, stripMediaSignatures } from '../../lib/mediaLinks';
import { audit } from '../../lib/auditTrail';
import { ApiError } from '../../utils/ApiError';
import { numberKey } from '../jobNumbers/jobNumbers.rules';
import { assertNumberFree, lockNumber } from '../jobNumbers/numberUse';
import { matched, PUBLIC_ASSETS, suggestAppSection } from './appSections';
import { splitDilapidationPdf, finishSection, MadeByThisApp, parseReportDate, photoRefsIn } from './pdfSplit';
import type { BaselineMeta, BaselineSection, JobExtras } from './types';

/**
 * Post-Dilapidation, office side ("New inspection" on the admin's Inspections page): bring in the prior report -- the "original" here -- as
 * an uploaded PDF, split automatically, or from an inspection done in the app; check and correct the split; then create the job for an
 * inspector. Until then it is a line under "To prepare". The inspector's phone reads the checked original through `forInspector`.
 *
 * While it is prepared, a job number that has been used is only warned about; it cannot be sent with one until an admin has approved it
 * (modules/jobNumbers).
 */

export type Actor = { id: string; role: string };

const toJson = (v: unknown) => v as Prisma.InputJsonValue;

function storageFolder(jobNo: string | null | undefined, id: string): string {
  const job = (jobNo ?? '').replace(/[^A-Za-z0-9_-]/g, '');
  return `post-dilapidation-originals-${job || id.slice(0, 8)}`;
}

/** The columns of a list row: never the sections, which can be hundreds of kilobytes each. */
const SUMMARY = {
  id: true, source: true, status: true, message: true, jobNo: true, propertyType: true, originalJobNo: true, originalDateText: true, originalInspector: true,
  client: true, address: true, pdfName: true, pageCount: true, photoCount: true, createdAt: true, updatedAt: true, checkedAt: true,
} satisfies Prisma.BaselineReportSelect;
type SummaryRow = Prisma.BaselineReportGetPayload<{ select: typeof SUMMARY }> & { _count?: { inspections: number } };

/** Summary row for the office's lists (no sections). */
function summary(r: SummaryRow) {
  return {
    id: r.id, source: r.source, status: r.status, message: r.message, jobNo: r.jobNo, propertyType: r.propertyType,
    originalJobNo: r.originalJobNo, originalDateText: r.originalDateText, originalInspector: r.originalInspector, client: r.client, address: r.address,
    pdfName: r.pdfName, pageCount: r.pageCount, photoCount: r.photoCount,
    createdAt: r.createdAt, updatedAt: r.updatedAt, checkedAt: r.checkedAt, jobCount: r._count?.inspections ?? 0,
  };
}

/** The new inspection a prior report is brought in for. */
export interface NewJob {
  jobNo?: string;
  propertyType?: string;
}
const newJob = (job: NewJob) => ({ jobNo: job.jobNo?.trim() || null, propertyType: job.propertyType?.trim() || null });
const whose = (job: NewJob) => (job.jobNo?.trim() ? ` for ${job.jobNo.trim()}` : '');

const metaOf = (meta: Prisma.JsonValue | undefined): BaselineMeta => (meta ?? {}) as BaselineMeta;
const sectionsOf = (r: { sections: Prisma.JsonValue }) => r.sections as unknown as BaselineSection[];

/** What was added for a job, without its empty boxes; undefined when nothing was. */
function filledIn(extras: JobExtras | undefined): JobExtras | undefined {
  const clientConcerns = extras?.clientConcerns?.trim();
  const scopeChanges = extras?.scopeChanges?.trim();
  return clientConcerns || scopeChanges ? { ...(clientConcerns ? { clientConcerns } : {}), ...(scopeChanges ? { scopeChanges } : {}) } : undefined;
}

/**
 * The report's own details with what was added for its jobs: `extras` for the one being prepared (or, on its way to the phone and the report,
 * the one that is open), `jobExtras` for those already sent. Both are left out when empty.
 */
function withExtras(meta: BaselineMeta, extras?: JobExtras, jobExtras: Record<string, JobExtras> = {}): BaselineMeta {
  const own = { ...meta };
  delete own.extras;
  delete own.jobExtras;
  const prepared = filledIn(extras);
  const sent = Object.entries(jobExtras).flatMap(([job, x]) => { const filled = filledIn(x); return filled ? [[job, filled] as const] : []; });
  return { ...own, ...(prepared ? { extras: prepared } : {}), ...(sent.length ? { jobExtras: Object.fromEntries(sent) } : {}) };
}

// ─────────────────────────────── Bringing the original in ───────────────────────────────

/** Splits run here, one at a time per server, so a big report never competes with itself. */
let splitting: Promise<unknown> = Promise.resolve();

type PdfFile = { buffer: Buffer; originalname: string; mimetype: string };

/** Refuses what is not a PDF, before anything is stored. */
function assertPdf(file: PdfFile): void {
  if (!/pdf/i.test(file.mimetype) && !/\.pdf$/i.test(file.originalname)) throw ApiError.badRequest('Please choose the prior report as a PDF.');
  if (file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw ApiError.badRequest('This file is not a readable PDF.');
}

/** The split takes a little while (every photo is cut out and stored); the website asks for the status meanwhile. */
function split(id: string, pdf: Buffer): void {
  splitting = splitting.then(() => processPdf(id, pdf)).catch(() => undefined);
}

async function uploadPdf(file: PdfFile, actor: Actor, job: NewJob = {}) {
  assertPdf(file);
  const row = await prisma.baselineReport.create({ data: { source: 'pdf', status: 'processing', pdfName: file.originalname.slice(0, 200), createdById: actor.id, ...newJob(job) } });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.original_uploaded', target: { type: 'baseline_report', id: row.id }, message: `Prior report uploaded for post-dilapidation${whose(job)}: ${row.pdfName}` });
  split(row.id, file.buffer);
  return summary(row);
}

/**
 * "Choose another file": the prior report of an inspection still being prepared is read again, from another PDF. Everything read from the
 * file before is replaced; the new job's number and property type stay, and what was added for it.
 */
async function replacePdf(id: string, file: PdfFile, actor: Actor) {
  assertPdf(file);
  const before = await prisma.baselineReport.findUnique({ where: { id }, select: { meta: true } });
  // One statement: a report that has just been sent to an inspector, or is being read, is never replaced under them.
  const { count } = await prisma.baselineReport.updateMany({
    where: { id, status: { not: 'processing' }, inspections: { none: {} } },
    data: {
      source: 'pdf', status: 'processing', message: null, pdfName: file.originalname.slice(0, 200), pdfUrl: null, sourceInspectionId: null,
      originalJobNo: null, originalDateText: null, originalDate: null, originalInspector: null, client: null, address: null, owner: null,
      meta: toJson(withExtras({}, metaOf(before?.meta).extras)), sections: [], pageCount: 0, photoCount: 0, checkedById: null, checkedAt: null,
    },
  });
  const row = await prisma.baselineReport.findUnique({ where: { id }, select: { ...SUMMARY, _count: { select: { inspections: true } } } });
  if (!row) throw ApiError.notFound('Prior report not found');
  if (count === 0) {
    if (row._count.inspections > 0) throw new ApiError(409, 'It was already sent to an inspector, so its prior report can no longer be replaced.', 'ALREADY_SENT');
    throw new ApiError(409, 'The report is still being read. Try again in a moment.', 'STILL_READING');
  }
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.original_replaced', target: { type: 'baseline_report', id }, message: `Prior report replaced${row.jobNo ? ` for ${row.jobNo}` : ''}: ${row.pdfName}` });
  split(id, file.buffer);
  return summary(row);
}

/**
 * A report brought in before, used for another inspection: a copy of its own, with the corrections already made, to be looked over again.
 * (The photo files are shared: deleting either report leaves them in storage.)
 */
async function fromReport(reportId: string, actor: Actor, job: NewJob = {}) {
  const r = await prisma.baselineReport.findUnique({ where: { id: reportId } });
  if (!r) throw ApiError.notFound('Prior report not found');
  if (r.status !== 'draft' && r.status !== 'checked') throw ApiError.badRequest('That report could not be read, so it cannot be used.');
  const made = newJob(job);
  const row = await prisma.baselineReport.create({
    data: {
      source: r.source, status: 'draft', pdfUrl: r.pdfUrl, pdfName: r.pdfName, sourceInspectionId: r.sourceInspectionId,
      originalJobNo: r.originalJobNo, originalDateText: r.originalDateText, originalDate: r.originalDate, originalInspector: r.originalInspector,
      client: r.client, address: r.address, owner: r.owner, meta: toJson(withExtras(metaOf(r.meta))), pageCount: r.pageCount, photoCount: r.photoCount,
      // (Matched to the sections of another type's form, they are matched again.)
      sections: toJson(made.propertyType && made.propertyType !== r.propertyType ? matched(sectionsOf(r), made.propertyType) : r.sections),
      createdById: actor.id, ...made,
    },
  });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.original_reused', target: { type: 'baseline_report', id: row.id }, message: `Prior report ${r.originalJobNo ?? r.pdfName ?? ''} used again${whose(job)}` });
  return summary(row);
}

async function processPdf(id: string, pdf: Buffer): Promise<void> {
  try {
    const stored = await uploadDocument(pdf, 'application/pdf', 'pdf', 'original-report', undefined, storageFolder(null, id));
    const folder = storageFolder(null, id);
    // (Nobody can change it while it is being read.)
    const before = await prisma.baselineReport.findUnique({ where: { id }, select: { meta: true, propertyType: true } });
    const result = await splitDilapidationPdf(pdf, async (jpeg) => {
      const p = await uploadPhoto(jpeg, 'image/jpeg', 'jpg', undefined, undefined, undefined, folder);
      return { id: p.id, url: p.url };
    }, before?.propertyType);
    await prisma.baselineReport.update({
      where: { id },
      data: {
        status: 'draft',
        message: result.sections.length ? null : 'No sections were found in this PDF. It may be a scan, or laid out differently. Choose another file, or add the sections by hand.',
        pdfUrl: stored.url,
        originalJobNo: result.cover.originalJobNo ?? null,
        originalDateText: result.cover.originalDateText ?? null,
        originalDate: result.cover.originalDate ?? null,
        originalInspector: result.cover.originalInspector ?? null,
        client: result.cover.client ?? null,
        address: result.cover.address ?? null,
        owner: result.cover.owner ?? null,
        meta: toJson(withExtras(result.meta, metaOf(before?.meta).extras)),
        sections: toJson(matched(result.sections, before?.propertyType)),
        pageCount: result.pageCount,
        photoCount: result.photoCount,
      },
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    if (!(err instanceof MadeByThisApp)) console.error(`[post-dilapidation] could not split original report ${id}`, err);
    await prisma.baselineReport.update({ where: { id }, data: { status: 'failed', message: (err instanceof MadeByThisApp ? err.message : `The PDF could not be read: ${err instanceof Error ? err.message : String(err)}`).slice(0, 500) } }).catch(() => undefined);
  }
}

/**
 * A submitted inspection of the app as the prior report. What its report says -- the sentences, their order and headings, each paragraph's
 * photos -- only the website knows: it reads its own report page and sends the parts along (acespect-web/src/web/postdilap/fromApp.ts).
 */
async function fromInspection(inspectionId: string, report: BaselineUpdate | undefined, actor: Actor, job: NewJob = {}) {
  const insp = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    select: { id: true, jobNo: true, propertyType: true, submittedAt: true, date: true, client: true, address: true, suburb: true, inspector: { select: { name: true } } },
  });
  if (!insp) throw ApiError.notFound('Inspection not found');
  if (!insp.submittedAt) throw ApiError.badRequest('Only a submitted inspection can be used as the original');
  // A page of the website that was opened before it sent them: the saved text alone holds the app's own marks, not what the client read.
  if (!report?.sections) throw ApiError.badRequest('This page is out of date. Reload it, then choose the inspection again.');
  const { propertyType } = newJob(job);
  const sections = cleanSections(report.sections).map((s) => {
    // The section it was written in there is one of that inspection's type.
    const app = suggestAppSection(s, propertyType) ?? (!propertyType || propertyType === insp.propertyType ? s.app : undefined);
    return finishSection({ ...s, ...(app ? { app } : {}) }, { keepKinds: true });
  });
  const row = await prisma.baselineReport.create({
    data: {
      source: 'app', status: 'draft', sourceInspectionId: insp.id, originalDate: insp.date,
      message: sections.length ? null : "Nothing to compare with was found in this inspection's report. Add the sections by hand, or delete this inspection and choose another prior report.",
      originalJobNo: report.originalJobNo || insp.jobNo,
      originalDateText: report.originalDateText || insp.date.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Melbourne' }),
      originalInspector: report.originalInspector || (insp.inspector?.name ?? null),
      client: report.client || insp.client,
      address: report.address || [insp.address, insp.suburb].filter(Boolean).join(', ') || null,
      owner: report.owner || null,
      meta: toJson(stripMediaSignatures(report.meta ?? {})), sections: toJson(sections), photoCount: photosIn(sections), createdById: actor.id, ...newJob(job),
    },
  });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.original_from_inspection', target: { type: 'baseline_report', id: row.id }, inspectionId: insp.id, message: `Inspection ${insp.jobNo ?? insp.id} used as the prior report${whose(job)}` });
  return summary(row);
}

// ─────────────────────────────── The office checks it ───────────────────────────────

/** A split cut short by a server restart never finishes: after half an hour it is shown as failed, so the office can upload again. */
const STALE_SPLIT_MS = 30 * 60_000;
async function failStaleSplits(): Promise<void> {
  await prisma.baselineReport.updateMany({
    where: { status: 'processing', updatedAt: { lt: new Date(Date.now() - STALE_SPLIT_MS) } },
    data: { status: 'failed', message: 'Reading the PDF did not finish (the server restarted). Please choose the file again.' },
  });
}

/**
 * The prior reports brought in so far, for "It was done in this app, or uploaded before". `street`: the report itself is of public assets.
 * Its `propertyType` is that of the new inspection it was prepared for, which can have been chosen by mistake.
 */
async function list() {
  await failStaleSplits();
  const rows = await prisma.baselineReport.findMany({ orderBy: { createdAt: 'desc' }, take: 200, select: { ...SUMMARY, _count: { select: { inspections: true } } } });
  // By its headings, like `isSurveyPart` in appSections.ts; in the database, because the sections are too much to fetch for a list.
  const streets = !rows.length ? [] : await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "baseline_reports" WHERE "id" IN (${Prisma.join(rows.map((r) => r.id))})
    AND jsonb_path_exists("sections", '$[*].group ? (@ like_regex "^(PART [A-Z0-9]{1,2}([^A-Z0-9]|$)|PUBLIC ASSETS$)" flag "i")')`;
  const street = new Set(streets.map((r) => r.id));
  return rows.map((r) => ({ ...summary(r), street: street.has(r.id) }));
}

/** What has not been sent to an inspector yet: the "To prepare" lines of the admin's Inspections page. */
async function preparing() {
  await failStaleSplits();
  const rows = await prisma.baselineReport.findMany({ where: { inspections: { none: {} } }, orderBy: { createdAt: 'desc' }, take: 200, select: SUMMARY });
  return rows.map(summary);
}

async function get(id: string) {
  await failStaleSplits();
  const r = await prisma.baselineReport.findUnique({
    where: { id },
    include: {
      _count: { select: { inspections: true } },
      inspections: {
        select: { id: true, jobNo: true, propertyType: true, status: true, submittedAt: true, createdAt: true, inspector: { select: { name: true } }, _count: { select: { sections: true } } },
        orderBy: { createdAt: 'desc' },
      },
    },
  });
  if (!r) throw ApiError.notFound('Prior report not found');
  // What the prior inspection itself was, when it was done in the app. Of a PDF only its headings tell (the website's priorTypeProblem).
  const source = r.sourceInspectionId ? await prisma.inspection.findUnique({ where: { id: r.sourceInspectionId }, select: { propertyType: true } }) : null;
  const jobs = r.inspections.map(({ _count, ...j }) => ({ ...j, started: j.status !== 'DRAFT' || _count.sections > 0 }));
  return signMediaLinks({
    ...summary(r), owner: r.owner, pdfUrl: r.pdfUrl, sourceInspectionId: r.sourceInspectionId, originalPropertyType: source?.propertyType ?? null,
    meta: r.meta as BaselineMeta, sections: sectionsOf(r), jobs,
  });
}

export interface BaselineUpdate {
  /** Of the new inspection, until it is sent. Its property type decides which sections of the app the report's are matched to. */
  jobNo?: string;
  propertyType?: string;
  originalJobNo?: string | null;
  originalDateText?: string | null;
  originalInspector?: string | null;
  client?: string | null;
  address?: string | null;
  owner?: string | null;
  meta?: BaselineMeta;
  sections?: BaselineSection[];
  /** true: the office has checked it and it can be sent to an inspector; false: back to draft. */
  checked?: boolean;
}

const photosIn = (sections: BaselineSection[]): number => sections.reduce((n, s) => n + s.photos.length + s.paragraphs.reduce((m, p) => m + p.photos.length, 0), 0);

/** As they are stored: signed photo links (…?e=&s=) become plain /api/v1/media/:id ones again. */
function cleanSections(sections: BaselineSection[]): BaselineSection[] {
  return stripMediaSignatures(sections).map((s) => {
    const paragraphs = s.paragraphs.map((p) => ({ ...p, text: p.text.trim(), photoRefs: photoRefsIn(p.text) }));
    return {
      ...s,
      title: s.title.trim() || 'Untitled section',
      paragraphs,
      notInspected: paragraphs.length > 0 && paragraphs.every((p) => p.kind === 'not_inspected'),
    };
  });
}

/** Holds a prior report until the transaction ends, so that what is read of it is still true when it is written. */
const lock = (tx: Prisma.TransactionClient, id: string) => tx.$queryRaw`SELECT "id" FROM "baseline_reports" WHERE "id" = ${id} FOR UPDATE`;

/**
 * A page's details as they are saved. What was added for a job goes with the job when it is sent: a page that was opened before that still has
 * it as the one being prepared, and does not know the jobs sent since. Theirs are kept.
 */
function savedMeta(stored: BaselineMeta, input: BaselineMeta, sent: boolean): BaselineMeta {
  return withExtras(stripMediaSignatures(input), sent ? undefined : input.extras ?? stored.extras, { ...stored.jobExtras, ...input.jobExtras });
}

async function update(id: string, input: BaselineUpdate, actor: Actor) {
  const sections = input.sections ? cleanSections(input.sections) : undefined;
  const photoCount = sections && photosIn(sections);
  const date = input.originalDateText !== undefined ? parseReportDate(input.originalDateText ?? undefined) ?? null : undefined;
  const typeChange = await prisma.$transaction(async (tx) => {
    await lock(tx, id);
    const r = await tx.baselineReport.findUnique({ where: { id }, select: { source: true, status: true, meta: true, jobNo: true, propertyType: true, sections: true, _count: { select: { inspections: true } } } });
    if (!r) throw ApiError.notFound('Prior report not found');
    if (r.status === 'processing') throw ApiError.badRequest('The report is still being read. Try again in a moment.');
    const job = newJob({ jobNo: input.jobNo ?? r.jobNo ?? undefined, propertyType: input.propertyType ?? r.propertyType ?? undefined });
    const newType = job.propertyType !== r.propertyType;
    if (r._count.inspections > 0 && (newType || job.jobNo !== r.jobNo)) throw new ApiError(409, 'It was sent to an inspector a moment ago. Reload this page.', 'ALREADY_SENT');
    const saved = newType ? matched(sections ?? sectionsOf(r), job.propertyType) : sections;
    if (input.checked && r.status === 'failed') throw ApiError.badRequest('This file could not be read. Choose another file first.');
    if (input.checked && sections && sections.length === 0) throw ApiError.badRequest('There are no sections to send to the inspector.');
    await tx.baselineReport.update({
      where: { id },
      data: {
        ...(input.originalJobNo !== undefined ? { originalJobNo: input.originalJobNo } : {}),
        ...(input.originalDateText !== undefined ? { originalDateText: input.originalDateText, originalDate: date } : {}),
        ...(input.originalInspector !== undefined ? { originalInspector: input.originalInspector } : {}),
        ...(input.client !== undefined ? { client: input.client } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.owner !== undefined ? { owner: input.owner } : {}),
        ...(input.meta ? { meta: toJson(savedMeta(metaOf(r.meta), input.meta, r._count.inspections > 0)) } : {}),
        ...job,
        ...(saved ? { sections: toJson(saved), photoCount } : {}),
        // (Only as public assets is such a file looked at another way: pdfSplit.ts.)
        ...(newType && job.propertyType === PUBLIC_ASSETS && r.source === 'pdf' && saved?.length === 0 ? { message: 'No sections were found in this PDF. Choose the file again: it is then read as a report of public assets.' } : {}),
        ...(input.checked === true ? { status: 'checked', checkedById: actor.id, checkedAt: new Date() } : input.checked === false ? { status: 'draft', checkedById: null, checkedAt: null } : {}),
      },
    });
    // Nobody needs to approve a number any more that is not its number now.
    if (job.jobNo !== r.jobNo) await tx.jobNumberRequest.updateMany({ where: { baselineReportId: id, status: 'pending', numberKey: { not: numberKey(job.jobNo) } }, data: { status: 'withdrawn' } });
    return newType ? { before: r.propertyType, after: job.propertyType, jobNo: job.jobNo } : null;
  });
  if (typeChange) auditTypeChange(actor, { type: 'baseline_report', id }, typeChange);
  if (input.checked !== undefined) {
    void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: input.checked ? 'post_dilapidation.original_checked' : 'post_dilapidation.original_reopened', target: { type: 'baseline_report', id: id }, message: input.checked ? 'Prior report checked by the office' : 'Prior report reopened for changes' });
  }
  return get(id);
}

/** "V261204: Residential House -> Public Assets" in the audit log, for an inspection being prepared or one that was sent. */
function auditTypeChange(actor: Actor, target: { type: string; id: string }, c: { before: string | null; after: string | null; jobNo: string | null }): void {
  void audit({
    category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.property_type_changed', target, jobNo: c.jobNo,
    ...(target.type === 'inspection' ? { inspectionId: target.id } : {}),
    before: { propertyType: c.before }, after: { propertyType: c.after },
    message: `Property type of the post-dilapidation${c.jobNo ? ` ${c.jobNo}` : ''} changed from ${c.before ?? 'none'} to ${c.after ?? 'none'}`,
  });
}

/** Stores a picture of the site (Public Assets). It becomes part of the prior report when the page is saved with it. */
async function sitePicture(id: string, file: { buffer: Buffer; originalname: string; mimetype: string }) {
  const r = await prisma.baselineReport.findUnique({ where: { id }, select: { originalJobNo: true } });
  if (!r) throw ApiError.notFound('Prior report not found');
  const ext = /\.([a-z0-9]{2,5})$/i.exec(file.originalname)?.[1]?.toLowerCase() ?? 'jpg';
  const p = await uploadPhoto(file.buffer, file.mimetype || 'image/jpeg', ext, undefined, undefined, undefined, storageFolder(r.originalJobNo, id));
  return signMediaLinks({ picture: { id: p.id, url: p.url, page: 0 } });
}

async function remove(id: string, actor: Actor) {
  const r = await prisma.baselineReport.findUnique({ where: { id }, include: { _count: { select: { inspections: true } } } });
  if (!r) throw ApiError.notFound('Prior report not found');
  if (r._count.inspections > 0) throw ApiError.badRequest('It was already sent to an inspector, so it cannot be deleted.');
  await prisma.baselineReport.delete({ where: { id } });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.original_deleted', target: { type: 'baseline_report', id: id }, message: `Prior report deleted${r.jobNo ? ` for ${r.jobNo}` : ''} (${r.originalJobNo ?? r.pdfName ?? id})` });
  return { deleted: true };
}

// ─────────────────────────────── The job ───────────────────────────────

export interface CreateJobInput {
  inspectorId: string;
  jobNo: string;
  propertyType?: string;
  /** What is added for this job, when it was not already on the prior report's page (another job compared with the same report). */
  extras?: JobExtras;
}

/** Refuses a second job with the same number for the same prior report: pressed twice, or by two people at once. */
export async function assertNotSentWith(tx: Prisma.TransactionClient, id: string, jobNo: string): Promise<void> {
  const sent = await tx.inspection.findFirst({ where: { baselineReportId: id, jobNo: { equals: jobNo, mode: 'insensitive' } }, select: { inspector: { select: { name: true } } } });
  if (sent) throw new ApiError(409, `${jobNo} was already sent to ${sent.inspector?.name ?? 'an inspector'}.`, 'ALREADY_SENT');
}

/**
 * Sends it to an inspector: a new Dilapidation job, flagged post-dilapidation by its link to the original, waiting in their "Assigned Jobs"
 * on the phone. From then on it is an inspection like any other, and no longer a line under "To prepare".
 */
async function createJob(id: string, input: CreateJobInput, actor: Actor) {
  const r = await prisma.baselineReport.findUnique({ where: { id }, select: { ...SUMMARY, sourceInspectionId: true } });
  if (!r) throw ApiError.notFound('Prior report not found');
  if (r.status !== 'checked') throw ApiError.badRequest('Check the prior report before sending it to an inspector.');
  const inspector = await prisma.user.findUnique({ where: { id: input.inspectorId }, select: { id: true, role: true, isActive: true, name: true } });
  if (!inspector || inspector.role !== 'INSPECTOR') throw ApiError.badRequest('Choose an inspector.');
  if (inspector.isActive === false) throw ApiError.badRequest('This inspector account is switched off.');
  const jobNo = input.jobNo.trim();
  let propertyType = input.propertyType || r.propertyType;
  if (!propertyType && r.sourceInspectionId) propertyType = (await prisma.inspection.findUnique({ where: { id: r.sourceInspectionId }, select: { propertyType: true } }))?.propertyType ?? null;
  const job = await prisma.$transaction(async (tx) => {
    await lock(tx, id); // the second of two at once waits here, and then finds it sent
    await assertNotSentWith(tx, id, jobNo);
    await lockNumber(tx, jobNo);
    await assertNumberFree(tx, jobNo, { reportId: id });
    const made = await tx.inspection.create({
      data: {
        inspectorId: inspector.id,
        baselineReportId: id,
        inspectionType: 'Dilapidation',
        propertyType: propertyType || 'Commercial Properties',
        jobNo,
        address: r.address,
        client: r.client,
        status: 'DRAFT',
      },
      select: { id: true, jobNo: true, propertyType: true, status: true, createdAt: true },
    });
    await tx.jobNumberRequest.updateMany({ where: { baselineReportId: id, status: 'approved', inspectionId: null, numberKey: numberKey(jobNo) }, data: { inspectionId: made.id } });
    const now = await tx.baselineReport.findUniqueOrThrow({ where: { id }, select: { meta: true, sections: true, propertyType: true, _count: { select: { inspections: true } } } });
    const meta = metaOf(now.meta);
    const extras = filledIn(input.extras ?? meta.extras);
    await tx.baselineReport.update({
      where: { id },
      data: {
        ...newJob({ jobNo, propertyType: made.propertyType }),
        meta: toJson(withExtras(meta, undefined, { ...meta.jobExtras, ...(extras ? { [made.id]: extras } : {}) })),
        // (Another inspection compared with the same report keeps the matches it was sent with.)
        ...(made.propertyType !== now.propertyType && now._count.inspections === 1 ? { sections: toJson(matched(sectionsOf(now), made.propertyType)) } : {}),
      },
    });
    return made;
  });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.job_created', target: { type: 'inspection', id: job.id }, inspectionId: job.id, message: `Post-dilapidation job ${job.jobNo} sent to ${inspector.name}, compared with ${r.originalJobNo ?? 'the prior report'}` });
  return job;
}

/**
 * One that was sent with the wrong property type, until its inspector has saved something in it: the type decides which Job Information and
 * notes they are asked for, and how the report is headed. The phone has the new type the next time the job is opened with a connection.
 */
async function changeJobType(inspectionId: string, propertyType: string, actor: Actor) {
  const before = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "inspections" WHERE "id" = ${inspectionId} FOR UPDATE`; // a save from the phone waits, or is seen here
    const job = await tx.inspection.findUnique({
      where: { id: inspectionId },
      select: { jobNo: true, propertyType: true, status: true, baselineReportId: true, inspector: { select: { name: true, email: true } }, _count: { select: { sections: true } } },
    });
    if (!job?.baselineReportId) throw ApiError.notFound('Inspection not found');
    if (job.status !== 'DRAFT' || job._count.sections > 0) {
      throw new ApiError(409, `${job.inspector?.name ?? job.inspector?.email ?? 'The inspector'} has already started ${job.jobNo ?? 'this inspection'}, so its property type can no longer be changed here.`, 'OPENED');
    }
    if (job.propertyType === propertyType) return null;
    await tx.inspection.update({ where: { id: inspectionId }, data: { propertyType } });
    await lock(tx, job.baselineReportId);
    const r = await tx.baselineReport.findUniqueOrThrow({ where: { id: job.baselineReportId }, select: { sections: true, _count: { select: { inspections: true } } } });
    if (r._count.inspections === 1) await tx.baselineReport.update({ where: { id: job.baselineReportId }, data: { propertyType, sections: toJson(matched(sectionsOf(r), propertyType)) } });
    return job;
  });
  if (before) auditTypeChange(actor, { type: 'inspection', id: inspectionId }, { before: before.propertyType, after: propertyType, jobNo: before.jobNo });
}

// ─────────────────────────────── The inspector's copy ───────────────────────────────

/** The checked original as the phone, the review page and the report see it for one job: links signed for 24 hours, and only its own additions. */
function inspectorView(r: { id: string; originalJobNo: string | null; originalDateText: string | null; originalDate: Date | null; originalInspector: string | null; client: string | null; address: string | null; owner: string | null; meta: Prisma.JsonValue; sections: Prisma.JsonValue }, inspectionId: string) {
  const meta = metaOf(r.meta);
  return signMediaLinks({
    id: r.id, originalJobNo: r.originalJobNo, originalDateText: r.originalDateText, originalDate: r.originalDate, originalInspector: r.originalInspector,
    client: r.client, address: r.address, owner: r.owner, meta: withExtras(meta, meta.jobExtras?.[inspectionId]), sections: r.sections as unknown as BaselineSection[],
  }, 24 * 60);
}

async function forInspector(inspectionId: string, userId: string) {
  const job = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { inspectorId: true, propertyType: true, baselineReport: true } });
  if (!job || job.inspectorId !== userId) throw ApiError.notFound('Job not found');
  if (!job.baselineReport) throw ApiError.notFound('This job has no original report');
  // The office may have changed the type since the phone fetched the job.
  return { ...inspectorView(job.baselineReport, inspectionId), jobPropertyType: job.propertyType };
}

/** For the review page and the report: the caller has already been checked as allowed to open this inspection. With the uploaded PDF itself. */
async function forViewer(inspectionId: string) {
  const job = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { baselineReport: true } });
  if (!job?.baselineReport) throw ApiError.notFound('This inspection has no original report');
  return { ...inspectorView(job.baselineReport, inspectionId), pdfUrl: signMediaLinks({ url: job.baselineReport.pdfUrl }, 24 * 60).url };
}

export const postDilapidationService = { uploadPdf, replacePdf, fromInspection, fromReport, list, preparing, get, update, sitePicture, remove, createJob, changeJobType, forInspector, forViewer };
