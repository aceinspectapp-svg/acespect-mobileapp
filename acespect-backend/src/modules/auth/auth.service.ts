import crypto from 'crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { User } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { env } from '../../config/env';
import { ApiError } from '../../utils/ApiError';
import { hashPassword, verifyPassword } from '../../utils/password';
import { signAccessToken, signMfaToken, verifyMfaToken } from '../../utils/jwt';
import { generateRefreshToken, hashRefreshToken, refreshTokenExpiry } from '../../utils/refreshToken';
import { verifyGoogleIdToken } from '../../utils/google';
import { generateSecret, otpauthUri, verifyTotp } from '../../utils/totp';
import { logSecurityEvent } from '../../lib/securityLog';
import { recordAudit } from '../../lib/audit';
import { sendMail } from '../../lib/mailer';
import { clearAuthCache } from '../../middleware/auth';
import { AppName, appsFor } from '../../lib/apps';
import { isPhoneClient, mobileSessionApplies, newMobileSessionId, signedInElsewhere, singleMobileSessionOn, stillThisPhone } from '../../lib/mobileSession';
import { LoginInput, RegisterInput } from './auth.schemas';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const FAIL_WINDOW_MINUTES = 15;
const INVITATION_DAYS = 7;
/** How long a password reset link works: one the person asks for themselves (Forgot password) 5 minutes; one an admin sends from Admin > Users 60. */
export const SELF_RESET_MINUTES = 5;
export const ADMIN_RESET_MINUTES = 60;
export const MIN_PASSWORD_LENGTH = 12;

/** Public user shape — never leaks the password hash or MFA secret. */
export interface PublicUser {
  id: string;
  email: string;
  name: string | null;
  role: string;
  createdAt: Date;
  mfaEnabled?: boolean;
  /** The phone apps this person may use (lib/apps.ts): ['houspect', 'qc'] or ['qc']. */
  apps: AppName[];
}

export interface AuthResult {
  user: PublicUser;
  accessToken: string;
  refreshToken: string;
}

export type LoginResult =
  | AuthResult
  | { mfaRequired: true; mfaToken: string }
  | { mfaEnrollRequired: true; mfaToken: string };

export interface RequestInfo {
  ip?: string | null;
  /** 'web' sessions are subject to the client's idle timeout (REQ-AUT-005). */
  appClient?: string | null;
  /** The phone, as it describes itself (X-App-Device), for "signed in on <device>". */
  device?: string | null;
}

function toPublicUser(user: User): PublicUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role, createdAt: user.createdAt, mfaEnabled: user.mfaEnabled, apps: appsFor(user) };
}

const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

