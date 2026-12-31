import { sectionHeadingsService } from './sectionHeadings.service';
import { prisma } from '../../lib/prisma';
import { Request, Response } from 'express';
import { asyncHandler } from '../../utils/asyncHandler';
import { ApiError } from '../../utils/ApiError';
import { webService } from './web.service';
import { postDilapidationService } from '../postDilapidation/postDilapidation.service';
import { signMediaLinks } from '../../lib/mediaLinks';
import { photoToolsService } from './photoTools.service';
import { deletedPhotosService } from './deletedPhotos.service';
import { audit, firstWithin } from '../../lib/auditTrail';
import { usersService } from './users.service';

function actorOf(req: Request) {
  if (!req.user) throw ApiError.unauthorized();
  return { id: req.user.id, role: req.user.role };
}
import { assignmentService } from './assignment.service';
import { returnToInspector } from './returnToInspector.service';
import { moveToReview } from './moveToReview.service';
import { sendTargets, sendTo } from './sendTo.service';
import { cancelOfficeInspection, changeOfficeInspection, createOfficeInspection } from './officeInspection.service';
import { prepareReport, prepareReportAfterSectionApproval } from '../inspections/reportPrepare';
import { personOf } from '../inspections/reportStart';

/** Runs `start` (a background report, reportPrepare.ts) after an approval; whatever goes wrong there stays there. */
function prepareAfterApproval(req: Request, start: () => void): void {
  try {
    start();
  } catch (e) {
    console.warn(`[report] prepare after approval (${req.originalUrl}): not started: ${e instanceof Error ? e.message : e}`);
  }
}

