import { officeSave } from '../inspections/saveNumber';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit } from '../../lib/auditTrail';
import { sendMail } from '../../lib/mailer';
import { env } from '../../config/env';
import { isReportLocked } from '../../lib/reportLock';
import { sendPush } from '../qc/qc.notify';
import { Actor, returnDenial } from './assignment.rules';
export { storedRevisions } from './assignment.rules';

/**
 * Return to inspector: the inspection's reviewer (or an admin) sends a submitted inspection back to the inspector who did it, with a reason.
 * It becomes a DRAFT again -- the inspector can change it on the web dashboard or on the phone, exactly like before they sent it -- and its
 * reviewer is kept, so when the inspector sends it for review again it goes straight back to that reviewer.
 */

export const RETURN_REASON_MAX = 2000;

const DENIAL: Record<NonNullable<ReturnType<typeof returnDenial>>, [number, string]> = {
  NOT_REVIEWER: [403, 'Only a reviewer or an admin can return an inspection to its inspector.'],
  NOT_ASSIGNEE: [403, 'Only the reviewer this inspection is assigned to (or an admin) can return it to the inspector.'],
  NOT_SUBMITTED: [409, 'This inspection is already with the inspector.'],
  REPORT_LOCKED: [423, 'A final report has been uploaded for this inspection, so it can no longer be returned to the inspector.'],
};

const label = (i: { jobNo: string | null; address: string | null }) => [i.jobNo, i.address].filter(Boolean).join(' – ') || 'an inspection';

/** Sections the reviewer asked to be revised, with the reviewer's comment: what the inspector is told to fix. */
export async function revisionsOf(inspectionId: string): Promise<{ key: string; name: string; comment: string }[]> {
  const rows = await prisma.section.findMany({
    where: { inspectionId, reviewStatus: 'REVISION_REQUESTED' },
    orderBy: { order: 'asc' },
    select: { key: true, name: true, reviewComment: true },
  });
  return rows.map((r) => ({ key: r.key, name: r.name, comment: r.reviewComment ?? '' }));
}

export async function returnToInspector(inspectionId: string, actor: Actor, rawReason: string) {
  const reason = rawReason.trim();
  if (!reason) throw new ApiError(400, 'Say what the inspector needs to fix.', 'REASON_REQUIRED');
  if (reason.length > RETURN_REASON_MAX) throw new ApiError(400, `The reason is too long (at most ${RETURN_REASON_MAX} characters).`, 'REASON_TOO_LONG');

  const insp = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    select: { id: true, jobNo: true, address: true, status: true, reviewerId: true, inspectorId: true, returnCount: true, inspector: { select: { name: true, email: true, isActive: true } } },
  });
  if (!insp) throw ApiError.notFound('Inspection not found');
  const denial = returnDenial(actor, { ...insp, locked: await isReportLocked(inspectionId) });
  if (denial) throw new ApiError(DENIAL[denial][0], DENIAL[denial][1], denial);

  const now = new Date();
  const revisions = await revisionsOf(inspectionId);
  const result = await prisma.$transaction(async (tx) => {
    // Conditional on what was read: if it was returned (or reassigned) a moment ago by someone else, this one does nothing.
    const done = await tx.inspection.updateMany({
      where: { id: inspectionId, status: insp.status, reviewerId: insp.reviewerId },
      // Always to the inspector who did it (withInspectorId cleared), never to someone it was passed to before.
      data: { status: 'DRAFT', returnedAt: now, returnedById: actor.id, returnReason: reason, returnRevisions: revisions, returnCount: { increment: 1 }, withInspectorId: null, ...officeSave() },
    });
    if (done.count === 0) return null;
    // The round this return starts (returnCount after it), for the history panel and the "changed in round N" marks.
    await tx.inspectionHistory.create({ data: { inspectionId, round: insp.returnCount + 1, kind: 'RETURNED', actorId: actor.id, toUserId: insp.inspectorId, reason, changes: { revisions } as Prisma.InputJsonValue } });
    // A pending request to take it over no longer makes sense while it is with the inspector.
    await tx.inspectionTransferRequest.updateMany({ where: { inspectionId, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: now, decidedById: actor.id } });
    return done.count;
  });
  if (!result) throw new ApiError(409, 'This inspection changed a moment ago. Refresh and try again.', 'CHANGED');

  const by = await prisma.user.findUnique({ where: { id: actor.id }, select: { name: true, email: true } });
  const byName = by?.name ?? by?.email ?? 'Your reviewer';

  await audit({
    category: 'web', action: 'inspection.return_to_inspector', inspectionId, jobNo: insp.jobNo,
    target: { type: 'Inspection', id: inspectionId, label: insp.jobNo },
    before: { status: insp.status }, after: { status: 'DRAFT', reviewerId: insp.reviewerId },
    message: `Returned to the inspector: ${reason.slice(0, 300)}`,
    metadata: { reason, returnCount: insp.returnCount + 1, inspectorId: insp.inspectorId, revisionSections: revisions.map((r) => r.key) },
  });

  // Tell the inspector. Never fails the return: the dashboard and the phone list it either way.
  if (insp.inspector.isActive) {
    const lines = [
      `Hi ${insp.inspector.name ?? ''}`.trim() + ',',
      '',
      `${byName} has returned ${label(insp)} to you to be corrected.`,
      '',
      'Reason:',
      reason,
      ...(revisions.length ? ['', 'Sections to revise:', ...revisions.map((r) => `- ${r.name}${r.comment ? `: ${r.comment}` : ''}`)] : []),
      '',
      'Open it on your dashboard or in the app under "Returned to you", make the changes, then send it for review again. It goes back to the same reviewer.',
      ...(env.WEB_APP_URL ? ['', env.WEB_APP_URL] : []),
    ];
    await sendMail(insp.inspector.email, `[ACE SPECT] ${insp.jobNo ?? 'An inspection'} returned to you for changes`, lines.join('\n')).catch(() => undefined);
    await sendPush(insp.inspectorId, `${insp.jobNo ?? 'Inspection'} returned for changes`, reason.slice(0, 180), { type: 'inspection.returned', inspectionId }).catch(() => undefined);
  }
  return { inspectionId, status: 'DRAFT' as const, returnedAt: now.toISOString(), reason, revisions };
}

/**
 * The inspector sent a returned inspection for review again (inspectionsService.finalize did the status change and kept the reviewer):
 * tell that reviewer, and note it in the trail.
 */
export async function noteResubmitted(inspectionId: string): Promise<void> {
  const insp = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { jobNo: true, address: true, reviewer: { select: { name: true, email: true, isActive: true } }, inspector: { select: { name: true, email: true } } } });
  if (!insp?.reviewer?.isActive) return;
  const who = insp.inspector.name ?? insp.inspector.email;
  await sendMail(insp.reviewer.email, `[ACE SPECT] ${insp.jobNo ?? 'An inspection'} sent back for review`, [
    `Hi ${insp.reviewer.name ?? ''}`.trim() + ',',
    '',
    `${who} has corrected ${label(insp)} and sent it for review again. It is back in your review queue.`,
    ...(env.WEB_APP_URL ? ['', env.WEB_APP_URL] : []),
  ].join('\n')).catch(() => undefined);
}
