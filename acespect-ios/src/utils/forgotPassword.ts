/**
 * Forgot password: the rules of the Forgot Password screen, kept apart from the screen so they can be tested (acespect-web/tests). The
 * Android (acespect-mobile) and iOS (acespect-ios) copies of this file are identical.
 *
 * The server's POST /auth/password/forgot always answers the same whether or not the account exists (so an email cannot be checked from
 * here), and so does this screen: one success message for every email.
 */

/** Shown after every successful request, whatever the email. The link a person asks for works once and for 5 minutes (the server's rule). */
export const FORGOT_SUCCESS_MESSAGE =
  "If an account exists for this email, we've sent a link to reset your password. The link works once and expires in 5 minutes. " +
  'Open it on this phone, set a new password, then come back and sign in.';

export const INVALID_EMAIL_MESSAGE = 'Enter a valid email address.';
export const RATE_LIMIT_MESSAGE = 'Too many requests. Please wait a few minutes and try again.';
export const OFFLINE_MESSAGE = 'No internet connection. Check your connection and try again.';
export const SERVER_ERROR_MESSAGE = 'Something went wrong on our side. Please try again in a moment.';

/** The same shape of address the server accepts (it lower-cases and checks it again). */
export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** What the request failed with, as the screen says it. */
export function forgotErrorMessage(err: unknown): string {
  const e = err as { response?: { status?: number }; code?: string; isAxiosError?: boolean } | null;
  const status = e?.response?.status;
  if (status === 429) return RATE_LIMIT_MESSAGE;
  if (status === 400) return INVALID_EMAIL_MESSAGE;
  // No answer at all (no connection, the server unreachable, or timed out).
  if (e && !e.response && (e.isAxiosError || e.code === 'ERR_NETWORK' || e.code === 'ECONNABORTED')) return OFFLINE_MESSAGE;
  return SERVER_ERROR_MESSAGE;
}

export type ForgotOutcome =
  | { kind: 'sent'; message: string }
  | { kind: 'invalid'; message: string }
  | { kind: 'error'; message: string };

/**
 * Asks for a reset link. `send` is the request itself (authApi.forgotPassword). An invalid address is refused here without asking the
 * server; any answer the server accepts gives the same message.
 */
export async function requestPasswordReset(email: string, send: (email: string) => Promise<unknown>): Promise<ForgotOutcome> {
  const address = email.trim();
  if (!isValidEmail(address)) return { kind: 'invalid', message: INVALID_EMAIL_MESSAGE };
  try {
    await send(address.toLowerCase());
    return { kind: 'sent', message: FORGOT_SUCCESS_MESSAGE };
  } catch (err) {
    const message = forgotErrorMessage(err);
    return message === INVALID_EMAIL_MESSAGE ? { kind: 'invalid', message } : { kind: 'error', message };
  }
}