export const webController = {
  listInspections: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const q = req.query as Record<string, unknown>;
    const since = typeof q.since === 'string' ? new Date(q.since) : undefined;
    if (since && Number.isNaN(since.getTime())) throw ApiError.badRequest('since must be a date');
    const result = await webService.listInspections(req.user, {
      view: typeof q.view === 'string' ? q.view : undefined,
      limit: typeof q.limit === 'string' ? Number(q.limit) || undefined : undefined,
      cursor: typeof q.cursor === 'string' && /^[0-9a-f-]{36}$/i.test(q.cursor) ? q.cursor : undefined,
      since,
    });
    // The list is refreshed whenever a tab regains focus: one entry per person per ten minutes, not one per refresh.
    if (!since && firstWithin(`list:${req.user.id}`, 10 * 60_000)) {
      await audit({ category: 'web', action: 'inspections.list', message: 'Inspection list opened', metadata: { view: typeof q.view === 'string' ? q.view : 'full', count: result.inspections.length } });
    }
    res.status(200).json(result);
  }),

  /** The original report a post-dilapidation inspection is compared against, for anyone who may open the inspection. */
  originalReport: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const id = String(req.params.id ?? '');
    await webService.assertCanViewInspection(id, req.user);
    res.status(200).json({ original: await postDilapidationService.forViewer(id) });
  }),

  getInspection: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const inspection = await webService.getInspection(id, req.user);
    if (firstWithin(`view:${req.user.id}:${id}`, 10 * 60_000)) {
      await audit({ category: 'web', action: 'inspection.view', inspectionId: id, jobNo: inspection.jobNo, target: { type: 'Inspection', id, label: inspection.jobNo } });
    }
    res.status(200).json({ inspection });
  }),

  /** "New inspection": the office makes one and sends it to its inspector. */
  createOfficeInspection: asyncHandler(async (req: Request, res: Response) => {
    const id = await createOfficeInspection(req.body, actorOf(req));
    res.status(201).json({ inspection: await webService.getInspection(id, actorOf(req)) });
  }),
  changeOfficeInspection: asyncHandler(async (req: Request, res: Response) => {
    const id = String(req.params.id ?? '');
    await changeOfficeInspection(id, req.body, actorOf(req));
    res.status(200).json({ inspection: await webService.getInspection(id, actorOf(req)) });
  }),
  cancelOfficeInspection: asyncHandler(async (req: Request, res: Response) => {
    await cancelOfficeInspection(String(req.params.id ?? ''), actorOf(req));
    res.status(200).json({ cancelled: true });
  }),

  listUsers: asyncHandler(async (req: Request, res: Response) => {
    const users = await usersService.listUsers(req.user?.role ?? '');
    res.status(200).json({ users });
  }),

  createUser: asyncHandler(async (req: Request, res: Response) => {
    res.status(201).json(await usersService.createUser(req.body, actorOf(req)));
  }),
  changeUserRole: asyncHandler(async (req: Request, res: Response) => {
    res.status(200).json(await usersService.changeRole(String(req.params.id), req.body.role, req.body.reassignToId, actorOf(req)));
  }),
  deactivateUser: asyncHandler(async (req: Request, res: Response) => {
    res.status(200).json(await usersService.deactivate(String(req.params.id), req.body, actorOf(req)));
  }),
  setUserHouspectAccess: asyncHandler(async (req: Request, res: Response) => {
    res.status(200).json(await usersService.setHouspectAccess(String(req.params.id), req.body.enabled === true, actorOf(req)));
  }),
  reactivateUser: asyncHandler(async (req: Request, res: Response) => {
    res.status(200).json(await usersService.reactivate(String(req.params.id), actorOf(req)));
  }),
  resendUserInvitation: asyncHandler(async (req: Request, res: Response) => {
    res.status(200).json(await usersService.resendInvitation(String(req.params.id), actorOf(req)));
  }),
  sendUserPasswordReset: asyncHandler(async (req: Request, res: Response) => {
    res.status(200).json(await usersService.sendPasswordReset(String(req.params.id), actorOf(req)));
  }),
  cancelUserInvitation: asyncHandler(async (req: Request, res: Response) => {
    await usersService.cancelInvitation(String(req.params.id));
    res.status(204).send();
  }),

  updateUser: asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('User id is required');
    await webService.updateUser(id, req.body);
    res.status(200).json({ user: await usersService.getView(id) });
  }),

  updateSection: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Section id is required');
    const section = await webService.updateSection(id, req.body, req.user);
    res.status(200).json({ section });
    // Approved: if that finished the review, the report is made in the background (never holding up or failing this request).
    if (req.body?.reviewStatus === 'approved') prepareAfterApproval(req, () => prepareReportAfterSectionApproval(id, personOf(req)));
  }),

  optimizePhotos: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    res.status(200).json(await photoToolsService.optimizePhotos(id, req.body, req.user));
  }),

  deletePhotos: asyncHandler(async (req: Request, res: Response) => {
    res.status(200).json(await deletedPhotosService.remove(String(req.params.id), req.body.urls, actorOf(req), req.body.reason));
  }),

  deletedPhotos: asyncHandler(async (req: Request, res: Response) => {
    const photos = await deletedPhotosService.list(String(req.params.id), actorOf(req));
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json({ photos });
  }),

  restorePhotos: asyncHandler(async (req: Request, res: Response) => {
    res.status(200).json(await deletedPhotosService.restore(String(req.params.id), req.body.ids, actorOf(req)));
  }),

  photoInfo: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    res.status(200).json(signMediaLinks({ photos: await photoToolsService.photoInfo(req.body.ids) }));
  }),

  editPhoto: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Section id is required');
    res.status(200).json(await photoToolsService.editPhoto(id, req.body, req.user));
  }),

  revertPhoto: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Section id is required');
    res.status(200).json(await photoToolsService.revertPhoto(id, req.body, req.user));
  }),

  replacePhoto: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Section id is required');
    res.status(200).json(await photoToolsService.replacePhoto(id, req.body, req.user));
  }),

  deletePhoto: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Section id is required');
    res.status(200).json(await photoToolsService.deletePhoto(id, req.body, req.user));
  }),

  setSectionHeading: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    res.status(200).json({ inspection: await sectionHeadingsService.setHeading(id, req.body, req.user) });
  }),

  updateInspection: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const inspection = await webService.updateInspection(id, req.body, req.user);
    res.status(200).json({ inspection });
  }),

  submissionHealth: asyncHandler(async (_req: Request, res: Response) => {
    res.status(200).json(await webService.getSubmissionHealth());
  }),

  /** The reviewer (or an admin) sends the inspection back to its inspector to be corrected, with a reason. */
  sendTargets: asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    await webService.getInspection(id, actorOf(req)); // same visibility as the inspection
    res.json({ targets: await sendTargets(id) });
  }),

  sendTo: asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const body = (req.body ?? {}) as { userId?: unknown; reason?: unknown };
    if (typeof body.userId !== 'string' || !body.userId) throw new ApiError(400, 'Choose who to send it to.', 'TARGET_REQUIRED');
    const result = await sendTo(id, actorOf(req), body.userId, typeof body.reason === 'string' ? body.reason : '');
    // A reviewer who sent it to another reviewer can no longer open it: answer without the inspection then.
    const inspection = await webService.getInspection(id, actorOf(req)).catch(() => null);
    res.status(200).json({ ...result, inspection });
  }),

  history: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    res.json(await webService.getHistory(id, req.user));
  }),

  returnToInspector: asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const reason = typeof (req.body as { reason?: unknown })?.reason === 'string' ? (req.body as { reason: string }).reason : '';
    const result = await returnToInspector(id, actorOf(req), reason);
    res.status(200).json({ ...result, inspection: await webService.getInspection(id, actorOf(req)) });
  }),

  moveToReview: asyncHandler(async (req: Request, res: Response) => {
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    await moveToReview(id, actorOf(req));
    res.status(200).json({ inspection: await webService.getInspection(id, actorOf(req)) });
  }),

  approveAll: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    res.status(200).json({ inspection: await webService.approveAllSections(id, req.user) });
    prepareAfterApproval(req, () => prepareReport(id, personOf(req), 'approval'));
  }),

  mailStatus: asyncHandler(async (_req: Request, res: Response) => {
    const { mailStatus } = await import('../../lib/mailer');
    const { env } = await import('../../config/env');
    const recipients = env.ALERT_EMAILS.split(',').map((e) => e.trim()).filter(Boolean);
    res.status(200).json({ ...mailStatus(), recipients: recipients.length ? recipients : (await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { email: true } })).map((u) => u.email), customRecipients: recipients.length > 0 });
  }),

  /** Sends a test email to the signed-in admin so the setup can be checked from the portal. */
  mailTest: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { sendMail, verifyMail, lastMailError } = await import('../../lib/mailer');
    const me = await prisma.user.findUnique({ where: { id: req.user.id }, select: { email: true } });
    const problem = await verifyMail();
    if (problem) return void res.status(200).json({ result: 'FAILED', error: problem });
    const result = await sendMail(me!.email, '[ACE SPECT] Test email', 'This is a test email from the ACE SPECT server. If you can read it, email alerts are working.');
    await audit({ category: 'admin', action: 'admin.mail_test', outcome: result === 'FAILED' ? 'failure' : 'success', message: `Test email ${String(result).toLowerCase()}`, target: { type: 'Settings', id: 'mail' } });
    res.status(200).json({ result, to: me!.email, ...(result === 'FAILED' ? { error: lastMailError } : {}) });
  }),

  resolveEgnyte: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    const inspection = await webService.resolveEgnyte(id, req.user);
    res.status(200).json({ inspection });
  }),

  updateDamage: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Damage id is required');
    const damage = await webService.updateDamage(id, req.body, req.user);
    res.status(200).json({ damage });
  }),

  listSubmissionLogs: asyncHandler(async (req: Request, res: Response) => {
    if (req.user && firstWithin(`troubleshoot:${req.user.id}`, 10 * 60_000)) await audit({ category: 'admin', action: 'admin.troubleshoot.view', message: 'Troubleshoot page opened' });
    const q = req.query as Record<string, string | undefined>;
    const logs = await webService.listSubmissionLogs({
      event: q.event || undefined,
      inspectorId: q.inspectorId || undefined,
      jobNo: q.jobNo || undefined,
      since: q.since ? new Date(q.since) : undefined,
      limit: q.limit ? Number(q.limit) : undefined,
    });
    res.status(200).json({ logs });
  }),

  assignmentOverview: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    res.status(200).json(await assignmentService.overview(req.user));
  }),

  assignInspection: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    // No body, or no reviewerId: the caller takes it for themselves.
    const reviewerId = (req.body as { reviewerId?: string } | undefined)?.reviewerId ?? req.user.id;
    res.status(200).json(await assignmentService.assign(id, reviewerId, req.user));
  }),

  requestTransfer: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Inspection id is required');
    res.status(201).json({ request: await assignmentService.requestTransfer(id, req.user) });
  }),

  respondTransfer: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Request id is required');
    res.status(200).json(await assignmentService.respondToTransfer(id, (req.body as { accept: boolean }).accept, req.user));
  }),

  cancelTransfer: asyncHandler(async (req: Request, res: Response) => {
    if (!req.user) throw ApiError.unauthorized();
    const { id } = req.params;
    if (!id) throw ApiError.badRequest('Request id is required');
    res.status(200).json(await assignmentService.cancelTransfer(id, req.user));
  }),
};
