import { randomUUID } from 'crypto';
import type { Prisma, PreviousStageReport } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { uploadDocument, uploadPhoto } from '../../lib/storage';
import { signMediaLinks, stripMediaSignatures } from '../../lib/mediaLinks';
import { audit } from '../../lib/auditTrail';
import { ApiError } from '../../utils/ApiError';
import { readDocx } from './readDocx';
import { readPdf } from './readPdf';
import { extractReport } from './extract';
import { splitClientIssues } from './clientIssues';
import {
  PREVIOUS_STAGE_TARGETS,
  type ClientIssue,
  type PrevItem,
  type PrevSource,
  type PreviousStageForInspector,
  type PreviousStageLookup,
  type PreviousStageTarget,
} from './types';

/**
 * Previous stage details (Construction Stage).
 *  Office: upload the previous stage's final report (Word or PDF) for the next stage and paste the client's issues; the report is read in
 *  the background (extract.ts); the office checks and corrects what was read, then marks it checked.
 *  Inspector: the first inspection of that stage to open Previous Defects (or Client List of Issues) is offered the checked report; once
 *  the inspector confirms the address it is linked to that inspection, and to no other.
 */

export type Actor = { id: string; role: string };

export const SCANNED_MESSAGE = "Can't read this file: it looks like a scan. Upload the Word file or a PDF saved from Word.";
const toJson = (v: unknown) => v as Prisma.InputJsonValue;
const isTarget = (s: unknown): s is PreviousStageTarget => typeof s === 'string' && (PREVIOUS_STAGE_TARGETS as readonly string[]).includes(s);

const folderOf = (id: string) => `previous-stage-reports-${id.slice(0, 8)}`;

/** The office's list row. */
function summary(r: PreviousStageReport) {
  const source = r.source as PrevSource;
  return {
    id: r.id, target: r.target, status: r.status, message: r.message, fileName: r.fileName, fileType: r.fileType, source,
    defectCount: (r.defects as unknown[]).length, noteCount: (r.notes as unknown[]).length, clientIssueCount: (r.clientIssues as unknown[]).length,
    photoCount: r.photoCount, version: r.version, linkedInspectionId: r.linkedInspectionId, linkedAt: r.linkedAt, checkedAt: r.checkedAt,
    createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
}

/** Reading runs here, one report at a time per server. */
let reading: Promise<unknown> = Promise.resolve();

/** A read cut short by a server restart never finishes: after half an hour it shows as failed, so the office can upload it again. */
async function failStale(): Promise<void> {
  await prisma.previousStageReport.updateMany({
    where: { status: 'processing', updatedAt: { lt: new Date(Date.now() - 30 * 60_000) } },
    data: { status: 'failed', message: 'Reading the report did not finish (the server restarted). Please upload it again.' },
  });
}

/** What kind of file it is, from its first bytes (the name alone is not trusted). */
export function fileKind(buf: Buffer, name: string): 'pdf' | 'docx' | 'doc' | null {
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (buf[0] === 0x50 && buf[1] === 0x4b) return /\.(pdf|doc)$/i.test(name) ? null : 'docx';
  if (buf[0] === 0xd0 && buf[1] === 0xcf) return 'doc';
  return null;
}

/**
 * The job the office has just made for this stage ("New inspection", web/officeInspection.service.ts), when the report is uploaded for it: it
 * is tied to that job at once, so its inspector is not asked "is this your job?". They get it once the office has checked it.
 */
async function jobFor(inspectionId: string, target: PreviousStageTarget): Promise<{ linkedInspectionId: string; linkedInspectorId: string; linkedAt: Date }> {
  const job = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { status: true, preparedById: true, inspectorId: true, sections: { where: { key: 'job-info' }, select: { answers: true } } } });
  if (!job || !job.preparedById || job.status !== 'DRAFT') throw ApiError.badRequest('The report can only be added to an inspection the office has just made');
  if ((job.sections[0]?.answers as { constructionStage?: unknown } | null | undefined)?.constructionStage !== target) throw ApiError.badRequest('That inspection is for another construction stage');
  if (await prisma.previousStageReport.findUnique({ where: { linkedInspectionId: inspectionId }, select: { id: true } })) throw ApiError.conflict('This inspection already has previous stage details');
  return { linkedInspectionId: inspectionId, linkedInspectorId: job.inspectorId, linkedAt: new Date() };
}

