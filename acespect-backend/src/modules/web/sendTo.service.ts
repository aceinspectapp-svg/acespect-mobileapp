import { officeSave } from '../inspections/saveNumber';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit } from '../../lib/auditTrail';
import { isReportLocked } from '../../lib/reportLock';
import { Actor, returnDenial } from './assignment.rules';
import { RETURN_REASON_MAX, revisionsOf } from './returnToInspector.service';

/**
 * "Send to…": the inspection's reviewer (or an admin) passes a submitted inspection, with a reason, to
 *  - another INSPECTOR: it becomes a draft again held by them (withInspectorId) -- on their phone's Returned list and their web dashboard;
 *    they edit it and send it for review again, back to the same reviewer. A new round starts, exactly like "Return to inspector", and only
 *    the sections they change go back for review (modules/inspections/sectionMerge.ts). The inspector who did it stays the inspector of
 *    record (the report's cover) and sees it read-only meanwhile.
 *  - another REVIEWER: it is theirs at once (no acceptance step), with every approval kept; it stays in the same round. This is the
 *    holder giving it away; the transfer request (requestTransfer) is the other direction -- a reviewer asking the holder for it -- and any
 *    request still open on the inspection is cancelled, as a return does.
 * No email or push (the receiving person sees it in their list). Every send is in the inspection's history and the audit trail.
 */

const DENIAL: Record<NonNullable<ReturnType<typeof returnDenial>>, [number, string]> = {
  NOT_REVIEWER: [403, 'Only a reviewer or an admin can send an inspection to someone.'],
  NOT_ASSIGNEE: [403, 'Only the reviewer this inspection is assigned to (or an admin) can send it to someone.'],
  NOT_SUBMITTED: [409, 'This inspection is with an inspector at the moment.'],
  REPORT_LOCKED: [423, 'A final report has been uploaded for this inspection, so it can no longer be sent to anyone.'],
};

export interface SendTarget { id: string; name: string; role: 'inspector' | 'reviewer' }

/** Who it can be sent to: active inspectors (with Houspect) and reviewers, not the inspector who did it (that is "Return") nor its reviewer. */
export async function sendTargets(inspectionId: string): Promise<SendTarget[]> {
  const insp = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { inspectorId: true, reviewerId: true } });
  if (!insp) throw ApiError.notFound('Inspection not found');
  const users = await prisma.user.findMany({
    where: { isActive: true, OR: [{ role: 'INSPECTOR', houspectAccess: true }, { role: 'REVIEWER' }], id: { notIn: [insp.inspectorId, ...(insp.reviewerId ? [insp.reviewerId] : [])] } },
    select: { id: true, name: true, email: true, role: true },
  });
  return users
    .map((u) => ({ id: u.id, name: u.name ?? u.email, role: (u.role === 'INSPECTOR' ? 'inspector' : 'reviewer') as SendTarget['role'] }))
    .sort((a, b) => a.role.localeCompare(b.role) || a.name.localeCompare(b.name));
}

