/**
 * Previous stage details: who may do what, end to end through the real app (routes, sign-in, roles, Prisma) against a real PostgreSQL
 * database. Skipped unless TEST_DATABASE_URL points at a local scratch database that has had `prisma migrate deploy` run on it. Files
 * are kept in the database (no storage configured). It creates its own users and inspection, tagged by a unique suffix.
 *
 *  - The "Previous stage report" routes (upload, check, edit, reorder, move photos, mark checked, unlink, delete, client issues) are
 *    for the office only, admins and Client Services: reviewers, inspectors and everyone else get 403.
 *  - The inspector's own routes (lookup, "is this your job?") and the viewer route the review page reads are not office routes: the
 *    inspector links it, and the inspection's reviewer still sees it there.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

test('the Previous stage report routes are for the office only; the inspector and the reviewer keep their own views', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  process.env.AZURE_STORAGE_ACCOUNT_NAME = '';
  process.env.AZURE_STORAGE_CONNECTION_STRING = '';
  const { prisma } = await import('../../lib/prisma');
  const { createApp } = await import('../../app');
  const { signAccessToken } = await import('../../utils/jwt');
  const { asDocx, OFFICE } = await import('./testFixtures');
  const { drainAudit } = await import('../../lib/auditTrail');

  const tag = `ps${Date.now()}`;
  const roles = ['ADMIN', 'CLIENT_SERVICES', 'REVIEWER', 'INSPECTOR', 'CLIENT', 'FIELD_USER'] as const;
  type Role = (typeof roles)[number];
  const users = Object.fromEntries(await Promise.all(roles.map(async (role) => [role, await prisma.user.create({ data: { email: `${tag}-${role.toLowerCase()}@example.test`, name: `${tag} ${role}`, role, passwordHash: 'x' } })])));
  const inspection = await prisma.inspection.create({ data: { inspectorId: users.INSPECTOR.id, reviewerId: users.REVIEWER.id, inspectionType: 'Construction Stage', propertyType: 'Residential House', jobNo: `vic ${tag}`, status: 'IN_REVIEW' } });
  const token = (role: Role) => signAccessToken({ sub: users[role].id, role, tv: 0 }, 15);

  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = (role: Role, method: string, path: string, body?: unknown) =>
    fetch(base + path, {
      method,
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
      headers: { Authorization: `Bearer ${token(role)}`, ...(body !== undefined && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
    });
  const form = async (fields: Record<string, string>, file = true) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    if (file) f.append('file', new Blob([new Uint8Array(await asDocx(OFFICE))]), 'frame.docx');
    return f;
  };
  const created: string[] = [];

  try {
    // The admin uploads, reads, edits and checks it.
    const up = await call('ADMIN', 'POST', '/previous-stage/reports', await form({ target: 'lock_up', clientText: '1. Crack in the porch.\n2. Roof sarking torn.' }));
    assert.ok([201, 202].includes(up.status), String(up.status));
    const id = ((await up.json()) as { report: { id: string } }).report.id;
    created.push(id);
    let report: { status: string; defects: unknown[]; notes: unknown[]; clientIssues: unknown[]; version: number } = { status: 'processing', defects: [], notes: [], clientIssues: [], version: 0 };
    for (let i = 0; i < 60 && report.status === 'processing'; i++) {
      report = ((await (await call('ADMIN', 'GET', `/previous-stage/reports/${id}`)).json()) as { report: typeof report }).report;
      if (report.status === 'processing') await new Promise((r) => setTimeout(r, 250));
    }
    assert.equal(report.status, 'draft');

    // Every office route, as every role that is not the office: 403, and nothing changes.
    const otherId = randomUUID();
    const officeRoutes: [string, string, () => Promise<unknown>][] = [
      ['GET', '/previous-stage/reports', async () => undefined],
      ['POST', '/previous-stage/reports', () => form({ target: 'fixing', clientText: 'x point one' })],
      ['POST', '/previous-stage/split-client-issues', async () => ({ text: '1. a crack\n2. a leak' })],
      ['GET', `/previous-stage/reports/${id}`, async () => undefined],
      ['PATCH', `/previous-stage/reports/${id}`, async () => ({ checked: true })],
      ['PATCH', `/previous-stage/reports/${id}`, async () => ({ defects: [...report.defects].reverse() })],
      ['PATCH', `/previous-stage/reports/${id}`, async () => ({ clientIssues: [] })],
      ['POST', `/previous-stage/reports/${id}/unlink`, async () => undefined],
      ['DELETE', `/previous-stage/reports/${id}`, async () => undefined],
      ['GET', `/previous-stage/reports/${otherId}`, async () => undefined],
    ];
    for (const role of ['REVIEWER', 'INSPECTOR', 'CLIENT', 'FIELD_USER'] as const) {
      for (const [method, path, body] of officeRoutes) {
        const r = await call(role, method, path, await body());
        assert.equal(r.status, 403, `${role} ${method} ${path}: ${r.status}`);
      }
    }
    const unchanged = await prisma.previousStageReport.findUniqueOrThrow({ where: { id } });
    assert.equal(unchanged.status, 'draft');
    assert.equal(unchanged.version, report.version);
    assert.equal(await prisma.previousStageReport.count({ where: { target: 'fixing', createdAt: { gte: unchanged.createdAt } } }), 0);

    // Client Services can do all of it, as the admin does.
    for (const [method, path, body] of officeRoutes) {
      if (method !== 'GET' && path.includes(id)) continue; // the admin's own steps below
      const r = await call('CLIENT_SERVICES', method, path, await body());
      assert.equal(r.status, path.includes(otherId) ? 404 : path.endsWith('/reports') && method === 'POST' ? 202 : 200, `${method} ${path}: ${r.status}`);
      if (r.status === 202) created.push(((await r.json()) as { report: { id: string } }).report.id);
    }

    // The admin can do all of it.
    assert.equal((await call('ADMIN', 'GET', '/previous-stage/reports')).status, 200);
    assert.equal((await call('ADMIN', 'POST', '/previous-stage/split-client-issues', { text: '1. a crack\n2. a leak' })).status, 200);
    const checked = await call('ADMIN', 'PATCH', `/previous-stage/reports/${id}`, { defects: [...report.defects].reverse(), checked: true });
    assert.equal(checked.status, 200);

    // The inspector links it from the phone (their own routes, not office ones).
    const lookup = await call('INSPECTOR', 'GET', `/inspections/${inspection.id}/previous-stage?stage=lock_up`);
    assert.equal(lookup.status, 200);
    const offer = (await lookup.json()) as { state: string; reportId?: string };
    // Other checked reports of this stage left by earlier runs are offered first: say No to them.
    let state = offer;
    for (let i = 0; i < 20 && state.state === 'offer' && state.reportId !== id; i++) {
      state = (await (await call('INSPECTOR', 'POST', `/inspections/${inspection.id}/previous-stage/respond`, { reportId: state.reportId, accept: false })).json()) as typeof offer;
    }
    assert.equal(state.reportId, id);
    const yes = await call('INSPECTOR', 'POST', `/inspections/${inspection.id}/previous-stage/respond`, { reportId: id, accept: true });
    assert.equal(yes.status, 200);
    assert.equal(((await yes.json()) as { state: string }).state, 'linked');

    // The inspection's reviewer still sees it on the review page (the viewer route), but still may not open or change it as the office.
    const view = await call('REVIEWER', 'GET', `/web/inspections/${inspection.id}/previous-stage`);
    assert.equal(view.status, 200);
    assert.equal(((await view.json()) as { report: { id: string } | null }).report?.id, id);
    assert.equal((await call('REVIEWER', 'POST', `/previous-stage/reports/${id}/unlink`)).status, 403);
    assert.equal((await call('REVIEWER', 'GET', `/previous-stage/reports/${id}`)).status, 403);

    // The admin can unlink and delete it.
    assert.equal((await call('ADMIN', 'POST', `/previous-stage/reports/${id}/unlink`)).status, 200);
    assert.equal((await call('ADMIN', 'DELETE', `/previous-stage/reports/${id}`)).status, 200);
    created.length = 0;
  } finally {
    server.close();
    // The audit entries are written in the background: let them finish before the database connection closes.
    await drainAudit();
    if (created.length) await prisma.previousStageReport.deleteMany({ where: { id: { in: created } } });
    await prisma.inspection.deleteMany({ where: { id: inspection.id } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