export function assertStrongPassword(pw: string): void {
  if (pw.length < MIN_PASSWORD_LENGTH) throw ApiError.badRequest(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  if (pw.length > 128) throw ApiError.badRequest('Password is too long');
}

/** Shortest idle timeout across the user's clients (5-120 min, default 30). */
async function idleMinutes(userId: string): Promise<number> {
  const rows = await prisma.qcMembership.findMany({ where: { userId, status: 'ACTIVE' }, select: { client: { select: { data: true } } } });
  const vals = rows
    .map((r) => Number((r.client.data as Record<string, unknown>).idle_session_timeout))
    .filter((n) => Number.isFinite(n) && n >= 5 && n <= 120);
  return vals.length ? Math.min(...vals) : 30;
}

/**
 * Mint an access token + a persisted (hashed) refresh token for a user.
 *
 * A new sign-in on a phone (not a renewal: `renewing` carries the renewed token's phone sign-in) by an inspector, with SINGLE_MOBILE_SESSION
 * on, becomes the inspector's one phone: a new sign-in id is stored on the user, and every earlier phone's tokens stop working
 * (lib/mobileSession.ts). This runs only once the password and any second step have succeeded.
 */
async function issueTokens(user: User, info: RequestInfo = {}, renewing?: { clientType: string | null; sessionId: string | null }): Promise<AuthResult> {
  const idle = await idleMinutes(user.id);
  const clientType = renewing?.clientType ?? (isPhoneClient(info.appClient) ? 'mobile' : 'web');
  let sessionId = renewing ? renewing.sessionId : null;
  const now = new Date();
  if (!renewing && clientType === 'mobile' && singleMobileSessionOn() && mobileSessionApplies(user)) {
    sessionId = newMobileSessionId();
    await prisma.user.update({ where: { id: user.id }, data: { mobileSessionId: sessionId, mobileDevice: info.device?.slice(0, 120) ?? null, mobileSignedInAt: now } });
    // The phone before can no longer renew its sign-in either.
    await prisma.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null, OR: [{ clientType: 'mobile' }, { clientType: null }], NOT: { sessionId } }, data: { revokedAt: now } });
    clearAuthCache(user.id);
    await logSecurityEvent({ type: 'MOBILE_SESSION_REPLACED', userId: user.id, ip: info.ip, detail: { device: info.device ?? null, previousDevice: user.mobileDevice ?? null } });
  }
  const accessToken = signAccessToken({ sub: user.id, role: user.role, tv: user.tokenVersion, cl: clientType === 'mobile' ? 'm' : 'w', ...(sessionId ? { sid: sessionId } : {}) }, idle);
  const refreshToken = generateRefreshToken();
  await prisma.refreshToken.create({ data: { tokenHash: hashRefreshToken(refreshToken), userId: user.id, expiresAt: refreshTokenExpiry(), clientType, sessionId } });
  if (!renewing) await prisma.user.update({ where: { id: user.id }, data: { lastSignInAt: now } });
  return { user: toPublicUser(user), accessToken, refreshToken };
}

/** End every session of a user now: bump the token version and revoke refresh tokens (REQ-AUT-005). */
export async function revokeAllSessions(userId: string, reason: string): Promise<void> {
  await prisma.user.update({ where: { id: userId }, data: { tokenVersion: { increment: 1 } } });
  await prisma.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  // A token swapped a moment ago must not be usable again either (see `refresh`'s leeway).
  await prisma.refreshToken.updateMany({ where: { userId, rotatedAt: { not: null } }, data: { rotatedAt: null } });
  clearAuthCache(userId);
  await logSecurityEvent({ type: 'SESSION_REVOKED', userId, detail: { reason } });
}

/** Is MFA mandatory for this user (spec roles via MFA_REQUIRED_ROLES, or a client that requires it for everyone)? */
async function mfaRequired(user: User): Promise<boolean> {
  const required = env.MFA_REQUIRED_ROLES.split(',').map((s) => s.trim()).filter(Boolean);
  if (user.role === 'ADMIN' && required.includes('SA')) return true;
  const platformRequired = env.MFA_REQUIRED_PLATFORM_ROLES.split(',').map((x) => x.trim()).filter(Boolean);
  if (platformRequired.includes(user.role)) return true;
  const memberships = await prisma.qcMembership.findMany({ where: { userId: user.id, status: 'ACTIVE' }, select: { role: true, client: { select: { data: true } } } });
  return memberships.some((m) => required.includes(m.role) || (m.client.data as Record<string, unknown>).mfa_required_for_all_roles === true);
}

/** A client suspension blocks sign-in for everyone who only belongs to suspended clients (REQ-TEN-006). */
async function assertClientNotSuspended(user: User): Promise<void> {
  if (user.role === 'ADMIN') return;
  const rows = await prisma.qcMembership.findMany({ where: { userId: user.id, status: 'ACTIVE' }, select: { client: { select: { status: true } } } });
  if (rows.length && rows.every((r) => ['SUSPENDED', 'OFFBOARDED'].includes(r.client.status))) {
    throw new ApiError(403, "Your organisation's access to ACE SPECT is suspended. Contact your administrator.", 'CLIENT_SUSPENDED');
  }
}