export async function sendTo(inspectionId: string, actor: Actor, targetId: string, rawReason: string) {
  const reason = rawReason.trim();
  if (!reason) throw new ApiError(400, 'Say why you are sending it.', 'REASON_REQUIRED');
  if (reason.length > RETURN_REASON_MAX) throw new ApiError(400, `The reason is too long (at most ${RETURN_REASON_MAX} characters).`, 'REASON_TOO_LONG');

  const insp = await prisma.inspection.findUnique({ where: { id: inspectionId }, select: { id: true, jobNo: true, status: true, reviewerId: true, inspectorId: true, returnCount: true } });
  if (!insp) throw ApiError.notFound('Inspection not found');
  const denial = returnDenial(actor, { ...insp, locked: await isReportLocked(inspectionId) });
  if (denial) throw new ApiError(DENIAL[denial][0], DENIAL[denial][1], denial);

  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true, name: true, email: true, role: true, isActive: true, houspectAccess: true } });
  if (!target || !target.isActive || !((target.role === 'INSPECTOR' && target.houspectAccess) || target.role === 'REVIEWER')) {
    throw new ApiError(400, 'Choose an active inspector or reviewer.', 'BAD_TARGET');
  }
  if (target.id === insp.inspectorId) throw new ApiError(400, 'That is the inspector who did it: use "Return to inspector".', 'USE_RETURN');
  if (target.id === insp.reviewerId) throw new ApiError(409, 'This inspection is already with that reviewer.', 'SAME_ASSIGNEE');
  const toName = target.name ?? target.email;
  const now = new Date();
  const toInspector = target.role === 'INSPECTOR';
  const revisions = toInspector ? await revisionsOf(inspectionId) : [];

  const done = await prisma.$transaction(async (tx) => {
    // Conditional on what was read: if it was returned, sent or reassigned a moment ago by someone else, this one does nothing.
    const where = { id: inspectionId, status: insp.status, reviewerId: insp.reviewerId };
    const changed = toInspector
      ? await tx.inspection.updateMany({ where, data: { status: 'DRAFT', returnedAt: now, returnedById: actor.id, returnReason: reason, returnRevisions: revisions, returnCount: { increment: 1 }, withInspectorId: target.id, ...officeSave() } })
      : await tx.inspection.updateMany({ where, data: { reviewerId: target.id } });
    if (changed.count === 0) return false;
    await tx.inspectionTransferRequest.updateMany({ where: { inspectionId, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: now, decidedById: actor.id } });
    await tx.inspectionHistory.create({
      data: {
        inspectionId, round: toInspector ? insp.returnCount + 1 : insp.returnCount, kind: toInspector ? 'SENT_TO_INSPECTOR' : 'SENT_TO_REVIEWER',
        actorId: actor.id, toUserId: target.id, reason,
        changes: (toInspector ? { revisions } : { fromReviewerId: insp.reviewerId }) as Prisma.InputJsonValue,
      },
    });
    return true;
  });
  if (!done) throw new ApiError(409, 'This inspection changed a moment ago. Refresh and try again.', 'CHANGED');

  await audit({
    category: 'web', action: toInspector ? 'inspection.send_to_inspector' : 'inspection.send_to_reviewer', inspectionId, jobNo: insp.jobNo,
    target: { type: 'Inspection', id: inspectionId, label: insp.jobNo },
    before: toInspector ? { status: insp.status } : { reviewerId: insp.reviewerId }, after: toInspector ? { status: 'DRAFT', withInspectorId: target.id } : { reviewerId: target.id },
    message: `Sent to ${toName} (${toInspector ? 'inspector' : 'reviewer'}): ${reason.slice(0, 300)}`,
    metadata: { reason, to: target.id, toRole: target.role, round: toInspector ? insp.returnCount + 1 : insp.returnCount, inspectorId: insp.inspectorId, fromReviewerId: insp.reviewerId },
  });
  return { inspectionId, to: { id: target.id, name: toName, role: toInspector ? 'inspector' : 'reviewer' }, status: toInspector ? ('DRAFT' as const) : insp.status };
}

/**
 * An inspector holding inspections passed to them is switched off, loses Houspect or becomes a reviewer / admin: each goes back to the
 * inspector who did it (still a draft, same round), with a history entry. Returns how many.
 */
export async function handBackSentInspections(userId: string, actor: Actor, why: string): Promise<number> {
  const held = await prisma.inspection.findMany({ where: { withInspectorId: userId, status: 'DRAFT' }, select: { id: true, jobNo: true, inspectorId: true, returnCount: true } });
  for (const i of held) {
    const moved = await prisma.$transaction(async (tx) => {
      const r = await tx.inspection.updateMany({ where: { id: i.id, withInspectorId: userId, status: 'DRAFT' }, data: { withInspectorId: null, ...officeSave() } });
      if (r.count) await tx.inspectionHistory.create({ data: { inspectionId: i.id, round: i.returnCount, kind: 'HANDED_BACK', actorId: actor.id, toUserId: i.inspectorId, reason: why, changes: { fromInspectorId: userId } } });
      return r.count;
    });
    if (moved) {
      await audit({
        category: 'admin', action: 'inspection.handed_back', inspectionId: i.id, jobNo: i.jobNo, target: { type: 'Inspection', id: i.id, label: i.jobNo },
        before: { withInspectorId: userId }, after: { withInspectorId: null }, message: `Handed back to the inspector who did it: ${why}`,
      });
    }
  }
  return held.length;
}
