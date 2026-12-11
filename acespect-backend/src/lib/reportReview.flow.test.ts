/**
 * "No report until reviewed", end to end through the real app (routes, sign-in, roles, Prisma) against a real PostgreSQL database. Skipped
 * unless TEST_DATABASE_URL points at a scratch database that has had `prisma migrate deploy` run on it. It creates its own users and
 * inspection, tagged by a unique suffix, and removes them afterwards. No report is ever printed: a request that passes the review check is
 * stopped by the handler's own format check (400), which proves it got past the guard.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;
const NOT_REVIEWED = "This inspection hasn't been reviewed yet. The report can be generated once the review is complete.";
const WITH_INSPECTOR = 'This inspection has been returned to the inspector. The report can be generated once it is resubmitted and reviewed.';

test('returned (DRAFT) -> 409 with the returned message; resubmitted -> 409 until every section is approved; then the report routes work', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('./prisma');
  const { createApp } = await import('../app');
  const { signAccessToken } = await import('../utils/jwt');

  const tag = `rr${Date.now()}`;
  const mk = (role: 'ADMIN' | 'REVIEWER' | 'INSPECTOR') => prisma.user.create({ data: { email: `${tag}-${role.toLowerCase()}@example.test`, name: `${tag} ${role}`, role, passwordHash: 'x' } });
  const [admin, reviewer, inspector] = [await mk('ADMIN'), await mk('REVIEWER'), await mk('INSPECTOR')];
  // Returned to its inspector after a first review: every section is still approved, yet no report while it is with the inspector.
  const inspection = await prisma.inspection.create({ data: {
    inspectorId: inspector.id, reviewerId: reviewer.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}`,
    status: 'DRAFT', submittedAt: new Date(), returnedAt: new Date(), returnedById: reviewer.id, returnReason: 'Retake photos', returnCount: 1,
    sections: { create: [
      { key: 'job-info', name: 'Job Information', order: 0, reviewStatus: 'PENDING' },
      { key: 'elevations', name: 'Elevations', order: 1, reviewStatus: 'APPROVED' },
      { key: 'fences', name: 'Fences', order: 2, reviewStatus: 'APPROVED' },
    ] },
  } });
  const id = inspection.id;
  const users = { ADMIN: admin, REVIEWER: reviewer } as const;
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/inspections/${id}`;
  const call = (role: keyof typeof users, method: string, path: string, body?: string) =>
    fetch(api + path, { method, body, headers: { Authorization: `Bearer ${signAccessToken({ sub: users[role].id, role, tv: 0 }, 15)}`, ...(body ? { 'Content-Type': 'application/json' } : {}) } });
  const routes: [string, string, string?][] = [['GET', '/report.pdf'], ['GET', '/report.docx'], ['POST', '/report-jobs', JSON.stringify({ format: 'none' })], ['GET', '/report-jobs/22222222-2222-4333-8444-555555555555/file']];
  const expectRefused = async (message: string, reason: string, notApproved: string[]) => {
    for (const role of ['ADMIN', 'REVIEWER'] as const) {
      for (const [method, path, body] of routes) {
        const res = await call(role, method, path, body);
        assert.equal(res.status, 409, `${role} ${method} ${path}`);
        const err = ((await res.json()) as { error: { code: string; message: string; details: unknown } }).error;
        assert.equal(err.code, 'REPORT_NOT_REVIEWED');
        assert.equal(err.message, message);
        assert.deepEqual(err.details, { reason, notApproved });
      }
    }
  };

  try {
    await expectRefused(WITH_INSPECTOR, 'with-inspector', []);

    // Never sent for review (a plain draft) is refused the same way.
    await prisma.inspection.update({ where: { id }, data: { returnedAt: null, returnedById: null, returnReason: null } });
    await expectRefused(WITH_INSPECTOR, 'with-inspector', []);

    // Resubmitted: the phone's submit replaces the sections, so they come back PENDING -- refused until the reviewer approves them again.
    await prisma.inspection.update({ where: { id }, data: { status: 'SUBMITTED' } });
    await prisma.section.updateMany({ where: { inspectionId: id, key: 'fences' }, data: { reviewStatus: 'PENDING' } });
    await prisma.section.updateMany({ where: { inspectionId: id, key: 'elevations' }, data: { reviewStatus: 'REVISION_REQUESTED' } });
    await expectRefused(NOT_REVIEWED, 'sections', ['Elevations', 'Fences']);

    // Reviewed (Job Information still pending does not matter): every report route gets past the check.
    await prisma.section.updateMany({ where: { inspectionId: id, key: { not: 'job-info' } }, data: { reviewStatus: 'APPROVED' } });
    for (const role of ['ADMIN', 'REVIEWER'] as const) {
      assert.equal((await call(role, 'POST', '/report-jobs', JSON.stringify({ format: 'none' }))).status, 400, `${role} report-jobs reaches the handler`);
      assert.equal((await call(role, 'GET', '/report-jobs/22222222-2222-4333-8444-555555555555/file')).status, 404, `${role} job file reaches the handler`);
    }
  } finally {
    server.close();
    await prisma.inspection.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } }).catch(() => undefined);
  }
});
