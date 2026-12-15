import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { ApiError } from '../../utils/ApiError';

/**
 * The save number: which copy of a draft a device is working on.
 *
 * Every save of a draft raises inspections.saveNumber by one (a phone section save, a web draft save, the final submit) and so does the
 * office taking it back or handing it over (a return, "Send to…"). A device sends the number its copy is based on with each save. If the
 * server holds a newer copy than that -- the inspector carried on on another phone or on the web -- the save is refused with
 * 409 STALE_COPY, so an old copy never overwrites newer work. The phone then keeps its copy read-only ("Older copy on this phone").
 *
 * A device resending a save whose answer it never received is the same device (`deviceId`, a phone's own install id), so that is not
 * mistaken for an old copy. A save that does not say which copy it is based on (an older app build) is not checked.
 */
export const STALE_COPY = 'STALE_COPY';

export const saveStampSchema = {
  baseSaveNumber: z.number().int().min(0).optional(),
  deviceId: z.string().trim().min(1).max(80).optional(),
};
export interface SaveStamp { baseSaveNumber?: number; deviceId?: string }

export interface SaveState { saveNumber: number; lastSavedDevice: string | null; lastSavedAt?: Date | null }

/** Is this save based on an older copy than the server holds (and not just this device's own save, resent)? */
export function isStaleCopy(current: SaveState, stamp: SaveStamp): boolean {
  if (stamp.baseSaveNumber === undefined) return false;
  if (stamp.baseSaveNumber >= current.saveNumber) return false;
  return !stamp.deviceId || current.lastSavedDevice !== stamp.deviceId;
}

export function staleCopyError(current: SaveState): ApiError {
  return new ApiError(409, 'This inspection was changed on another device since this copy was saved.', STALE_COPY, {
    saveNumber: current.saveNumber,
    lastSavedAt: current.lastSavedAt ? current.lastSavedAt.toISOString() : null,
    lastSavedFrom: savedFrom(current.lastSavedDevice),
  });
}

/** Where the last save came from, for "Last saved 10:42 on the web". */
export function savedFrom(device: string | null | undefined): 'phone' | 'web' | 'office' {
  if (!device) return 'office';
  return device === 'web' || device.startsWith('web:') ? 'web' : 'phone';
}

/**
 * Inside a transaction that already holds the inspection's row lock: refuse an old copy, else take the next save number and record who
 * saved and from where. Returns the new number.
 */
export async function takeSaveNumber(tx: Prisma.TransactionClient, id: string, actorId: string, stamp: SaveStamp): Promise<number> {
  const rows = await tx.$queryRaw<{ saveNumber: number; lastSavedDevice: string | null; lastSavedAt: Date | null }[]>`
    SELECT "saveNumber", "lastSavedDevice", "lastSavedAt" FROM inspections WHERE id = ${id}`;
  const current = rows[0];
  if (!current) return 0;
  if (isStaleCopy(current, stamp)) throw staleCopyError(current);
  const next = current.saveNumber + 1;
  await tx.inspection.update({ where: { id }, data: { saveNumber: next, lastSavedById: actorId, lastSavedAt: new Date(), lastSavedDevice: stamp.deviceId ?? null } });
  return next;
}

/** The office took the draft back or handed it over (a return, "Send to…"): any copy on a phone is now older. */
export const officeSave = (): Prisma.InspectionUpdateManyMutationInput => ({ saveNumber: { increment: 1 }, lastSavedAt: new Date(), lastSavedDevice: null });
