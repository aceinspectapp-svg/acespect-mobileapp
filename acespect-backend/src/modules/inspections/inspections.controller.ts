import { prisma } from '../../lib/prisma';
import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { ApiError } from '../../utils/ApiError';
import { inspectionsService, receiptFor, referencedPhotoIds, missingPhotoIds } from './inspections.service';
import { alertAdmins } from '../../lib/submissionAlerts';
import { signMediaLinks } from '../../lib/mediaLinks';
import { generateInspectionReportPdf } from '../../lib/reportPdf';
import { generateInspectionReportDocx } from '../../lib/reportDocx';
import { footerDate, personOf, startReportAs } from './reportStart';
import { prepareIsOn, prepareReport } from './reportPrepare';
import { recordSubmissionEvent } from '../../lib/submissionLog';
import { audit, firstWithin, flushPhotoBatches, notePhotoUpload } from '../../lib/auditTrail';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { forgetReportJob, getReportJob, jobStatus, type ReportFormat, type ReportJob } from '../../lib/reportJobs';
import { openStoredReport, storedReportBroke } from '../../lib/reportStore';
import { reportFileNameFor, reportKind, reportKindTitle } from '../../lib/reportKind';
import { canViewDetail } from '../web/assignment.rules';
import { discardDraft } from './discardDraft';
import { assertOwnDraft } from './holder';
import { assertStillThisPhone } from '../../middleware/auth';
import { draftStatesSchema } from './inspections.schemas';

/** A reviewer may open (and download the report of) an inspection that is theirs or unassigned, not one another reviewer holds. */
function assertReviewerMayOpen(user: { id: string; role: string }, inspection: { reviewerId: string | null; status: string }) {
  if (user.role === 'REVIEWER' && !canViewDetail(user, inspection)) throw new ApiError(403, 'This inspection is assigned to another reviewer', 'ASSIGNED_TO_OTHER');
}

const REPORT_MIME: Record<ReportFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

/**
 * One line per report download, once the file has been sent: reused (already made: here, or kept in the store) or new (made for this
 * request), and how long it took from asking for it to the last byte sent.
 */
function logDownload(job: ReportJob, bytes: number, res: Response): void {
  const sentFrom = Date.now();
  res.on('finish', () => {
    const now = Date.now();
    const asked = job.lastAsk?.at ?? sentFrom;
    const how = job.blobKey ? 'reused (stored)' : job.lastAsk?.ready ? 'reused' : `new (made in ${(((job.finishedAt ?? now) - job.createdAt) / 1000).toFixed(1)}s)`;
    console.log(`[report] download ${job.format} ${job.inspectionId}: ${how} · ${(bytes / 1048576).toFixed(1)} MB · ${((now - asked) / 1000).toFixed(1)}s from asking to the file sent (sending ${((now - sentFrom) / 1000).toFixed(1)}s)`);
  });
}

/** Starts the report job of one format for the person asking (reportStart.ts): a new one, the one being made, or the file already made. */
const startReportFor = (req: Request, id: string, inspection: Parameters<typeof startReportAs>[2], format: ReportFormat) => startReportAs(personOf(req), id, inspection, format);

/**
 * Every one of these is a step in mobile's local-draft -> queued -> uploaded
 * -> saved pipeline (see acespect-mobile's syncManager.ts) where "it never
 * showed up" has historically meant digging through a raw DB query to find
 * out what actually happened. Tagged `[submit]` in the console (grep-able
 * live via `railway logs`) AND persisted to SubmissionLogEntry (queryable
 * later from the admin dashboard's Troubleshooting page) -- the same event,
 * two destinations, so neither a live-tailing engineer nor an admin looking
 * back at yesterday's failed job is left without an answer.
 */
function logSubmit(
  event: 'received' | 'saved' | 'updated' | 'finalized' | 'photo_uploaded' | 'warning',
  ctx: { inspectorId?: string | null; inspectionId?: string | null; jobNo?: string | null },
  detail: Record<string, unknown>,
): void {
  // eslint-disable-next-line no-console
  console.log('[submit]', event, JSON.stringify({ ...ctx, ...detail }));
  void recordSubmissionEvent({ event, ...ctx, detail });
}

/** Thin HTTP layer for inspection submission + lookup. */

