import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit } from '../../lib/auditTrail';
import { sendMail } from '../../lib/mailer';
import { env } from '../../config/env';
import { sendPush } from '../qc/qc.notify';
import { officeSave } from '../inspections/saveNumber';
import { queueReview, recordResubmission, sentForReview } from '../inspections/inspections.service';
import { Actor, moveToReviewDenial } from './assignment.rules';

/**
 * "Move to review": an admin sends an inspection for review in its inspector's place, as the server holds it now. For one that was returned,
 * and for one the inspector sent in from the phone: the phone's Submit uploads it but leaves it a draft, and only the inspector could send
 * it for review, on the website -- so one they never did was stuck. It does what the inspector sending it does (inspections.service.ts,
 * finalize): a returned one's round ends with the sections changed in it, and it goes to the reviewer it had, or waits unassigned. Whoever
 * had it is told, because anything they changed that never reached the server is not in it.
 */

const DENIAL: Record<NonNullable<ReturnType<typeof moveToReviewDenial>>, [number, string]> = {
  NOT_ADMIN: [403, 'Only an admin can move an inspection to review.'],
  NOT_SENT: [409, 'Its inspector is still doing this inspection: it has not been sent from the phone or for review yet.'],
  NOT_WITH_INSPECTOR: [409, 'This inspection is already in review.'],
};

export async function moveToReview(inspectionId: string, actor: Actor): Promise<void> {
  const insp = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    select: { jobNo: true, address: true, status: true, returnedAt: true, submittedFromPhoneAt: true, returnCount: true, inspectorId: true, withInspectorId: true, reviewer: { select: { id: true, name: true, email: true, isActive: true } } },
  });
  if (!insp) throw ApiError.notFound('Inspection not found');
  const denial = moveToReviewDenial(actor, insp);
  if (denial) throw new ApiError(DENIAL[denial][0], DENIAL[denial][1], denial);
  const holderId = insp.withInspectorId ?? insp.inspectorId;

  const moved = await prisma.$transaction(async (tx) => {
    // Conditional on what was read: if its inspector sent it (or it was handed to someone else) a moment ago, this one does nothing.
    const done = await tx.inspection.updateMany({
      where: { id: inspectionId, status: 'DRAFT', returnedAt: insp.returnedAt, withInspectorId: insp.withInspectorId },
      data: { ...sentForReview(!!insp.returnedAt), ...officeSave() },
    });
    if (done.count === 0) return null;
    // Only a return starts a round, so only a returned one has a round to end.
    const changes = insp.returnedAt ? await recordResubmission(tx, inspectionId, insp.returnCount, actor.id, holderId) : { changed: [], added: [], removed: [] };
    const { version } = await tx.inspection.findUniqueOrThrow({ where: { id: inspectionId }, select: { version: true } });
    return { version, changes };
  });
  if (!moved) throw new ApiError(409, 'This inspection changed a moment ago. Refresh and try again.', 'CHANGED');
  await queueReview({ id: inspectionId, version: moved.version });

  const people = await prisma.user.findMany({ where: { id: { in: [actor.id, holderId] } }, select: { id: true, name: true, email: true, isActive: true } });
  const holder = people.find((p) => p.id === holderId);
  const by = people.find((p) => p.id === actor.id);
  const byName = by?.name ?? by?.email ?? 'An admin';
  const holderName = holder?.name ?? holder?.email ?? 'the inspector';

  await audit({
    category: 'web', action: 'inspection.move_to_review', inspectionId, jobNo: insp.jobNo,
    target: { type: 'Inspection', id: inspectionId, label: insp.jobNo },
    before: { status: 'DRAFT', withInspectorId: insp.withInspectorId }, after: { status: 'SUBMITTED', withInspectorId: null },
    message: `Moved to review by an admin; ${insp.returnedAt ? `it had been returned to ${holderName}` : `${holderName} had sent it from the phone`}`,
    metadata: { round: insp.returnCount, fromInspectorId: holderId, reviewerId: insp.reviewer?.id ?? null, changed: moved.changes.changed.map((s) => s.key), added: moved.changes.added.map((s) => s.key), removed: moved.changes.removed.map((s) => s.key) },
  });

  // Tell the person who had it, and its reviewer. Never fails the move.
  const label = [insp.jobNo, insp.address].filter(Boolean).join(' – ') || 'an inspection';
  const link = env.WEB_APP_URL ? ['', env.WEB_APP_URL] : [];
  if (holder?.isActive) {
    await sendMail(holder.email, `[ACE SPECT] ${insp.jobNo ?? 'An inspection'} was moved to review by the office`, [
      `Hi ${holder.name ?? ''}`.trim() + ',',
      '',
      `${byName} has moved ${label} to review, so you do not need to send it. It can no longer be changed in the app or on the website.`,
      '',
      'It holds what had reached the server. If you changed something on your phone that was not saved yet, tell the office: it is not included.',
      ...link,
    ].join('\n')).catch(() => undefined);
    await sendPush(holderId, `${insp.jobNo ?? 'Inspection'} was moved to review`, 'The office took it back. Changes on your phone that were not saved yet are not included.', { type: 'inspection.moved_to_review', inspectionId }).catch(() => undefined);
  }
  if (insp.reviewer?.isActive && insp.reviewer.id !== actor.id) {
    await sendMail(insp.reviewer.email, `[ACE SPECT] ${insp.jobNo ?? 'An inspection'} is back in review`, [
      `Hi ${insp.reviewer.name ?? ''}`.trim() + ',',
      '',
      `${byName} has moved ${label} back to review: ${holderName} had not sent it back. It is in your review queue again.`,
      ...link,
    ].join('\n')).catch(() => undefined);
  }
}
