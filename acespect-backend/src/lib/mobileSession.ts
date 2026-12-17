import crypto from 'crypto';
import { env } from '../config/env';
import { hasHouspectAccess } from './apps';
import { ApiError } from '../utils/ApiError';

/**
 * One phone per inspector (SINGLE_MOBILE_SESSION=on).
 *
 * Signing in on a phone gives that sign-in a new id, stored on the user (users.mobileSessionId) and carried in both of the phone's tokens.
 * A token from an earlier phone sign-in no longer matches, so that phone is signed out with 401 SIGNED_IN_ELSEWHERE and tells the inspector
 * "You signed in on another device". The newest sign-in always wins, so moving between phones (A -> B -> A ...) works any number of times.
 *
 * Only inspectors who use the Houspect app are affected. The web portal (its tokens say they are from the web), reviewers and admins are not.
 * A switch-over never happens on a failed sign-in: it is made only when the tokens are issued, after the password and any second step.
 */

export const SIGNED_IN_ELSEWHERE = 'SIGNED_IN_ELSEWHERE';

export const singleMobileSessionOn = (): boolean => env.SINGLE_MOBILE_SESSION === 'on';

/** Anything that does not say it is the web portal is a phone (the apps send X-App-Client: mobile; older builds sent nothing on renewals). */
export const isPhoneClient = (appClient: string | null | undefined): boolean => appClient !== 'web';

/** Does the one-phone rule apply to this person? Inspectors who use the Houspect app only. */
export function mobileSessionApplies(user: { role: string; houspectAccess?: boolean | null }): boolean {
  return user.role === 'INSPECTOR' && hasHouspectAccess(user);
}

export const newMobileSessionId = (): string => crypto.randomUUID();

export interface SessionFacts {
  /** The token's phone sign-in id, if it has one. */
  tokenSid?: string | null;
  /** Was the token issued to a phone? null/undefined when the token does not say (made before this was recorded). */
  phone?: boolean | null;
  /** The user's current phone sign-in (users.mobileSessionId). */
  currentSid?: string | null;
  role: string;
  houspectAccess?: boolean | null;
}

/** Is this token's phone still the inspector's phone? False only when the rule is on, applies, and another phone has signed in since. */
export function stillThisPhone(f: SessionFacts, on: boolean = singleMobileSessionOn()): boolean {
  if (!on || !mobileSessionApplies(f)) return true;
  if (f.tokenSid) return f.tokenSid === f.currentSid;
  // A phone token made before the rule was on (no sign-in id): it holds until a phone signs in under the rule.
  if (f.phone) return !f.currentSid;
  return true;
}

export function signedInElsewhere(): ApiError {
  return new ApiError(401, 'You signed in on another device. Sign in again to use this phone.', SIGNED_IN_ELSEWHERE);
}
