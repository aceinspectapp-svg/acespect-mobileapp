import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { uploadDocument, uploadPhoto } from '../../lib/storage';
import { signMediaLinks, stripMediaSignatures } from '../../lib/mediaLinks';
import { audit } from '../../lib/auditTrail';
import { ApiError } from '../../utils/ApiError';
import { splitDilapidationPdf, finishSection, paragraphKind, parseReportDate, photoRefsIn } from './pdfSplit';
import type { AppSectionLink, BaselineMeta, BaselineParagraph, BaselineSection, PostDilapAnswers } from './types';
import { nowText, observationText } from './wording';

/**
 * Post-Dilapidation, office side ("New inspection" on the admin's Inspections page): bring in the prior report -- the "original" here -- as
 * an uploaded PDF, split automatically, or from an inspection done in the app; check and correct the split; then create the job for an
 * inspector. Until then it is a line under "To prepare". The inspector's phone reads the checked original through `forInspector`.
 */

export type Actor = { id: string; role: string };

/** The app section an original heading most likely is. The office can change it; nothing depends on it being right. */
export function suggestAppSection(s: Pick<BaselineSection, 'group' | 'title' | 'parent'>): AppSectionLink | undefined {
  const t = `${s.parent ?? ''} ${s.title}`.toLowerCase();
  const elevation = t.match(/\b(front|left|rear|right|back|side)\b[^]*\belevation/);
  if (elevation) return { key: 'elevations', instance: elevation[1] === 'back' ? 'rear' : elevation[1] };
  if (/drive ?way/.test(t)) return { key: 'driveway' };
  if (/paving|parking|path|footpath|courtyard|basketball/.test(t)) return { key: 'paving_paths' };
  if (/fenc/.test(t)) return { key: 'fences' };
  if (/retaining/.test(t)) return { key: 'retaining_walls' };
  if (/garage|carport|shed/.test(t)) return { key: 'garage_carport_sheds' };
  if (/pool|spa\b/.test(t)) return { key: 'pool_spa' };
  if (/roof|chimney|gutter/.test(t)) return { key: 'roof_chimneys' };
  if (/^internal/i.test(s.group)) return { key: 'internal_areas', instance: s.title };
  return undefined;
}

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
 * file before is replaced; the new job's number and property type stay.
 */
async function replacePdf(id: string, file: PdfFile, actor: Actor) {
  assertPdf(file);
  // One statement: a report that has just been sent to an inspector, or is being read, is never replaced under them.
  const { count } = await prisma.baselineReport.updateMany({
    where: { id, status: { not: 'processing' }, inspections: { none: {} } },
    data: {
      source: 'pdf', status: 'processing', message: null, pdfName: file.originalname.slice(0, 200), pdfUrl: null, sourceInspectionId: null,
      originalJobNo: null, originalDateText: null, originalDate: null, originalInspector: null, client: null, address: null, owner: null,
      meta: {}, sections: [], pageCount: 0, photoCount: 0, checkedById: null, checkedAt: null,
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
  const row = await prisma.baselineReport.create({
    data: {
      source: r.source, status: 'draft', pdfUrl: r.pdfUrl, pdfName: r.pdfName, sourceInspectionId: r.sourceInspectionId,
      originalJobNo: r.originalJobNo, originalDateText: r.originalDateText, originalDate: r.originalDate, originalInspector: r.originalInspector,
      client: r.client, address: r.address, owner: r.owner, meta: toJson(r.meta), sections: toJson(r.sections), pageCount: r.pageCount, photoCount: r.photoCount,
      createdById: actor.id, ...newJob(job),
    },
  });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.original_reused', target: { type: 'baseline_report', id: row.id }, message: `Prior report ${r.originalJobNo ?? r.pdfName ?? ''} used again${whose(job)}` });
  return summary(row);
}

async function processPdf(id: string, pdf: Buffer): Promise<void> {
  try {
    const stored = await uploadDocument(pdf, 'application/pdf', 'pdf', 'original-report', undefined, storageFolder(null, id));
    let folder = storageFolder(null, id);
    const result = await splitDilapidationPdf(pdf, async (jpeg) => {
      const p = await uploadPhoto(jpeg, 'image/jpeg', 'jpg', undefined, undefined, undefined, folder);
      return { id: p.id, url: p.url };
    });
    folder = storageFolder(result.cover.originalJobNo, id);
    for (const s of result.sections) s.app = suggestAppSection(s);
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
        meta: toJson(result.meta),
        sections: toJson(result.sections),
        pageCount: result.pageCount,
        photoCount: result.photoCount,
      },
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[post-dilapidation] could not split original report ${id}`, err);
    await prisma.baselineReport.update({ where: { id }, data: { status: 'failed', message: `The PDF could not be read: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500) } }).catch(() => undefined);
  }
}

