/**
 * Password reset link lifetimes against a real PostgreSQL database: a link the person asks for (POST /auth/password/forgot) works for
 * 5 minutes, one an admin sends from Admin > Users for 60, and each email states its own minutes. Skipped unless TEST_DATABASE_URL points at
 * a local scratch database that has had `prisma migrate deploy` run on it (it creates and removes its own rows, tagged by a unique suffix).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const url = process.env.TEST_DATABASE_URL;
const MIN = 60_000;

test('a self-requested reset link lasts 5 minutes, an admin-issued one 60, and each email says so', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  process.env.SMTP_URL = '';
  const { prisma } = await import('../../lib/prisma');
  const { outbox } = await import('../../lib/mailer');
  const { authService, SELF_RESET_MINUTES, ADMIN_RESET_MINUTES } = await import('./auth.service');
  const { usersService } = await import('../web/users.service');
  assert.equal(SELF_RESET_MINUTES, 5);
  assert.equal(ADMIN_RESET_MINUTES, 60);

  const tag = `pr${Date.now()}`;
  const admin = await prisma.user.create({ data: { email: `${tag}-admin@example.test`, name: 'Admin', role: 'ADMIN', passwordHash: 'x', lastSignInAt: new Date() } });
  const user = await prisma.user.create({ data: { email: `${tag}-user@example.test`, name: 'User', role: 'INSPECTOR', passwordHash: 'x', lastSignInAt: new Date(), termsAcceptedAt: new Date() } });
  const tokenOf = (text: string) => /\/reset\/([\w-]+)/.exec(text)![1]!;
  const rowOf = (token: string) => prisma.qcPasswordReset.findUniqueOrThrow({ where: { tokenHash: createHash('sha256').update(token).digest('hex') } });
  try {
    // The person asks (Forgot password): 5 minutes, and the email says 5.
    outbox.length = 0;
    const before = Date.now();
    await authService.requestPasswordReset(user.email);
    const selfMail = outbox.find((m) => m.to === user.email)!;
    assert.ok(selfMail, 'the reset email was sent');
    assert.match(selfMail.text, /single use, expires in 5 minutes/);
    const selfRow = await rowOf(tokenOf(selfMail.text));
    const selfMinutes = (selfRow.expiresAt.getTime() - before) / MIN;
    assert.ok(selfMinutes > 4.9 && selfMinutes <= 5.1, `expires in ${selfMinutes.toFixed(2)} minutes`);

    // An unknown email: nothing is sent, and the caller cannot tell (the route always answers the same).
    outbox.length = 0;
    await authService.requestPasswordReset(`${tag}-nobody@example.test`);
    assert.equal(outbox.length, 0);

    // An admin sends one from Admin > Users: 60 minutes, the email says 60, and so does the answer the admin sees.
    outbox.length = 0;
    const t0 = Date.now();
    const sent = await usersService.sendPasswordReset(user.id, { id: admin.id, role: 'ADMIN' } as never);
    assert.equal((sent as { reset: { expiresInMinutes: number } }).reset.expiresInMinutes, 60);
    const adminMail = outbox.find((m) => m.to === user.email)!;
    assert.match(adminMail.text, /single use, expires in 60 minutes/);
    const adminRow = await rowOf(tokenOf(adminMail.text));
    const adminMinutes = (adminRow.expiresAt.getTime() - t0) / MIN;
    assert.ok(adminMinutes > 59.9 && adminMinutes <= 60.1, `expires in ${adminMinutes.toFixed(2)} minutes`);
    assert.ok((await prisma.qcPasswordReset.findUniqueOrThrow({ where: { id: selfRow.id } })).usedAt, 'the earlier link no longer works (unchanged rule)');

    // A link past its time is refused (unchanged rule): move the self-requested kind 6 minutes on.
    outbox.length = 0;
    await authService.requestPasswordReset(user.email);
    const late = tokenOf(outbox.find((m) => m.to === user.email)!.text);
    await prisma.qcPasswordReset.update({ where: { id: (await rowOf(late)).id }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    await assert.rejects(authService.resetPassword(late, 'Correct-Horse-Battery-9'), (e: { statusCode?: number }) => e.statusCode === 410);
  } finally {
    await prisma.qcPasswordReset.deleteMany({ where: { userId: { in: [user.id, admin.id] } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
