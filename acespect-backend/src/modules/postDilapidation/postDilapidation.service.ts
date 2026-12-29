import { deletedAmong, photoIdsIn, withoutPhotos } from '../../lib/photoDeletion';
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
 * Post-Dilapidation, office side: bring in the original report (an uploaded PDF, split automatically, or an inspection done in the app),
 * let the office check and correct the split, then create the job for an inspector. The inspector's phone reads the checked original
 * through `forInspector`.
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

/** Summary row for the office's list (no sections). */
function summary(r: { id: string; source: string; status: string; message: string | null; originalJobNo: string | null; originalDateText: string | null; originalInspector: string | null; client: string | null; address: string | null; pdfName: string | null; pageCount: number; photoCount: number; createdAt: Date; updatedAt: Date; checkedAt: Date | null; _count?: { inspections: number } }) {
  return {
    id: r.id, source: r.source, status: r.status, message: r.message, originalJobNo: r.originalJobNo, originalDateText: r.originalDateText,
    originalInspector: r.originalInspector, client: r.client, address: r.address, pdfName: r.pdfName, pageCount: r.pageCount, photoCount: r.photoCount,
    createdAt: r.createdAt, updatedAt: r.updatedAt, checkedAt: r.checkedAt, jobCount: r._count?.inspections ?? 0,
  };
}

// ─────────────────────────────── Bringing the original in ───────────────────────────────

/** Splits run here, one at a time per server, so a big report never competes with itself. */
let splitting: Promise<unknown> = Promise.resolve();

async function uploadPdf(file: { buffer: Buffer; originalname: string; mimetype: string }, actor: Actor) {
  if (!/pdf/i.test(file.mimetype) && !/\.pdf$/i.test(file.originalname)) throw ApiError.badRequest('Please upload the original report as a PDF');
  if (file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw ApiError.badRequest('This file is not a readable PDF');
  const row = await prisma.baselineReport.create({ data: { source: 'pdf', status: 'processing', pdfName: file.originalname.slice(0, 200), createdById: actor.id } });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.original_uploaded', target: { type: 'baseline_report', id: row.id }, message: `Original report uploaded for post-dilapidation: ${row.pdfName}` });
  // The split takes a little while (every photo is cut out and stored); the office's screen polls the status.
  splitting = splitting.then(() => processPdf(row.id, file.buffer)).catch(() => undefined);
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
        message: result.sections.length ? null : 'No sections were found in this PDF. It may be a scanned report or laid out differently; the sections can be added by hand.',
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
async function fromInspection(inspectionId: string, actor: Actor) {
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
      meta: toJson(earlier ? meta : ({ descriptionOverview: description?.reportText || undefined } satisfies BaselineMeta)), sections: toJson(sections), photoCount, createdById: actor.id,
    },
  });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.original_from_inspection', target: { type: 'baseline_report', id: row.id }, inspectionId: insp.id, message: `Inspection ${insp.jobNo ?? insp.id} used as a post-dilapidation original` });
  return summary(row);
}

// ─────────────────────────────── The office checks it ───────────────────────────────

/** A split cut short by a server restart never finishes: after half an hour it is shown as failed, so the office can upload again. */
const STALE_SPLIT_MS = 30 * 60_000;
async function failStaleSplits(): Promise<void> {
  await prisma.baselineReport.updateMany({
    where: { status: 'processing', updatedAt: { lt: new Date(Date.now() - STALE_SPLIT_MS) } },
    data: { status: 'failed', message: 'Splitting the PDF did not finish (the server restarted). Please upload it again.' },
  });
}

