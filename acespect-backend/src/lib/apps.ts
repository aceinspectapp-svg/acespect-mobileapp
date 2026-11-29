/**
 * Which of the phone's two apps a person may use. Sent with the user on sign-in, token refresh and /auth/me, so the phone can open
 * the right first screen: everyone gets QC; Houspect (dilapidation, pre-purchase and stage inspections) needs Houspect access.
 *
 * The account role alone cannot decide it: a QC Private Inspector signs in as INSPECTOR, the same role as a Houspect inspector
 * (qc.people.service LOGIN_ROLE). So the account carries its own `houspectAccess`, set by how the account was made.
 */
export type AppName = 'houspect' | 'qc';

/** Admins and reviewers run Houspect itself, so they always have it, whatever the stored setting says. */
const ALWAYS_HOUSPECT = new Set(['ADMIN', 'REVIEWER']);

export function hasHouspectAccess(user: { role: string; houspectAccess?: boolean | null }): boolean {
  return ALWAYS_HOUSPECT.has(user.role) || user.houspectAccess !== false;
}

export function appsFor(user: { role: string; houspectAccess?: boolean | null }): AppName[] {
  return hasHouspectAccess(user) ? ['houspect', 'qc'] : ['qc'];
}
