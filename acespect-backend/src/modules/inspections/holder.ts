import { ApiError } from '../../utils/ApiError';

/**
 * Who may change an inspection while it is a draft: the inspector holding it. That is the inspector who did it (`inspectorId`, who stays
 * the inspector of record on the report) unless a reviewer passed it to another inspector with "Send to…" (`withInspectorId`).
 */
export const WITH_OTHER_INSPECTOR = 'WITH_OTHER_INSPECTOR';
export const WITH_OTHER_INSPECTOR_MESSAGE = 'This inspection was passed to another inspector.';

export interface Held { inspectorId: string; withInspectorId?: string | null }

export const holderOf = (i: Held): string => i.withInspectorId ?? i.inspectorId;

/**
 * Throws unless `userId` holds the inspection. The original inspector of one passed to someone else gets 409 WITH_OTHER_INSPECTOR, which the
 * apps treat as final (their queued saves stop, and the phone says so); anyone else gets 403 `forbidden`.
 */
/**
 * The phone tags each draft with the inspector it belongs to and sends that with every save. A save tagged with someone other than the
 * signed-in inspector (another inspector's draft left on a shared phone) is refused, so it can never be stored under the wrong name. A
 * save without a tag is not checked.
 */
export const NOT_YOUR_DRAFT = 'NOT_YOUR_DRAFT';
export function assertOwnDraft(userId: string, ownerId: unknown): void {
  if (typeof ownerId === 'string' && ownerId && ownerId !== userId) {
    throw new ApiError(403, 'This inspection belongs to another inspector signed in on this phone before.', NOT_YOUR_DRAFT);
  }
}

export function assertHolder(i: Held, userId: string, forbidden = 'You can only change your own inspections'): void {
  if (holderOf(i) === userId) return;
  if (i.inspectorId === userId && i.withInspectorId) throw new ApiError(409, WITH_OTHER_INSPECTOR_MESSAGE, WITH_OTHER_INSPECTOR);
  throw ApiError.forbidden(forbidden);
}