async function create(input: { target: string; clientText?: string; inspectionId?: string }, file: { buffer: Buffer; originalname: string } | undefined, actor: Actor) {
  if (!isTarget(input.target)) throw ApiError.badRequest('Choose the construction stage this report is for');
  const clientText = (input.clientText ?? '').trim();
  if (!file && !clientText) throw ApiError.badRequest("Upload the previous stage's report, or paste the client's issues");
  if (file && input.target === 'pre_pour') throw ApiError.badRequest('Pre-Pour is the first stage: only the client issues can be entered for it');
  let kind: 'pdf' | 'docx' | null = null;
  if (file) {
    const k = fileKind(file.buffer, file.originalname);
    if (k === 'doc') throw ApiError.badRequest('This is an old Word (.doc) file. Save it as a Word (.docx) file or a PDF and upload that.');
    if (!k) throw ApiError.badRequest('Upload the report as a Word (.docx) file or a PDF');
    kind = k;
  }
  const link = input.inspectionId ? await jobFor(input.inspectionId, input.target) : {};
  const row = await prisma.previousStageReport.create({
    data: {
      ...link,
      target: input.target,
      status: file ? 'processing' : 'draft',
      fileName: file ? file.originalname.slice(0, 200) : null,
      fileType: kind,
      clientText,
      clientIssues: toJson(splitClientIssues(clientText)),
      createdById: actor.id,
    },
  });
  void audit({ category: 'web', actor, action: 'previous_stage.uploaded', target: { type: 'previous_stage_report', id: row.id }, ...(input.inspectionId ? { inspectionId: input.inspectionId } : {}), message: `Previous stage details added for ${input.target}${file ? `: ${row.fileName}` : ' (client issues only)'}` });
  if (file && kind) reading = reading.then(() => readReport(row.id, file.buffer, kind!)).catch(() => undefined);
  return summary(row);
}

