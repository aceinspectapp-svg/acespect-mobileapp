import { prisma } from '../../lib/prisma';

/**
 * An inspection the office made (web/officeInspection.service.ts) is opened by its inspector for the first time, on the phone or on the
 * website: from now on it is theirs, and the office can no longer change or cancel it. Called BEFORE it is read for them, so what they get
 * is what it stays: a change the office is making at that moment is finished first, and any later one is refused. Any other inspection, or
 * another person looking at it, is left as it is.
 *
 * Its photo folder is placed now, not when the office makes it, so a job that is cancelled leaves no empty folder behind.
 */
export async function markOpened(id: string, userId: string): Promise<void> {
  const { count } = await prisma.inspection.updateMany({ where: { id, inspectorId: userId, status: 'DRAFT', preparedById: { not: null }, openedAt: null }, data: { openedAt: new Date() } });
  if (!count) return;
  const row = await prisma.inspection.findUnique({ where: { id }, select: { jobNo: true } });
  const { settleEgnyteFolder } = await import('./inspections.service');
  void settleEgnyteFolder(id, row?.jobNo); // never fails: a problem is recorded on the inspection for the office
}