/** A submitted in-app inspection as an original: each section's report text is its overview paragraph, each defect a paragraph of its own. */
async function fromInspection(inspectionId: string, actor: Actor, job: NewJob = {}) {
  const insp = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    include: { sections: { orderBy: { order: 'asc' }, include: { damages: true } }, inspector: { select: { name: true } } },
  });
  if (!insp) throw ApiError.notFound('Inspection not found');
  if (!insp.submittedAt) throw ApiError.badRequest('Only a submitted inspection can be used as the original');
  const photo = (url: string) => ({ id: url.split('/').pop() ?? url, url, page: 0 });
  const sections: BaselineSection[] = [];
  let photoCount = 0;
  // A post-dilapidation inspection used as the original: the next job is the 3rd inspection. Its sections are the original's, each
  // paragraph keeping the initial wording, with this inspection's update as `priorUpdate` (italics in the next report).
  const earlier = insp.baselineReportId ? await prisma.baselineReport.findUnique({ where: { id: insp.baselineReportId } }) : null;
  const answersOf = (key: string) => (insp.sections.find((s) => s.key === key)?.answers ?? undefined) as PostDilapAnswers | undefined;
  const meta: BaselineMeta = {};
  if (earlier) {
    const em = earlier.meta as BaselineMeta;
    // A 4th inspection and on: earlier updates join the initial wording (the template has one italic step).
    const initial = (p: { text: string; priorUpdate?: string }) => [p.text, p.priorUpdate].filter(Boolean).join(' ');
    for (const os of earlier.sections as unknown as BaselineSection[]) {
      const a = answersOf(`pd_${os.id}`);
      const keep = (urls: string[] | undefined) => (urls ?? []).filter((u) => typeof u === 'string');
      const paragraphs: BaselineParagraph[] = os.paragraphs.map((p) => {
        const pa = a?.paragraphs?.[p.id];
        const update = nowText(pa);
        return { id: randomUUID(), text: initial(p), ...(update ? { priorUpdate: update } : {}), kind: p.kind, photoRefs: [], photos: keep(pa?.photos).map(photo) };
      });
      for (const o of a?.newObservations ?? []) paragraphs.push({ id: randomUUID(), text: '', priorUpdate: observationText(o), kind: 'item', photoRefs: [], photos: keep(o.photos).map(photo) });
      const section = finishSection({ ...os, id: randomUUID(), photos: keep(a?.sectionPhotos).map(photo), paragraphs, pages: [], ...(a?.obscuredBy ? { obscuredBy: a.obscuredBy } : {}) });
      photoCount += section.photos.length + paragraphs.reduce((n, p) => n + p.photos.length, 0);
      sections.push(section);
    }
    const d = answersOf('pd_description');
    const descriptionUpdate = nowText(d?.paragraphs?.description);
    Object.assign(meta, {
      purpose: em.purpose,
      scope: em.scope,
      descriptionOverview: initial({ text: em.descriptionOverview ?? '', priorUpdate: em.descriptionPriorUpdate }) || undefined,
      ...(descriptionUpdate ? { descriptionPriorUpdate: descriptionUpdate } : {}),
      firstReport: { ...(earlier.originalJobNo ? { jobNo: earlier.originalJobNo } : {}), ...(earlier.originalDateText ? { dateText: earlier.originalDateText } : {}) },
    } satisfies BaselineMeta);
  }
  for (const s of insp.sections) {
    if (['job-info', 'description', 'notes'].includes(s.key)) continue;
    // A post-dilapidation inspection's own sections were taken above; its added areas (custom_) are read as usual below.
    if (s.key.startsWith('pd_')) continue;
    const photos = (Array.isArray(s.photos) ? (s.photos as string[]) : []).filter((u) => typeof u === 'string');
    const damagePhotos = new Set(s.damages.flatMap((d) => (Array.isArray(d.photos) ? (d.photos as string[]) : [])));
    const paragraphs: BaselineParagraph[] = [];
    if (s.reportText.trim()) paragraphs.push({ id: randomUUID(), text: s.reportText.trim(), kind: 'overview', photoRefs: [], photos: photos.filter((u) => !damagePhotos.has(u)).map(photo) });
    for (const d of s.damages) {
      const words = [d.location, d.direction, d.type, d.widthMm ? `approximately ${d.widthMm} millimetres wide` : '', d.lengthMm ? `${d.lengthMm} millimetres long` : '', d.notes].filter(Boolean).join(', ');
      paragraphs.push({ id: randomUUID(), text: words || d.type, kind: 'item', photoRefs: [], photos: (Array.isArray(d.photos) ? (d.photos as string[]) : []).map(photo) });
    }
    photoCount += paragraphs.reduce((n, p) => n + p.photos.length, 0);
    const section = finishSection({ id: randomUUID(), group: /internal|room|kitchen|bath|bed|laundry|living/i.test(s.key) ? 'INTERNAL' : 'EXTERNAL', title: s.name, notInspected: false, photos: [], paragraphs, pages: [] });
    // finishSection re-derives the kinds from wording; an in-app overview stays an overview.
    if (section.paragraphs[0] && s.reportText.trim()) section.paragraphs[0].kind = paragraphKind(section.paragraphs[0].text, true);
    section.app = suggestAppSection(section) ?? { key: s.key };
    sections.push(section);
  }
  const description = insp.sections.find((s) => s.key === 'description');
  const row = await prisma.baselineReport.create({
    data: {
      source: 'app', status: 'draft', sourceInspectionId: insp.id, originalJobNo: insp.jobNo, originalDate: insp.date,
      originalDateText: insp.date.toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Australia/Melbourne' }),
      originalInspector: insp.inspector?.name ?? null, client: insp.client, address: [insp.address, insp.suburb].filter(Boolean).join(', ') || null,
      meta: toJson(earlier ? meta : ({ descriptionOverview: description?.reportText || undefined } satisfies BaselineMeta)), sections: toJson(sections), photoCount, createdById: actor.id, ...newJob(job),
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

async function list() {
  await failStaleSplits();
  const rows = await prisma.baselineReport.findMany({ orderBy: { createdAt: 'desc' }, take: 200, select: { ...SUMMARY, _count: { select: { inspections: true } } } });
  return rows.map(summary);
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
      inspections: { select: { id: true, jobNo: true, status: true, submittedAt: true, createdAt: true, inspector: { select: { name: true } } }, orderBy: { createdAt: 'desc' } },
    },
  });
  if (!r) throw ApiError.notFound('Prior report not found');
  return signMediaLinks({ ...summary(r), owner: r.owner, pdfUrl: r.pdfUrl, sourceInspectionId: r.sourceInspectionId, meta: r.meta as BaselineMeta, sections: r.sections as unknown as BaselineSection[], jobs: r.inspections });
}