async function afterPasswordOk(user: User, info: RequestInfo): Promise<LoginResult> {
  await assertClientNotSuspended(user);
  if (user.mfaEnabled && user.mfaSecret) return { mfaRequired: true, mfaToken: signMfaToken(user.id, 'verify') };
  if (await mfaRequired(user)) return { mfaEnrollRequired: true, mfaToken: signMfaToken(user.id, 'enroll') };
  await logSecurityEvent({ type: 'LOGIN_OK', userId: user.id, ip: info.ip });
  return issueTokens(user, info);
}

async function registerFailure(user: User, info: RequestInfo, type: 'LOGIN_FAILED' | 'MFA_FAILED'): Promise<void> {
  const now = new Date();
  const stale = !user.lastFailedAt || now.getTime() - user.lastFailedAt.getTime() > FAIL_WINDOW_MINUTES * 60_000;
  const count = (stale ? 0 : user.failedLoginCount) + 1;
  const lock = count >= MAX_FAILED_LOGINS;
  await prisma.user.update({
    where: { id: user.id },
    data: { failedLoginCount: lock ? 0 : count, lastFailedAt: now, lockedUntil: lock ? new Date(now.getTime() + LOCK_MINUTES * 60_000) : undefined },
  });
  await logSecurityEvent({ type, userId: user.id, detail: { attempt: count }, ip: info.ip });
  if (lock) {
    await logSecurityEvent({ type: 'LOCKOUT', userId: user.id, detail: { minutes: LOCK_MINUTES }, ip: info.ip });
    // Email is advisory; the lock itself already applies.
    void sendMail(user.email, 'Your ACE SPECT account was temporarily locked', `There were ${MAX_FAILED_LOGINS} failed sign-in attempts. The account is locked for ${LOCK_MINUTES} minutes. If this was not you, reset your password.\n`);
  }
}

function assertNotLocked(user: User): void {
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    const mins = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60_000);
    throw new ApiError(423, `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`, 'ACCOUNT_LOCKED');
  }
}

/** A brand-new account from a Google sign-in, only while self sign-up is switched on. */
async function createGoogleUser(profile: { email: string; googleId: string; name?: string | null; avatarUrl?: string | null }) {
  if (env.SELF_SIGNUP !== 'on') {
    throw new ApiError(403, 'No ACE SPECT account exists for this Google account. Ask your administrator for an invitation.', 'SIGNUP_DISABLED');
  }
  return prisma.user.create({ data: { email: profile.email, googleId: profile.googleId, name: profile.name ?? null, avatarUrl: profile.avatarUrl ?? null } });
}