/** Reads the uploaded report (in the background) and stores what it found as a draft for the office to check. */
export async function readReport(id: string, buf: Buffer, kind: 'pdf' | 'docx'): Promise<void> {
  try {
    const stored = await uploadDocument(buf, kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', kind, 'previous-stage-report', undefined, folderOf(id));
    let blocks;
    let footer = '';
    if (kind === 'pdf') {
      const r = await readPdf(buf);
      if (r.scanned) {
        await prisma.previousStageReport.update({ where: { id }, data: { status: 'failed', message: SCANNED_MESSAGE, fileUrl: stored.url } });
        return;
      }
      blocks = r.blocks;
      footer = r.footer;
    } else {
      const r = await readDocx(buf);
      blocks = r.blocks;
      footer = r.footer;
      const letters = blocks.reduce((n, b) => n + (b.k === 'p' ? b.runs.map((x) => x.t).join('').replace(/[^A-Za-z]/g, '').length : 0), 0);
      if (letters < 200) {
        await prisma.previousStageReport.update({ where: { id }, data: { status: 'failed', message: SCANNED_MESSAGE, fileUrl: stored.url } });
        return;
      }
    }
    const result = await extractReport(blocks, footer, async (jpeg) => {
      const p = await uploadPhoto(jpeg, 'image/jpeg', 'jpg', undefined, undefined, undefined, folderOf(id));
      return { id: p.id, url: p.url };
    });
    const found = result.defects.length + result.notes.length;
    await prisma.previousStageReport.update({
      where: { id },
      data: {
        status: 'draft',
        fileUrl: stored.url,
        message: found ? null : 'No defects or notes were found in this report. It may be laid out differently: add them by hand, or check that this is the right file.',
        source: toJson(result.source),
        defects: toJson(result.defects),
        notes: toJson(result.notes),
        readInfo: toJson({ closedCarried: result.closedCarried, standardNotes: result.standardNotes }),
        photoCount: result.photoCount,
      },
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`[previous-stage] could not read report ${id}`, err);
    await prisma.previousStageReport.update({ where: { id }, data: { status: 'failed', message: `The file could not be read: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500) } }).catch(() => undefined);
  }
}

async function list() {
  await failStale();
  const rows = await prisma.previousStageReport.findMany({ orderBy: { createdAt: 'desc' }, take: 300 });
  const linked = rows.map((r) => r.linkedInspectionId).filter((x): x is string => !!x);
  const jobs = linked.length ? await prisma.inspection.findMany({ where: { id: { in: linked } }, select: { id: true, jobNo: true, address: true, inspector: { select: { name: true } } } }) : [];
  const jobOf = new Map(jobs.map((j) => [j.id, { jobNo: j.jobNo, address: j.address, inspector: j.inspector?.name ?? null }]));
  return rows.map((r) => ({ ...summary(r), linkedJob: r.linkedInspectionId ? jobOf.get(r.linkedInspectionId) ?? null : null }));
}

async function get(id: string) {
  await failStale();
  const r = await prisma.previousStageReport.findUnique({ where: { id } });
  if (!r) throw ApiError.notFound('Previous stage report not found');
  const job = r.linkedInspectionId ? await prisma.inspection.findUnique({ where: { id: r.linkedInspectionId }, select: { id: true, jobNo: true, address: true, status: true, inspector: { select: { name: true } } } }) : null;
  // Has the inspector started answering? (the office is warned before changing it)
  const started = r.linkedInspectionId ? await inspectorStarted(r.linkedInspectionId) : false;
  return signMediaLinks({
    ...summary(r), fileUrl: r.fileUrl, clientText: r.clientText, readInfo: r.readInfo,
    defects: r.defects as unknown as PrevItem[], notes: r.notes as unknown as PrevItem[], clientIssues: r.clientIssues as unknown as ClientIssue[],
    linkedJob: job ? { id: job.id, jobNo: job.jobNo, address: job.address, status: job.status, inspector: job.inspector?.name ?? null } : null,
    inspectorStarted: started,
  });
}

/** Has the inspector answered any previous-stage item yet (on the server's copy)? */
async function inspectorStarted(inspectionId: string): Promise<boolean> {
  const rows = await prisma.section.findMany({ where: { inspectionId, OR: [{ key: { endsWith: '_previous_defects' } }, { key: { endsWith: '_client_issues' } }] }, select: { answers: true } });
  return rows.some((s) => Object.keys((s.answers as Record<string, unknown> | null) ?? {}).some((k) => /^(prev|client)_.+_(still|status)$/.test(k)));
}

export interface PreviousStageUpdate {
  target?: string;
  source?: PrevSource;
  defects?: PrevItem[];
  notes?: PrevItem[];
  clientText?: string;
  clientIssues?: ClientIssue[];
  checked?: boolean;
}

/** Every item keeps an id (new ones get one), its photos as plain media links, and tidy text. */
function cleanItems(items: PrevItem[], kind: 'defect' | 'note'): PrevItem[] {
  return stripMediaSignatures(items)
    .map((i) => ({
      id: i.id || randomUUID(), kind, from: i.from === 'carried' ? 'carried' : 'report',
      ...(i.originalNo ? { originalNo: String(i.originalNo).trim() } : {}),
      ...(i.location?.trim() ? { location: i.location.trim() } : {}),
      text: (i.text ?? '').replace(/\s+/g, ' ').trim(),
      ...(i.priorUpdate?.trim() ? { priorUpdate: i.priorUpdate.trim() } : {}),
      photoRefs: (i.photoRefs ?? []).filter(Boolean),
      photos: (i.photos ?? []).filter((p) => p && typeof p.url === 'string'),
    } as PrevItem))
    .filter((i) => i.text);
}

async function update(id: string, input: PreviousStageUpdate, actor: Actor) {
  const r = await prisma.previousStageReport.findUnique({ where: { id } });
  if (!r) throw ApiError.notFound('Previous stage report not found');
  if (r.status === 'processing') throw ApiError.badRequest('The report is still being read');
  if (input.target !== undefined && !isTarget(input.target)) throw ApiError.badRequest('Choose the construction stage this report is for');
  if (input.target !== undefined && input.target !== r.target && r.linkedInspectionId) throw ApiError.badRequest('This report is already linked to an inspection: its stage cannot be changed');
  const changesContent = input.source !== undefined || input.defects !== undefined || input.notes !== undefined || input.clientIssues !== undefined || input.clientText !== undefined;
  const data: Prisma.PreviousStageReportUpdateInput = {};
  if (input.target !== undefined) data.target = input.target;
  if (input.source !== undefined) data.source = toJson(input.source);
  if (input.defects !== undefined) data.defects = toJson(cleanItems(input.defects, 'defect'));
  if (input.notes !== undefined) data.notes = toJson(cleanItems(input.notes, 'note'));
  if (input.clientText !== undefined) data.clientText = input.clientText;
  if (input.clientIssues !== undefined) data.clientIssues = toJson(input.clientIssues.map((c) => ({ id: c.id || randomUUID(), text: (c.text ?? '').replace(/\s+/g, ' ').trim() })).filter((c) => c.text));
  if (changesContent) data.version = { increment: 1 };
  if (input.checked !== undefined) {
    if (input.checked && r.status === 'failed' && !(input.defects?.length || input.notes?.length || input.clientIssues?.length || (r.defects as unknown[]).length || (r.clientIssues as unknown[]).length)) {
      throw ApiError.badRequest('Nothing to check: the file could not be read. Upload it again, or add the items by hand first');
    }
    data.status = input.checked ? 'checked' : 'draft';
    data.checkedAt = input.checked ? new Date() : null;
    data.checkedById = input.checked ? actor.id : null;
    if (input.checked) data.message = null;
  }
  await prisma.previousStageReport.update({ where: { id }, data });
  if (input.checked !== undefined) {
    void audit({ category: 'web', actor, action: input.checked ? 'previous_stage.checked' : 'previous_stage.reopened', target: { type: 'previous_stage_report', id }, message: input.checked ? 'Previous stage details checked by the office' : 'Previous stage details reopened for changes' });
  } else if (changesContent && r.linkedInspectionId) {
    void audit({ category: 'web', actor, action: 'previous_stage.updated_after_link', target: { type: 'previous_stage_report', id }, inspectionId: r.linkedInspectionId, message: 'Previous stage details changed after they were linked to an inspection' });
  }
  return get(id);
}

/** The client's issues split again from the pasted text (the office's "Split again"); nothing is saved. */
function split(text: string): ClientIssue[] {
  return splitClientIssues(text ?? '');
}

async function remove(id: string, actor: Actor) {
  const r = await prisma.previousStageReport.findUnique({ where: { id } });
  if (!r) throw ApiError.notFound('Previous stage report not found');
  await prisma.previousStageReport.delete({ where: { id } });
  void audit({ category: 'web', actor, action: 'previous_stage.deleted', target: { type: 'previous_stage_report', id }, ...(r.linkedInspectionId ? { inspectionId: r.linkedInspectionId } : {}), message: `Previous stage details deleted (${r.fileName ?? r.target})` });
  return { deleted: true };
}

/** The office takes the link back (linked to the wrong job): the report is offered again to the next inspection of its stage. */
async function unlink(id: string, actor: Actor) {
  const r = await prisma.previousStageReport.findUnique({ where: { id } });
  if (!r) throw ApiError.notFound('Previous stage report not found');
  if (!r.linkedInspectionId) return get(id);
  const declined = new Set((r.declinedBy as string[]) ?? []);
  declined.add(r.linkedInspectionId);
  await prisma.previousStageReport.update({ where: { id }, data: { linkedInspectionId: null, linkedInspectorId: null, linkedAt: null, declinedBy: toJson([...declined]), version: { increment: 1 } } });
  void audit({ category: 'web', actor, action: 'previous_stage.unlinked', target: { type: 'previous_stage_report', id }, inspectionId: r.linkedInspectionId, message: 'Previous stage details unlinked from the inspection by the office' });
  return get(id);
}

// ─────────────────────────────── The inspector's side ───────────────────────────────

function forInspector(r: PreviousStageReport): PreviousStageForInspector {
  return signMediaLinks(
    {
      id: r.id, version: r.version, target: r.target as PreviousStageTarget, source: r.source as PrevSource,
      defects: r.defects as unknown as PrevItem[], notes: r.notes as unknown as PrevItem[], clientIssues: r.clientIssues as unknown as ClientIssue[],
    },
    // Signed for a week: the phone keeps a copy for working with no signal.
    7 * 24 * 60,
  );
}

/** The inspection's own inspector (or, before the phone has saved anything to the server, any inspector: the phone's draft id is new). */
async function assertInspectorOf(inspectionId: string, userId: string): Promise<void> {
  const insp = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { inspectorId: true, withInspectorId: true } });
  if (insp && insp.inspectorId !== userId && insp.withInspectorId !== userId) throw ApiError.notFound('Inspection not found');
}

/** What the phone gets when the inspector opens Previous Defects / Client List of Issues: the linked report, one to offer, or none. */
async function lookup(inspectionId: string, stage: string, user: { id: string }): Promise<PreviousStageLookup> {
  if (!isTarget(stage)) throw ApiError.badRequest('Unknown construction stage');
  await assertInspectorOf(inspectionId, user.id);
  const linked = await prisma.previousStageReport.findUnique({ where: { linkedInspectionId: inspectionId } });
  if (linked) {
    if (linked.linkedInspectorId && linked.linkedInspectorId !== user.id) {
      const insp = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { inspectorId: true, withInspectorId: true } });
      if (!insp || (insp.inspectorId !== user.id && insp.withInspectorId !== user.id)) throw ApiError.notFound('Inspection not found');
    }
    // Reopened by the office for changes: the phone keeps its own copy until it is checked again.
    return linked.status === 'checked' ? { state: 'linked', report: forInspector(linked) } : { state: 'none' };
  }
  const offer = await nextOffer(stage, inspectionId);
  if (!offer) return { state: 'none' };
  const source = offer.source as PrevSource;
  return { state: 'offer', reportId: offer.id, address: source.address ?? null, source };
}

/** The oldest checked report of the stage no inspection has taken and this one has not said "No" to. */
async function nextOffer(stage: PreviousStageTarget, inspectionId: string): Promise<PreviousStageReport | null> {
  const rows = await prisma.previousStageReport.findMany({ where: { target: stage, status: 'checked', linkedInspectionId: null }, orderBy: { checkedAt: 'asc' }, take: 50 });
  return rows.find((r) => !((r.declinedBy as string[]) ?? []).includes(inspectionId)) ?? null;
}

/** "Is this your job?" Yes links the report to this inspection (if nobody took it a moment earlier); No leaves it for the next one. */
async function respond(inspectionId: string, reportId: string, accept: boolean, user: Actor): Promise<PreviousStageLookup> {
  await assertInspectorOf(inspectionId, user.id);
  const r = await prisma.previousStageReport.findUnique({ where: { id: reportId } });
  if (!r || r.status !== 'checked') throw ApiError.notFound('These previous stage details are no longer available');
  if (!accept) {
    const declined = new Set((r.declinedBy as string[]) ?? []);
    declined.add(inspectionId);
    await prisma.previousStageReport.update({ where: { id: reportId }, data: { declinedBy: toJson([...declined]) } });
    void audit({ category: 'mobile', actor: user, action: 'previous_stage.declined', target: { type: 'previous_stage_report', id: reportId }, inspectionId, message: 'Inspector answered "No, not my job" to the previous stage report' });
    return lookup(inspectionId, r.target, user);
  }
  const already = await prisma.previousStageReport.findUnique({ where: { linkedInspectionId: inspectionId } });
  if (already && already.id !== reportId) throw ApiError.conflict('This inspection already has previous stage details');
  const taken = await prisma.previousStageReport.updateMany({
    where: { id: reportId, status: 'checked', OR: [{ linkedInspectionId: null }, { linkedInspectionId: inspectionId }] },
    data: { linkedInspectionId: inspectionId, linkedInspectorId: user.id, linkedAt: new Date() },
  });
  if (!taken.count) throw ApiError.conflict('Another inspection has just taken these previous stage details');
  void audit({ category: 'mobile', actor: user, action: 'previous_stage.linked', target: { type: 'previous_stage_report', id: reportId }, inspectionId, message: 'Previous stage details linked to the inspection' });
  return lookup(inspectionId, r.target, user);
}

/** For the web editor and the review page: the report linked to the inspection (the caller may open the inspection). */
async function forViewer(inspectionId: string): Promise<PreviousStageForInspector | null> {
  const r = await prisma.previousStageReport.findUnique({ where: { linkedInspectionId: inspectionId } });
  return r && r.status === 'checked' ? forInspector(r) : null;
}

export const previousStageService = { create, list, get, update, split, remove, unlink, lookup, respond, forViewer };