async function list() {
  await failStaleSplits();
  const rows = await prisma.baselineReport.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { _count: { select: { inspections: true } } } });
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
  if (!r) throw ApiError.notFound('Original report not found');
  // A photo deleted since (lib/photoDeletion.ts) is not shown or printed from the original either.
  const sections = withoutPhotos(r.sections as unknown as BaselineSection[], await deletedAmong(photoIdsIn(r.sections)));
  return signMediaLinks({ ...summary(r), owner: r.owner, pdfUrl: r.pdfUrl, sourceInspectionId: r.sourceInspectionId, meta: r.meta as BaselineMeta, sections, jobs: r.inspections });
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
  if (!r) throw ApiError.notFound('Original report not found');
  if (r.status === 'processing') throw ApiError.badRequest('This report is still being split; try again in a moment');
  const sections = input.sections ? cleanSections(input.sections) : undefined;
  const photoCount = sections?.reduce((n, s) => n + s.photos.length + s.paragraphs.reduce((m, p) => m + p.photos.length, 0), 0);
  if (input.checked && sections && sections.length === 0) throw ApiError.badRequest('There are no sections to send to the inspector');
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
    void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: input.checked ? 'post_dilapidation.original_checked' : 'post_dilapidation.original_reopened', target: { type: 'baseline_report', id: id }, message: input.checked ? 'Original report split checked by the office' : 'Original report split reopened for changes' });
  }
  return get(id);
}

async function remove(id: string, actor: Actor) {
  const r = await prisma.baselineReport.findUnique({ where: { id }, include: { _count: { select: { inspections: true } } } });
  if (!r) throw ApiError.notFound('Original report not found');
  if (r._count.inspections > 0) throw ApiError.badRequest('A post-dilapidation job already uses this original, so it cannot be deleted');
  await prisma.baselineReport.delete({ where: { id } });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.original_deleted', target: { type: 'baseline_report', id: id }, message: `Original report deleted (${r.originalJobNo ?? r.pdfName ?? id})` });
  return { deleted: true };
}

// ─────────────────────────────── The job ───────────────────────────────

export interface CreateJobInput {
  inspectorId: string;
  jobNo: string;
  propertyType?: string;
}

/** A new Dilapidation job, flagged post-dilapidation by its link to the original, waiting in the inspector's "Assigned jobs". */
async function createJob(id: string, input: CreateJobInput, actor: Actor) {
  const r = await prisma.baselineReport.findUnique({ where: { id } });
  if (!r) throw ApiError.notFound('Original report not found');
  if (r.status !== 'checked') throw ApiError.badRequest('Check the split and mark it as checked before creating the job');
  const inspector = await prisma.user.findUnique({ where: { id: input.inspectorId }, select: { id: true, role: true, isActive: true, name: true } });
  if (!inspector || inspector.role !== 'INSPECTOR') throw ApiError.badRequest('Choose an inspector');
  if (inspector.isActive === false) throw ApiError.badRequest('This inspector account is switched off');
  let propertyType = input.propertyType;
  if (!propertyType && r.sourceInspectionId) propertyType = (await prisma.inspection.findUnique({ where: { id: r.sourceInspectionId }, select: { propertyType: true } }))?.propertyType;
  const job = await prisma.inspection.create({
    data: {
      inspectorId: inspector.id,
      baselineReportId: r.id,
      inspectionType: 'Dilapidation',
      propertyType: propertyType || 'Commercial Properties',
      jobNo: input.jobNo.trim(),
      address: r.address,
      client: r.client,
      status: 'DRAFT',
    },
    select: { id: true, jobNo: true, status: true, createdAt: true },
  });
  void audit({ category: 'web', actor: { id: actor.id, role: actor.role }, action: 'post_dilapidation.job_created', target: { type: 'inspection', id: job.id }, inspectionId: job.id, message: `Post-dilapidation job ${job.jobNo} created from ${r.originalJobNo ?? 'the original report'} for ${inspector.name}` });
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

/** For the review page and the report: the caller has already been checked as allowed to open this inspection. */
async function forViewer(inspectionId: string) {
  const job = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { baselineReport: true } });
  if (!job?.baselineReport) throw ApiError.notFound('This inspection has no original report');
  return inspectorView(job.baselineReport);
}

export const postDilapidationService = { uploadPdf, fromInspection, list, get, update, remove, createJob, forInspector, forViewer };