export const authService = {
  async register(input: RegisterInput, info: RequestInfo = {}): Promise<AuthResult> {
    // Accounts come from an administrator's invitation (Admin -> Users). Nobody can make one from the phone unless SELF_SIGNUP=on.
    if (env.SELF_SIGNUP !== 'on') {
      throw new ApiError(403, 'Accounts are created by your administrator. Ask for an invitation, then choose "I have an invitation" on the sign-in screen.', 'SIGNUP_DISABLED');
    }
    const existing = await prisma.user.findUnique({ where: { email: input.email } });
    if (existing) {
      // An administrator may already have created this person (a client, builder, trade or inspector invited to QC): that account exists but
      // cannot be signed in to until the invitation is accepted, so "create account" can never work for them. Say what to do instead.
      const invited = await prisma.qcInvitation.findFirst({ where: { userId: existing.id, usedAt: null }, orderBy: { sentAt: 'desc' }, select: { expiresAt: true } });
      if (invited) {
        const expired = invited.expiresAt < new Date();
        throw ApiError.conflict(
          expired
            ? 'This email was invited to ACE SPECT, but the invitation has expired. Ask your administrator to send a new one, then use "I have an invitation" to activate your account.'
            : 'This email has already been invited to ACE SPECT. Do not create a new account: use "I have an invitation" and paste the link from your invitation to set your password.',
          expired ? 'INVITATION_EXPIRED' : 'INVITATION_PENDING',
        );
      }
      throw ApiError.conflict('An account with this email already exists. Sign in instead, or use "Forgot password" if you cannot remember the password.', 'EMAIL_TAKEN');
    }
    const user = await prisma.user.create({
      data: { email: input.email, passwordHash: await hashPassword(input.password), name: input.name ?? null, phone: input.phone ?? null },
    });
    return issueTokens(user, info);
  },

  async login(input: LoginInput, info: RequestInfo = {}): Promise<LoginResult> {
    const user = await prisma.user.findUnique({ where: { email: input.email } });
    if (user) assertNotLocked(user);

    // Always run a bcrypt compare (even with no/Google-only user) so response
    // timing doesn't leak whether an email exists or has a password.
    const hashToCheck = user?.passwordHash ?? '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinv';
    const ok = await verifyPassword(input.password, hashToCheck);

    if (!user || !user.passwordHash || !ok) {
      if (user) await registerFailure(user, info, 'LOGIN_FAILED');
      else await logSecurityEvent({ type: 'LOGIN_FAILED', detail: { unknownEmail: true }, ip: info.ip });
      throw ApiError.unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
    }
    if (!user.isActive) throw new ApiError(403, 'This account has been switched off. Contact your administrator.', 'ACCOUNT_INACTIVE');

    if (user.failedLoginCount) await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lastFailedAt: null } });
    return afterPasswordOk(user, info);
  },

  // ─── MFA (REQ-AUT-002) ───

  /** Second step after the password: an authenticator code or a one-time backup code. */
  async verifyMfa(mfaToken: string, code: string, info: RequestInfo = {}): Promise<AuthResult> {
    const userId = verifyMfaToken(mfaToken, 'verify');
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive || !user.mfaEnabled || !user.mfaSecret) throw ApiError.unauthorized('Sign in again', 'MFA_TOKEN_INVALID');
    assertNotLocked(user);

    let ok = verifyTotp(user.mfaSecret, code);
    if (!ok) {
      const hash = sha256(code.replace(/\s+/g, '').toLowerCase());
      if (user.mfaBackupCodes.includes(hash)) {
        ok = true;
        await prisma.user.update({ where: { id: user.id }, data: { mfaBackupCodes: user.mfaBackupCodes.filter((h) => h !== hash) } });
      }
    }
    if (!ok) {
      await registerFailure(user, info, 'MFA_FAILED');
      throw ApiError.unauthorized('That code is not valid', 'MFA_INVALID');
    }
    await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lastFailedAt: null } });
    await logSecurityEvent({ type: 'LOGIN_OK', userId: user.id, detail: { mfa: true }, ip: info.ip });
    return issueTokens(user, info);
  },

  /** Begin enrolment: returns the secret and the otpauth URI for a QR code. Not active until confirmed. */
  async startMfaEnrollment(userId: string): Promise<{ secret: string; otpauthUri: string }> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw ApiError.notFound('User not found');
    if (user.mfaEnabled) throw ApiError.conflict('MFA is already enabled', 'MFA_ALREADY_ENABLED');
    const secret = generateSecret();
    await prisma.user.update({ where: { id: userId }, data: { mfaSecret: secret } });
    return { secret, otpauthUri: otpauthUri(secret, user.email) };
  },

  /** Confirm enrolment with a first code; returns backup codes (shown once). */
  async confirmMfaEnrollment(userId: string, code: string): Promise<{ backupCodes: string[] }> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user?.mfaSecret) throw ApiError.badRequest('Start MFA setup first');
    if (!verifyTotp(user.mfaSecret, code)) throw ApiError.badRequest('That code is not valid. Check your authenticator app and try again.');
    const backupCodes = Array.from({ length: 8 }, () => crypto.randomBytes(5).toString('hex'));
    await prisma.user.update({ where: { id: userId }, data: { mfaEnabled: true, mfaBackupCodes: backupCodes.map((c) => sha256(c)) } });
    await recordAudit({ entityType: 'User', entityId: userId, action: 'mfa.enable', actor: { id: userId, role: user.role } });
    return { backupCodes };
  },

  async completeEnrollmentLogin(mfaToken: string, code: string, info: RequestInfo = {}): Promise<AuthResult & { backupCodes: string[] }> {
    const userId = verifyMfaToken(mfaToken, 'enroll');
    const { backupCodes } = await this.confirmMfaEnrollment(userId, code);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    await logSecurityEvent({ type: 'LOGIN_OK', userId, detail: { mfaEnrolled: true }, ip: info.ip });
    return { ...(await issueTokens(user, info)), backupCodes };
  },

  enrollUserFromToken(mfaToken: string): string {
    return verifyMfaToken(mfaToken, 'enroll');
  },

  async disableMfa(userId: string, password: string): Promise<void> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user?.passwordHash || !(await verifyPassword(password, user.passwordHash))) throw ApiError.unauthorized('Password is incorrect', 'INVALID_CREDENTIALS');
    if (await mfaRequired(user)) throw ApiError.badRequest('MFA is required for your role and cannot be turned off');
    await prisma.user.update({ where: { id: userId }, data: { mfaEnabled: false, mfaSecret: null, mfaBackupCodes: [] } });
    await recordAudit({ entityType: 'User', entityId: userId, action: 'mfa.disable', actor: { id: userId, role: user.role } });
  },

  // ─── Invitations (REQ-AUT-001) ───

  /** Create (or replace) the one-time activation link for a user. Returns the raw token and the link. */
  async createInvitation(userId: string, createdById: string | null): Promise<{ token: string; url: string; expiresAt: Date }> {
    const token = crypto.randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + INVITATION_DAYS * 24 * 3_600_000);
    // A new link invalidates earlier unused ones.
    await prisma.qcInvitation.updateMany({ where: { userId, usedAt: null }, data: { usedAt: new Date() } });
    await prisma.qcInvitation.create({ data: { userId, tokenHash: sha256(token), expiresAt, createdById } });
    return { token, url: `${env.WEB_APP_URL.replace(/\/$/, '')}/accept/${token}`, expiresAt };
  },

  async sendInvitationEmail(user: { email: string; name: string | null }, url: string, extra = ''): Promise<string> {
    return sendMail(
      user.email,
      'Activate your ACE SPECT account',
      `${user.name ? `Hi ${user.name},\n\n` : ''}An ACE SPECT account has been created for you. Activate it here (the link works once and expires in ${INVITATION_DAYS} days):\n${url}\n${extra ? `\n${extra}\n` : ''}`,
    );
  },

  async describeInvitation(token: string): Promise<{ email: string; name: string | null; termsVersion: string; privacyVersion: string; organisations: { clientName: string; role: string }[] }> {
    const inv = await prisma.qcInvitation.findUnique({ where: { tokenHash: sha256(token) }, include: { user: { include: { qcMemberships: { where: { status: 'ACTIVE' }, include: { client: { select: { name: true } } } } } } } });
    if (!inv) throw ApiError.notFound('This activation link is not valid');
    if (inv.usedAt) throw new ApiError(410, 'This activation link has already been used', 'INVITATION_USED');
    if (inv.expiresAt < new Date()) throw new ApiError(410, 'This activation link has expired. Ask your administrator to send a new one.', 'INVITATION_EXPIRED');
    return {
      email: inv.user.email,
      name: inv.user.name,
      termsVersion: env.TERMS_VERSION,
      privacyVersion: env.PRIVACY_VERSION,
      organisations: inv.user.qcMemberships.map((m) => ({ clientName: m.client.name, role: m.role })),
    };
  },

  async acceptInvitation(token: string, password: string, acceptTerms: boolean, info: RequestInfo = {}): Promise<LoginResult> {
    if (!acceptTerms) throw ApiError.badRequest('You must accept the privacy collection notice and terms of use');
    assertStrongPassword(password);
    const inv = await prisma.qcInvitation.findUnique({ where: { tokenHash: sha256(token) }, include: { user: true } });
    if (!inv) throw ApiError.notFound('This activation link is not valid');
    if (inv.usedAt) throw new ApiError(410, 'This activation link has already been used', 'INVITATION_USED');
    if (inv.expiresAt < new Date()) throw new ApiError(410, 'This activation link has expired. Ask your administrator to send a new one.', 'INVITATION_EXPIRED');
    const now = new Date();
    const user = await prisma.$transaction(async (tx) => {
      await tx.qcInvitation.update({ where: { id: inv.id }, data: { usedAt: now } });
      return tx.user.update({
        where: { id: inv.userId },
        data: {
          passwordHash: await hashPassword(password),
          passwordChangedAt: now,
          termsVersion: env.TERMS_VERSION, termsAcceptedAt: now,
          privacyVersion: env.PRIVACY_VERSION, privacyAcceptedAt: now,
          failedLoginCount: 0, lockedUntil: null,
        },
      });
    });
    // The first Client Admin activating their account activates the client.
    await prisma.qcClient.updateMany({ where: { status: 'PENDING_ACTIVATION', memberships: { some: { userId: user.id, role: 'CLIENT_ADMIN' } } }, data: { status: 'ACTIVE' } });
    await logSecurityEvent({ type: 'INVITATION_ACCEPTED', userId: user.id, detail: { terms: env.TERMS_VERSION, privacy: env.PRIVACY_VERSION }, ip: info.ip });
    return afterPasswordOk(user, info);
  },

  // ─── Password reset (REQ-AUT-002) ───

  /** Always succeeds from the caller's view so emails cannot be enumerated. */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive) return;
    await authService.issuePasswordReset(user.id, SELF_RESET_MINUTES);
  },

  /**
   * Make a one-time reset link for a user and email it. The link is returned too, so an admin can hand it over when email is not set up.
   * `minutes`: how long it works (an admin's link 60, the default; a link the person asked for themselves 5). The email says the same.
   */
  async issuePasswordReset(userId: string, minutes: number = ADMIN_RESET_MINUTES): Promise<{ url: string; mail: string; email: string; expiresInMinutes: number }> {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    const token = crypto.randomBytes(32).toString('base64url');
    await prisma.qcPasswordReset.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: new Date() } });
    await prisma.qcPasswordReset.create({ data: { userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + minutes * 60_000) } });
    const url = `${env.WEB_APP_URL.replace(/\/$/, '')}/reset/${token}`;
    const mail = await sendMail(user.email, 'Reset your ACE SPECT password', `Use this link to choose a new password (single use, expires in ${minutes} minutes):\n${url}\n`);
    return { url, mail, email: user.email, expiresInMinutes: minutes };
  },

  async resetPassword(token: string, password: string): Promise<void> {
    assertStrongPassword(password);
    const row = await prisma.qcPasswordReset.findUnique({ where: { tokenHash: sha256(token) } });
    if (!row || row.usedAt || row.expiresAt < new Date()) throw new ApiError(410, 'This reset link is invalid or has expired', 'RESET_INVALID');
    await prisma.$transaction([
      prisma.qcPasswordReset.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
      prisma.user.update({ where: { id: row.userId }, data: { passwordHash: await hashPassword(password), passwordChangedAt: new Date(), failedLoginCount: 0, lockedUntil: null, lastFailedAt: null } }),
    ]);
    await revokeAllSessions(row.userId, 'password reset');
    await logSecurityEvent({ type: 'PASSWORD_RESET', userId: row.userId });
  },

  async changePassword(userId: string, current: string, next: string): Promise<void> {
    assertStrongPassword(next);
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user?.passwordHash || !(await verifyPassword(current, user.passwordHash))) throw ApiError.unauthorized('Current password is incorrect', 'INVALID_CREDENTIALS');
    await prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next), passwordChangedAt: new Date() } });
    await revokeAllSessions(userId, 'password changed');
    await logSecurityEvent({ type: 'PASSWORD_CHANGED', userId });
  },

  // ─── Single sign-on (REQ-AUT-006): an existing account only, never auto-created ───

  async loginWithSso(provider: 'google' | 'microsoft', idToken: string, info: RequestInfo = {}): Promise<LoginResult> {
    let email: string;
    let subject: string;
    if (provider === 'google') {
      const p = await verifyGoogleIdToken(idToken);
      email = p.email;
      subject = p.googleId;
    } else {
      const claims = await verifyMicrosoftIdToken(idToken);
      email = claims.email;
      subject = claims.sub;
    }
    const field = provider === 'google' ? 'googleId' : 'microsoftId';
    const byId = await prisma.user.findFirst({ where: { [field]: subject } });
    const user = byId ?? (await prisma.user.findUnique({ where: { email } }));
    // Only people an administrator already created (and who hold a QC role) may use SSO.
    const hasRole = user ? (await prisma.qcMembership.count({ where: { userId: user.id, status: 'ACTIVE' } })) > 0 || user.role === 'ADMIN' : false;
    if (!user || !user.isActive || !hasRole) {
      await logSecurityEvent({ type: 'LOGIN_FAILED', detail: { sso: provider, unknown: true }, ip: info.ip });
      throw ApiError.forbidden('No ACE SPECT account exists for this sign-in. Ask your administrator to add you.');
    }
    await assertClientNotSuspended(user);
    if (!byId) await prisma.user.update({ where: { id: user.id }, data: { [field]: subject } });
    // The identity provider already did MFA/strong auth; the account keeps its own role.
    await logSecurityEvent({ type: 'LOGIN_OK', userId: user.id, detail: { sso: provider }, ip: info.ip });
    return issueTokens(user, info);
  },

  /**
   * Sign in (or sign up) with a verified Google ID token — the mobile app's
   * existing flow. Find-or-link-or-create.
   */
  async loginWithGoogle(idToken: string, info: RequestInfo = {}): Promise<AuthResult> {
    const profile = await verifyGoogleIdToken(idToken);
    let user = await prisma.user.findUnique({ where: { googleId: profile.googleId } });
    if (!user) {
      const byEmail = await prisma.user.findUnique({ where: { email: profile.email } });
      user = byEmail
        ? await prisma.user.update({ where: { id: byEmail.id }, data: { googleId: profile.googleId, avatarUrl: byEmail.avatarUrl ?? profile.avatarUrl ?? null, name: byEmail.name ?? profile.name ?? null } })
        : await createGoogleUser(profile);
    }
    if (!user.isActive) throw new ApiError(403, 'This account has been switched off. Contact your administrator.', 'ACCOUNT_INACTIVE');
    return issueTokens(user, info);
  },

  /**
   * Rotate a refresh token: validate, revoke the old, issue a fresh pair.
   *
   * A refresh token works once. If the answer to a renewal never arrives (the server restarted mid-request, the connection dropped) or two
   * tabs renew at the same moment, the person's browser is left holding a token already used, and without a leeway that ends the session
   * for good. So for REFRESH_REUSE_LEEWAY_SEC after a token was swapped, presenting it again still gets a new pair. A token revoked any
   * other way (sign-out, sign-out everywhere, deactivation) never gets this.
   */
  async refresh(rawToken: string, info: RequestInfo = {}): Promise<AuthResult> {
    const tokenHash = hashRefreshToken(rawToken);
    const stored = await prisma.refreshToken.findUnique({ where: { tokenHash }, include: { user: true } });
    const invalid = () => ApiError.unauthorized('Invalid or expired refresh token', 'INVALID_REFRESH_TOKEN');
    if (!stored || stored.expiresAt < new Date()) throw invalid();
    // Only the holder of a real token learns this, so it can say why: the phone then tells the person their account was switched off.
    if (!stored.user.isActive) throw new ApiError(401, 'This account has been switched off. Contact your administrator.', 'ACCOUNT_INACTIVE');
    const withinLeeway = (rotatedAt: Date | null): boolean => !!rotatedAt && env.REFRESH_REUSE_LEEWAY_SEC > 0 && Date.now() - rotatedAt.getTime() <= env.REFRESH_REUSE_LEEWAY_SEC * 1000;
    // Another phone has signed in as this inspector since: this phone is told so (it then keeps its unsent work, read-only).
    const phone = stored.clientType ? stored.clientType === 'mobile' : isPhoneClient(info.appClient);
    if (!stillThisPhone({ tokenSid: stored.sessionId, phone, currentSid: stored.user.mobileSessionId, role: stored.user.role, houspectAccess: stored.user.houspectAccess })) {
      await logSecurityEvent({ type: 'SIGNED_IN_ELSEWHERE', userId: stored.userId, ip: info.ip, detail: { device: stored.user.mobileDevice ?? null } });
      throw signedInElsewhere();
    }
    if (stored.revokedAt && !withinLeeway(stored.rotatedAt)) throw invalid();
    // Web sessions end after the client's idle timeout; the refresh token's age is time since last activity.
    if (info.appClient === 'web' && stored.user.role !== 'ADMIN') {
      const idle = await idleMinutes(stored.userId);
      if (Date.now() - stored.createdAt.getTime() > idle * 60_000) {
        if (!stored.revokedAt) await prisma.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } });
        throw ApiError.unauthorized('Your session timed out because of inactivity', 'SESSION_IDLE');
      }
    }
    if (!stored.revokedAt) {
      // Claim the token: of two renewals arriving together only one gets to swap it; the other finds it already swapped and uses the leeway.
      const now = new Date();
      const claimed = await prisma.refreshToken.updateMany({ where: { id: stored.id, revokedAt: null }, data: { revokedAt: now, rotatedAt: now } });
      if (claimed.count === 0) {
        const fresh = await prisma.refreshToken.findUnique({ where: { id: stored.id }, select: { rotatedAt: true } });
        if (!withinLeeway(fresh?.rotatedAt ?? null)) throw invalid();
      }
    }
    return issueTokens(stored.user, info, { clientType: stored.clientType ?? (phone ? 'mobile' : 'web'), sessionId: stored.sessionId });
  },

  /** Idempotent logout — revoke the presented refresh token if it exists. */
  async logout(rawToken: string): Promise<void> {
    await prisma.refreshToken.updateMany({ where: { tokenHash: hashRefreshToken(rawToken), revokedAt: null }, data: { revokedAt: new Date() } });
  },

  /** When a client is suspended/offboarded, end sessions of people who have no other active client (REQ-TEN-006). */
  async revokeSessionsIfOnlyClient(userId: string, clientId: string, reason: string): Promise<void> {
    const others = await prisma.qcMembership.count({ where: { userId, status: 'ACTIVE', clientId: { not: clientId }, client: { status: { notIn: ['SUSPENDED', 'OFFBOARDED'] } } } });
    if (others === 0) await revokeAllSessions(userId, reason);
  },

  async getById(userId: string): Promise<PublicUser> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw ApiError.notFound('User not found');
    return toPublicUser(user);
  },
};