export interface BaselineUpdate {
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

/** Signed links (…?e=&s=) are stripped before saving: the stored copy keeps plain /api/v1/media/:id URLs. */
const unsign = (url: string): string => stripMediaSignatures(url);

function cleanSections(sections: BaselineSection[]): BaselineSection[] {
  return sections.map((s) => {
    const paragraphs = s.paragraphs.map((p) => ({ ...p, text: p.text.trim(), photoRefs: photoRefsIn(p.text), photos: p.photos.map((ph) => ({ ...ph, url: unsign(ph.url) })) }));
    return {
      ...s,
      title: s.title.trim() || 'Untitled section',
      photos: s.photos.map((ph) => ({ ...ph, url: unsign(ph.url) })),
      paragraphs,
      notInspected: paragraphs.length > 0 && paragraphs.every((p) => p.kind === 'not_inspected'),
    };
  });
}

async function update(id: string, input: BaselineUpdate, actor: Actor) {
  const r = await prisma.baselineReport.findUnique({ where: { id }, select: { status: true } });
  if (!r) throw ApiError.notFound('Prior report not found');
  if (r.status === 'processing') throw ApiError.badRequest('The report is still being read. Try again in a moment.');
  if (input.checked && r.status === 'failed') throw ApiError.badRequest('This file could not be read. Choose another file first.');
  const sections = input.sections ? cleanSections(input.sections) : undefined;
  const photoCount = sections?.reduce((n, s) => n + s.photos.length + s.paragraphs.reduce((m, p) => m + p.photos.length, 0), 0);
  if (input.checked && sections && sections.length === 0) throw ApiError.badRequest('There are no sections to send to the inspector.');
  const date = input.originalDateText !== undefined ? parseReportDate(input.originalDateText ?? undefined) ?? null : undefined;
  await prisma.baselineReport.update({
    where: { id },
    data: {
      ...(input.originalJobNo !== undefined ? { originalJobNo: input.originalJobNo } : {}),
      ...(input.originalDateText !== undefined ? { originalDateText: input.originalDateText, originalDate: date } : {}),
      ...(input.originalInspector !== undefined ? { originalInspector: input.originalInspector } : {}),
      ...(input.client !== undefined ? { client: input.client } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.owner !== undefined ? { owner: input.owner } : {}),
      ...(input.meta ? { meta: toJson(input.meta) } : {}),
      ...(sections ? { sections: toJson(sections), photoCount } : {}),
      ...(input.checked === true ? { status: 'checked', checkedById: actor.id, checkedAt: new Date() } : input.checked === false ? { status: 'draft', checkedById: null, checkedAt: null } : {}),
    },
  });
  if (input.checked !== undefined) {
    void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: input.checked ? 'post_dilapidation.original_checked' : 'post_dilapidation.original_reopened', target: { type: 'baseline_report', id: id }, message: input.checked ? 'Prior report checked by the office' : 'Prior report reopened for changes' });
  }
  return get(id);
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
    // Pressed twice, or by two people at once: the second waits here, and then finds it sent.
    await tx.$queryRaw`SELECT "id" FROM "baseline_reports" WHERE "id" = ${id} FOR UPDATE`;
    const sent = await tx.inspection.findFirst({ where: { baselineReportId: id, jobNo: { equals: jobNo, mode: 'insensitive' } }, select: { inspector: { select: { name: true } } } });
    if (sent) throw new ApiError(409, `${jobNo} was already sent to ${sent.inspector?.name ?? 'an inspector'}.`, 'ALREADY_SENT');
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
      select: { id: true, jobNo: true, status: true, createdAt: true },
    });
    await tx.baselineReport.update({ where: { id }, data: newJob({ jobNo, propertyType: propertyType ?? undefined }) });
    return made;
  });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.job_created', target: { type: 'inspection', id: job.id }, inspectionId: job.id, message: `Post-dilapidation job ${job.jobNo} sent to ${inspector.name}, compared with ${r.originalJobNo ?? 'the prior report'}` });
  return job;
}

