/** Auth/user shapes — mirror the backend `/api/v1/auth` responses. */

export interface AuthUser {
  id: string;
  email: string;
  name: string | null;
  role: string; // 'INSPECTOR' for v1
  createdAt?: string;
  /** The phone apps this person may use, from the server: ['houspect', 'qc'] or ['qc']. Absent from an older server. */
  apps?: Array<'houspect' | 'qc'>;
}

/**
 * A person who works in QC only (added in QC, not Houspect staff): the app opens straight on QC home and has no Houspect screens.
 * An older server sends no apps list; then everyone keeps the "What are you working on?" choice, as before.
 */
export function isQcOnly(user: Pick<AuthUser, 'apps'> | null | undefined): boolean {
  return Array.isArray(user?.apps) && !user.apps.includes('houspect');
}

export interface AuthResponse {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
}

/** What the server answers to a password: a session, or a second step first. */
export type LoginResult =
  | AuthResponse
  | { mfaRequired: true; mfaToken: string }
  | { mfaEnrollRequired: true; mfaToken: string };

/** What an invitation link is for (shown before the person chooses a password). */
export interface InvitationInfo {
  email: string;
  name: string | null;
  termsVersion: string;
  privacyVersion: string;
  organisations?: { clientName: string; role: string }[];
}

export interface LoginInput {
  email: string;
  password: string;
}

export interface RegisterInput {
  email: string;
  password: string;
  name?: string;
  phone?: string;
}