// ─── Microsoft Entra ID token verification (no SDK; JWKS via jose) ───

const msAudiences = () => env.MICROSOFT_CLIENT_IDS.split(',').map((s) => s.trim()).filter(Boolean);
export const isMicrosoftConfigured = () => msAudiences().length > 0;
const msJwks = createRemoteJWKSet(new URL('https://login.microsoftonline.com/common/discovery/v2.0/keys'));

async function verifyMicrosoftIdToken(idToken: string): Promise<{ sub: string; email: string }> {
  if (!isMicrosoftConfigured()) throw ApiError.badRequest('Microsoft sign-in is not configured');
  try {
    const { payload } = await jwtVerify(idToken, msJwks, { audience: msAudiences() });
    // Multi-tenant tokens carry the tenant in the issuer.
    if (typeof payload.iss !== 'string' || !/^https:\/\/login\.microsoftonline\.com\/[0-9a-f-]+\/v2\.0$/i.test(payload.iss)) throw new Error('bad issuer');
    const email = String(payload.email ?? payload.preferred_username ?? '').toLowerCase();
    if (!email || !payload.sub) throw new Error('no email');
    return { sub: `${payload.tid ?? ''}:${payload.sub}`, email };
  } catch {
    throw ApiError.unauthorized('Microsoft sign-in could not be verified', 'SSO_INVALID');
  }
}