export const inspectionsController = {
  // Saves as a DRAFT the inspector still owns — review only starts at finalize.
  submit: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const body = req.body as { jobNo?: string; id?: string; sections?: { key?: string; answers?: unknown; photos?: unknown; damages?: unknown }[]; verifyPhotos?: boolean; ownerId?: string };
    assertOwnDraft(req.user.id, body.ownerId);
    // The completeness gate: an app build that asks for it is never given an inspection that points at photos the server does not hold. It is
    // told which ones, sends just those again, and submits again; nothing is stored in the meantime.
    if (body.verifyPhotos) {
      const missing = await missingPhotoIds(referencedPhotoIds(body.sections ?? []));
      if (missing.length > 0) {
        const message = `${missing.length} photo(s) in this inspection are not on the server yet.`;
        logSubmit('warning', { inspectorId: req.user.id, jobNo: body.jobNo }, { reason: 'photos_missing', message, missing: missing.length });
        await audit({ category: 'mobile', action: 'inspection.submit.refused', outcome: 'failure', severity: 'warning', inspectionId: body.id ?? null, jobNo: body.jobNo ?? null, target: { type: 'Inspection', id: body.id ?? null, label: body.jobNo ?? null }, message, metadata: { reason: 'photos_missing', missing: missing.length } });
        throw new ApiError(409, message, 'PHOTOS_MISSING', { missing: missing.slice(0, 2000) });
      }
    }
    logSubmit(
      'received',
      { inspectorId: req.user.id, jobNo: body.jobNo },
      { draftId: body.id, sections: body.sections?.length ?? 0 },
    );
    await assertStillThisPhone(req.user);
    const { inspection, mode } = await inspectionsService.submit(req.user.id, req.body);
    await flushPhotoBatches(inspection.id); // the photo summary comes before the submit it belongs to
    logSubmit(
      'saved',
      { inspectorId: req.user.id, inspectionId: inspection.id, jobNo: inspection.jobNo },
      { status: inspection.status },
    );
    // Only Job Information arrived: the inspection's real sections and photos are not in this submission (a blank draft was sent, or the
    // full one is still waiting on the phone). The admin Troubleshoot page lists these.
    if (!(body.sections ?? []).some((s) => s.key && s.key !== 'job-info')) {
      logSubmit(
        'warning',
        { inspectorId: req.user.id, inspectionId: inspection.id, jobNo: inspection.jobNo },
        { reason: 'only_job_information', message: 'Only Job Information was received -- no sections or photos came with this submission.' },
      );
      void alertAdmins(`blank:${inspection.id}`, `Submission ${inspection.jobNo ?? ''} contains only Job Information`, ['No sections or photos came with this submission; the full inspection may still be waiting on the inspector\'s phone.'], { inspectorId: req.user.id, inspectionId: inspection.id, jobNo: inspection.jobNo });
    }
    // The receipt: what the server actually stored. The phone keeps its copy until this matches what it sent.
    const receipt = await receiptFor(inspection.id, referencedPhotoIds(body.sections ?? []));
    const expected = (req.body as { expected?: { sections: number; photos: number } }).expected;
    if (expected && (expected.sections !== receipt.sections || expected.photos !== receipt.photos)) {
      const message = `The phone sent ${expected.sections} section(s) and ${expected.photos} photo(s); the server stored ${receipt.sections} and ${receipt.photos}.`;
      logSubmit('warning', { inspectorId: req.user.id, inspectionId: inspection.id, jobNo: inspection.jobNo }, { reason: 'receipt_mismatch', message });
      void alertAdmins(`mismatch:${inspection.id}`, `Submission ${inspection.jobNo ?? ''} arrived incomplete`, [message], { inspectorId: req.user.id, inspectionId: inspection.id, jobNo: inspection.jobNo });
    }
    const onlyJobInfo = !(body.sections ?? []).some((s) => s.key && s.key !== 'job-info');
    const mismatch = !!expected && (expected.sections !== receipt.sections || expected.photos !== receipt.photos);
    await audit({
      category: 'mobile',
      action: mode === 'unchanged' ? 'inspection.submit.repeat' : 'inspection.submit',
      severity: mismatch || onlyJobInfo ? 'warning' : 'info',
      inspectionId: inspection.id,
      jobNo: inspection.jobNo,
      target: { type: 'Inspection', id: inspection.id, label: inspection.jobNo },
      before: mode === 'created' ? undefined : { status: 'DRAFT' },
      after: { status: inspection.status },
      message: mode === 'unchanged'
        ? 'The phone sent an inspection that had already arrived; nothing was changed'
        : `${receipt.sections} section(s) and ${receipt.photos} photo(s) stored${mismatch ? ' (does not match what the phone expected)' : ''}${onlyJobInfo ? ' (Job Information only)' : ''}`,
      metadata: { mode, receipt, expected: expected ?? null, draftId: body.id ?? null, sectionsSent: body.sections?.length ?? 0, onlyJobInfo, receiptMatches: !expected || !mismatch },
    });
    res.status(201).json({ inspectionId: inspection.id, status: inspection.status, receipt });
  }),

  // The phone saying why an attempt failed on its side (the server never saw that request): kept in the trail for the Troubleshoot page.
  clientError: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const b = req.body as { where?: unknown; message?: unknown; status?: unknown; code?: unknown; context?: unknown; level?: unknown };
    const where = String(b.where ?? '').slice(0, 60);
    const message = String(b.message ?? '').slice(0, 300);
    const context = b.context && typeof b.context === 'object' ? (b.context as Record<string, unknown>) : {};
    await recordSubmissionEvent({
      event: b.level === 'info' ? 'received' : 'failed',
      inspectorId: req.user.id,
      jobNo: typeof context.jobNo === 'string' ? context.jobNo.slice(0, 40) : null,
      statusCode: typeof b.status === 'number' ? b.status : null,
      message: b.level === 'info' ? `Phone: ${where}` : `Phone: ${where} failed: ${message}`,
      detail: { source: 'phone', where, code: typeof b.code === 'string' ? b.code.slice(0, 40) : undefined, context: JSON.parse(JSON.stringify(context).slice(0, 1000) || '{}') },
    });
    await audit({
      category: 'mobile',
      action: b.level === 'info' ? 'app.step' : 'app.problem',
      outcome: b.level === 'info' ? 'success' : 'failure',
      severity: b.level === 'info' ? 'info' : 'warning',
      source: 'mobile',
      jobNo: typeof context.jobNo === 'string' ? context.jobNo.slice(0, 40) : null,
      message: b.level === 'info' ? where : `${where}: ${message}`,
      metadata: { where, status: typeof b.status === 'number' ? b.status : undefined, code: typeof b.code === 'string' ? b.code.slice(0, 40) : undefined, context },
    });
    res.status(204).end();
  }),

  // Saves one section while the inspector is still working (see inspectionsService.syncSection).
  syncSection: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    assertOwnDraft(req.user.id, (req.body as { ownerId?: unknown }).ownerId);
    // Signed out a moment ago by a sign-in on another phone: nothing more from this one (requireAuth's answer can be 20 s old).
    await assertStillThisPhone(req.user);
    const result = await inspectionsService.syncSection(req.user.id, id, req.body);
    res.status(200).json(result);
  }),

  // The inspector discarded an unfinished inspection on the phone: its server copy goes too, when it is only the phone's (discardDraft.ts).
  discard: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    assertOwnDraft(req.user.id, (req.body as { ownerId?: unknown } | undefined)?.ownerId);
    await assertStillThisPhone(req.user);
    const b = (req.body ?? {}) as { baseSaveNumber?: unknown; deviceId?: unknown };
    const stamp = {
      ...(typeof b.baseSaveNumber === 'number' && Number.isInteger(b.baseSaveNumber) && b.baseSaveNumber >= 0 ? { baseSaveNumber: b.baseSaveNumber } : {}),
      ...(typeof b.deviceId === 'string' && b.deviceId ? { deviceId: b.deviceId.slice(0, 80) } : {}),
    };
    res.status(200).json(await discardDraft(req.user.id, id, stamp));
  }),

  update: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const inspection = await inspectionsService.update(id, req.user.id, req.body);
    logSubmit(
      'updated',
      { inspectorId: req.user.id, inspectionId: inspection.id, jobNo: inspection.jobNo },
      { status: inspection.status },
    );
    res.status(200).json({ inspectionId: inspection.id, status: inspection.status });
  }),

  // Point of no return: assigns a reviewer and enqueues the async review.
  finalize: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    await assertStillThisPhone(req.user);
    const { inspection, reviewJob } = await inspectionsService.finalize(id, req.user.id);
    logSubmit(
      'finalized',
      { inspectorId: req.user.id, inspectionId: inspection.id, jobNo: inspection.jobNo },
      { reviewJobId: reviewJob.id, status: inspection.status },
    );
    await audit({
      category: 'web', action: 'inspection.finalize', inspectionId: inspection.id, jobNo: inspection.jobNo, target: { type: 'Inspection', id: inspection.id, label: inspection.jobNo },
      before: { status: 'DRAFT' }, after: { status: inspection.status, reviewerId: inspection.reviewerId }, message: 'Sent for review', metadata: { reviewJobId: reviewJob.id },
    });
    res.status(202).json({
      inspectionId: inspection.id,
      reviewJobId: reviewJob.id,
      status: inspection.status,
    });
  }),

  /** Inspections the reviewer sent back to this inspector to be corrected. */
  listReturned: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    res.status(200).json({ inspections: await inspectionsService.listReturned(req.user.id) });
  }),

  /** One returned inspection, in full, for the phone to carry on editing it. */
  getReturnedForEdit: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const inspection = await inspectionsService.getReturnedForEdit(id, req.user.id);
    await audit({ category: 'mobile', action: 'inspection.returned_opened', inspectionId: id, jobNo: inspection.jobNo, target: { type: 'Inspection', id, label: inspection.jobNo }, message: 'Returned inspection opened on the phone for changes', metadata: { sections: inspection.sections.length, photos: inspection.photoCount } });
    res.status(200).json({ inspection });
  }),

  /** The inspector's unfinished inspections on the server, for "On another device" on a phone that does not hold them. */
  listInProgress: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    res.status(200).json({ inspections: await inspectionsService.listInProgress(req.user.id) });
  }),

  /** One unfinished inspection, in full, for a phone to carry on with it (Continue). */
  getForContinue: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const inspection = await inspectionsService.getForContinue(id, req.user.id);
    await audit({ category: 'mobile', action: 'inspection.continued', inspectionId: id, jobNo: inspection.jobNo, target: { type: 'Inspection', id, label: inspection.jobNo }, message: 'Unfinished inspection opened on another phone to carry on', metadata: { sections: inspection.sections.length, photos: inspection.photoCount, saveNumber: inspection.saveNumber, photosStillToCome: inspection.pendingPhotos } });
    res.status(200).json({ inspection });
  }),

  /** How each of the phone's unfinished inspections stands on the server (asked after signing in). */
  draftStates: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const parsed = draftStatesSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw ApiError.badRequest('ids must be a list of inspection ids');
    res.status(200).json({ states: await inspectionsService.draftStates(req.user.id, parsed.data.ids, parsed.data.deviceId) });
  }),

  listAssigned: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const jobs = await inspectionsService.listAssigned(req.user.id);
    res.status(200).json({ jobs });
  }),

  getBaselineSections: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const sections = await inspectionsService.getBaselineSections(id, req.user.id);
    res.status(200).json({ sections });
  }),

  getById: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const inspection = await inspectionsService.getById(id);
    assertReviewerMayOpen(req.user, inspection);
    if (firstWithin(`view:${req.user.id}:${id}`, 10 * 60_000)) {
      await audit({ category: 'web', action: 'inspection.view', inspectionId: id, jobNo: inspection.jobNo, target: { type: 'Inspection', id, label: inspection.jobNo } });
    }
    res.status(200).json({ inspection });
  }),

  // The report (PDF or Word) made in the background (lib/reportJobs.ts): this starts it -- or joins the one already being made -- and
  // answers at once with the job. The web app then asks GET .../report-jobs/:jobId until it is done and downloads .../file.
  createReportJob: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const format = req.body?.format;
    if (format !== 'pdf' && format !== 'docx') throw ApiError.badRequest('format must be "pdf" or "docx"');
    const inspection = await inspectionsService.getById(id);
    assertReviewerMayOpen(req.user, inspection);
    const { job, joined, reused } = await startReportFor(req, id, inspection, format);
    // For the download log: when this download was asked for, and whether its file was already made.
    job.lastAsk = { at: Date.now(), ready: job.state === 'done' };
    res.status(joined ? 200 : 202).json({ job: jobStatus(job, { reused }) });
  }),

  // Has both files made in the background as soon as the report page opens, so the download that follows is immediate (or at least
  // already under way): the job a download then asks for is the same one, joined while it runs or handed out once done, as long as the
  // inspection has not changed meanwhile (reportJobs.ts). Word first (the file the office finishes and uploads), then the PDF, one at a
  // time, each waiting while the server is busy with other reports, so a person's own download is never put behind it (reportPrepare.ts,
  // which also makes them once the review is finished). REPORT_PREPARE=off turns it off (the downloads then make their files when asked).
  prepareReportJobs: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const inspection = await inspectionsService.getById(id);
    assertReviewerMayOpen(req.user, inspection);
    if (!prepareIsOn()) {
      res.status(200).json({ prepared: false, reason: 'off' });
      return;
    }
    prepareReport(id, personOf(req), 'report page', 0);
    res.status(202).json({ prepared: true });
  }),

  getReportJob: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id, jobId } = req.params;
    if (!id || !jobId) throw ApiError.badRequest('Inspection id and job id are required');
    const inspection = await inspectionsService.getById(id);
    assertReviewerMayOpen(req.user, inspection);
    const job = getReportJob(id, jobId);
    if (!job) throw new ApiError(404, 'This report is no longer being prepared (the server may have restarted). Please ask for it again.', 'REPORT_JOB_NOT_FOUND');
    res.status(200).json({ job: jobStatus(job) });
  }),

  downloadReportJob: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id, jobId } = req.params;
    if (!id || !jobId) throw ApiError.badRequest('Inspection id and job id are required');
    const inspection = await inspectionsService.getById(id);
    assertReviewerMayOpen(req.user, inspection);
    const job = getReportJob(id, jobId);
    if (!job) throw new ApiError(404, 'This report is no longer available (it is kept for 30 minutes). Please ask for it again.', 'REPORT_JOB_NOT_FOUND');
    if (job.state === 'failed' && job.error) throw new ApiError(job.error.status, job.error.message, job.error.code);
    if (job.state !== 'done' || !(job.path || job.blobKey)) throw new ApiError(409, 'The report is still being prepared.', 'REPORT_NOT_READY');
    if (job.outdated) throw new ApiError(409, 'The inspection changed while this report was being made. Please download it again.', 'REPORT_OUTDATED');
    // A file kept in the report store (reportStore.ts) is streamed from there; one that cannot be read is made again on the next request.
    const stored = job.blobKey ? await openStoredReport(job.blobKey) : null;
    if (job.blobKey && !stored) {
      forgetReportJob(job.id);
      throw new ApiError(409, 'The stored report could not be read. Please download it again.', 'REPORT_STORE_FAILED');
    }
    const bytes = stored?.length ?? job.bytes ?? 0;
    res.setHeader('Content-Type', REPORT_MIME[job.format]);
    res.setHeader('Content-Disposition', `attachment; filename="${job.fileName}"`);
    res.setHeader('Content-Length', String(bytes));
    res.setHeader('Cache-Control', 'private, no-store');
    await audit({ category: 'web', action: 'report.download', inspectionId: id, jobNo: inspection.jobNo, target: { type: 'Report', id, label: job.fileName }, message: `${job.format === 'pdf' ? 'PDF' : 'Word'} report downloaded`, metadata: { format: job.format, bytes, sha256: job.sha256, kind: job.meta.kind, background: true, ...(job.blobKey ? { stored: true } : {}) } });
    logDownload(job, bytes, res);
    const source = stored ? stored.stream : createReadStream(job.path!);
    source.on('error', () => {
      if (job.blobKey) {
        storedReportBroke(job.blobKey);
        forgetReportJob(job.id);
      }
      res.destroy();
    });
    source.pipe(res);
  }),

  // Renders the same `/report/:id` page a reviewer already sees into a real
  // PDF file -- see lib/reportPdf.ts for why this reuses that page rather
  // than a second, PDF-specific layout.
  downloadReportPdf: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const authHeader = req.headers.authorization ?? '';
    const token = authHeader.slice('Bearer '.length).trim();

    const inspection = await inspectionsService.getById(id);
    assertReviewerMayOpen(req.user, inspection);
    const kind = reportKind(inspection.inspectionType, inspection.propertyType, inspection.baselineReportId);
    const pdf = await generateInspectionReportPdf(id, token, {
      clientName: await inspectionsService.reportClientName(id, inspection.client),
      jobNo: await inspectionsService.reportJobNo(id, inspection.jobNo),
      inspectionDate: footerDate(inspection.date),
    });

    const fileName = reportFileNameFor(inspection.jobNo || id, kind, 'pdf');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    await audit({ category: 'web', action: 'report.download', inspectionId: id, jobNo: inspection.jobNo, target: { type: 'Report', id, label: fileName }, message: 'PDF report downloaded', metadata: { format: 'pdf', bytes: pdf.length, sha256: createHash('sha256').update(pdf).digest('hex'), kind } });
    res.send(pdf);
  }),

  // The same report as an editable Word file -- built from the same `/report/:id` page the PDF is printed from (lib/reportDocx.ts).
  downloadReportDocx: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const authHeader = req.headers.authorization ?? '';
    const token = authHeader.slice('Bearer '.length).trim();

    const inspection = await inspectionsService.getById(id);
    assertReviewerMayOpen(req.user, inspection);
    const kind = reportKind(inspection.inspectionType, inspection.propertyType, inspection.baselineReportId);
    const reportJobNo = await inspectionsService.reportJobNo(id, inspection.jobNo);
    const docx = await generateInspectionReportDocx(id, token, {
      clientName: await inspectionsService.reportClientName(id, inspection.client),
      jobNo: reportJobNo,
      title: `${reportKindTitle(kind)} Report ${reportJobNo}`.trim(),
      inspectionDate: footerDate(inspection.date),
    });

    const fileName = reportFileNameFor(inspection.jobNo || id, kind, 'docx');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    await audit({ category: 'web', action: 'report.download', inspectionId: id, jobNo: inspection.jobNo, target: { type: 'Report', id, label: fileName }, message: 'Word report downloaded', metadata: { format: 'docx', bytes: docx.length, sha256: createHash('sha256').update(docx).digest('hex'), kind } });
    res.send(docx);
  }),

  // multipart/form-data with a "photo" file, plus optional "inspectionId"/
  // "sectionKey" text fields (mobile always sends them; a caller with no
  // section context, e.g. an ad-hoc upload, can omit them for a flat,
  // ungrouped upload) → { id, storageKey, url }.
  uploadPhoto: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const file = req.file;
    if (!file) throw ApiError.badRequest('No photo file (field name must be "photo")');
    const inspectionId = typeof req.body.inspectionId === 'string' ? req.body.inspectionId : undefined;
    const sectionKey = typeof req.body.sectionKey === 'string' ? req.body.sectionKey : undefined;
    // The job number lets the server put the photo straight into its batch/job folder in Egnyte; the photo id (a uuid the phone
    // makes up from the photo) makes a repeated upload return the stored copy instead of saving a second one.
    const jobNo = typeof req.body.jobNo === 'string' ? req.body.jobNo : undefined;
    const photoId = typeof req.body.photoId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.body.photoId) ? req.body.photoId.toLowerCase() : undefined;
    const n = Number(req.body.photoNumber);
    const photoNumber = Number.isInteger(n) && n >= 1 && n <= 99999 ? n : undefined;
    const result = await inspectionsService.uploadPhoto(
      file.buffer,
      file.mimetype,
      file.originalname,
      inspectionId,
      sectionKey,
      jobNo,
      photoId,
      photoNumber,
    );
    logSubmit(
      'photo_uploaded',
      { inspectorId: req.user.id, inspectionId },
      { sectionKey, bytes: file.buffer.length, photoId: result.id, ...(jobNo ? { jobNo } : {}) },
    );
    // A photo a reviewer adds from the review portal is marked as theirs: only those can be deleted outright later (an inspector's photo can only be left out of the report).
    if (req.user.role === 'REVIEWER' || req.user.role === 'ADMIN') {
      await prisma.photo.update({ where: { id: result.id }, data: { addedById: req.user.id } }).catch(() => undefined);
    }
    if (inspectionId) notePhotoUpload({ req, inspectionId, jobNo, photoId: result.id, photoNumber, sectionKey, bytes: file.buffer.length });
    // `url` is the plain link to store; `signedUrl` is the same photo as an expiring link to show straight away.
    res.status(201).json({ ...result, signedUrl: signMediaLinks(result.url) });
  }),
};