// ─────────────────────────────── The inspector's copy ───────────────────────────────

/** The checked original for the inspector a post-dilapidation job is assigned to, with photo links the phone can open. */
/** The original as the phone and the report page see it (links signed for 24 hours). */
function inspectorView(r: { id: string; originalJobNo: string | null; originalDateText: string | null; originalDate: Date | null; originalInspector: string | null; client: string | null; address: string | null; owner: string | null; meta: Prisma.JsonValue; sections: Prisma.JsonValue }) {
  return signMediaLinks({
    id: r.id, originalJobNo: r.originalJobNo, originalDateText: r.originalDateText, originalDate: r.originalDate, originalInspector: r.originalInspector,
    client: r.client, address: r.address, owner: r.owner, meta: r.meta as BaselineMeta, sections: r.sections as unknown as BaselineSection[],
  }, 24 * 60);
}

async function forInspector(inspectionId: string, userId: string) {
  const job = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { inspectorId: true, baselineReport: true } });
  if (!job || job.inspectorId !== userId) throw ApiError.notFound('Job not found');
  if (!job.baselineReport) throw ApiError.notFound('This job has no original report');
  return inspectorView(job.baselineReport);
}

/** For the review page and the report: the caller has already been checked as allowed to open this inspection. With the uploaded PDF itself. */
async function forViewer(inspectionId: string) {
  const job = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { baselineReport: true } });
  if (!job?.baselineReport) throw ApiError.notFound('This inspection has no original report');
  return { ...inspectorView(job.baselineReport), pdfUrl: signMediaLinks({ url: job.baselineReport.pdfUrl }, 24 * 60).url };
}

export const postDilapidationService = { uploadPdf, replacePdf, fromInspection, fromReport, list, preparing, get, update, remove, createJob, forInspector, forViewer };
