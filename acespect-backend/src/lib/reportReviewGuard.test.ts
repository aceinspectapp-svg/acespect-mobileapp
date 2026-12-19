import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { NextFunction, Request, RequestHandler, Response } from 'express';

process.env.DATABASE_URL ||= 'postgresql://x:x@localhost:5432/x';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

const ID = '11111111-2222-4333-8444-555555555555';
const ROLES = ['ADMIN', 'REVIEWER'];
const MESSAGE = "This inspection hasn't been reviewed yet. The report can be generated once the review is complete.";
const WITH_INSPECTOR = 'This inspection has been returned to the inspector. The report can be generated once it is resubmitted and reviewed.';
type Sec = { key: string; name: string; reviewStatus: string };
const sec = (key: string, name: string, reviewStatus: string): Sec => ({ key, name, reviewStatus });

const REVIEWED: Sec[] = [sec('job-info', 'Job Information', 'PENDING'), sec('elevations', 'Elevations', 'APPROVED'), sec('fences', 'Fences', 'APPROVED')];
const PENDING: Sec[] = [sec('job-info', 'Job Information', 'APPROVED'), sec('elevations', 'Elevations', 'APPROVED'), sec('fences', 'Fences', 'PENDING')];
const REVISION: Sec[] = [sec('job-info', 'Job Information', 'APPROVED'), sec('elevations', 'Elevations', 'REVISION_REQUESTED'), sec('fences', 'Fences', 'APPROVED')];

/** The four report routes, guarded exactly as inspections.routes.ts guards them (lock, then review), the report itself a stub. */
async function start(sections: () => Sec[], listed: () => number = () => 0, status = 'SUBMITTED') {
  const express = (await import('express')).default;
  const { reportLock, requireReportUnlocked } = await import('./reportLock');
  const { reportReviewSource, requireReportReviewed } = await import('./reportReviewGuard');
  reportLock.countListed = async () => listed();
  reportReviewSource.inspection = async () => ({ status, sections: sections() });
  const fakeAuth: RequestHandler = (req, _res, next) => { req.user = { id: 'u', role: String(req.headers['x-test-role']) }; next(); };
  const made: RequestHandler = (_req, res) => { res.status(200).send('report'); };
  const app = express();
  app.get('/inspections/:id/report.pdf', fakeAuth, requireReportUnlocked, requireReportReviewed, made);
  app.get('/inspections/:id/report.docx', fakeAuth, requireReportUnlocked, requireReportReviewed, made);
  app.post('/inspections/:id/report-jobs', fakeAuth, requireReportUnlocked, requireReportReviewed, made);
  app.get('/inspections/:id/report-jobs/:jobId/file', fakeAuth, requireReportUnlocked, requireReportReviewed, made);
  app.use((err: { statusCode?: number; code?: string; message: string; details?: unknown }, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err.statusCode ?? 500).json({ error: { message: err.message, code: err.code, details: err.details } });
  });
  const server: Server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/inspections/${ID}`;
  const routes: [string, string][] = [['GET', '/report.pdf'], ['GET', '/report.docx'], ['POST', '/report-jobs'], ['GET', '/report-jobs/22222222-2222-4333-8444-555555555555/file']];
  return { base, routes, close: () => server.close() };
}

test('the four report routes check the review in the real inspections router (after sign-in and the lock, before the handler)', async () => {
  const { inspectionsRouter } = await import('../modules/inspections/inspections.routes');
  const { requireReportUnlocked } = await import('./reportLock');
  const { requireReportReviewed } = await import('./reportReviewGuard');
  const { requireAuth } = await import('../middleware/auth');
  type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] } };
  const stack = (inspectionsRouter as unknown as { stack: Layer[] }).stack;
  for (const [method, path] of [['get', '/:id/report.pdf'], ['get', '/:id/report.docx'], ['post', '/:id/report-jobs'], ['post', '/:id/report-jobs/prepare'], ['get', '/:id/report-jobs/:jobId/file']] as const) {
    const handles = stack.find((l) => l.route?.path === path && l.route.methods[method])!.route!.stack.map((h) => h.handle);
    assert.deepEqual(handles.slice(0, 3), [requireAuth, requireReportUnlocked, requireReportReviewed], path);
    assert.equal(handles.length, 4, `${path}: then the report handler`);
  }
  // Nothing else in the router uses it (job progress, photos zips, final versions ... stay as they were).
  const others = stack.filter((l) => l.route && !['/:id/report.pdf', '/:id/report.docx', '/:id/report-jobs', '/:id/report-jobs/prepare', '/:id/report-jobs/:jobId/file'].includes(l.route.path));
  assert.ok(others.every((l) => !l.route!.stack.some((h) => h.handle === requireReportReviewed)));
});

for (const [label, sections, notApproved] of [['a section still pending', PENDING, ['Fences']], ['a section sent back for revision', REVISION, ['Elevations']]] as const) {
  test(`with ${label}, ADMIN and REVIEWER get 409 REPORT_NOT_REVIEWED on all four routes`, async () => {
    const s = await start(() => [...sections]);
    try {
      for (const role of ROLES) {
        for (const [method, path] of s.routes) {
          const res = await fetch(s.base + path, { method, headers: { 'x-test-role': role } });
          assert.equal(res.status, 409, `${role} ${method} ${path}`);
          const body = (await res.json()) as { error: { message: string; code: string; details: { reason: string; notApproved: string[] } } };
          assert.equal(body.error.code, 'REPORT_NOT_REVIEWED');
          assert.equal(body.error.message, MESSAGE);
          assert.deepEqual(body.error.details, { reason: 'sections', notApproved });
        }
      }
    } finally { s.close(); }
  });
}

test('fully reviewed (Job Information not approved does not matter): the routes reach the report as before', async () => {
  const s = await start(() => REVIEWED);
  try {
    for (const role of ROLES) {
      for (const [method, path] of s.routes) {
        const res = await fetch(s.base + path, { method, headers: { 'x-test-role': role } });
        assert.equal(res.status, 200, `${role} ${method} ${path}`);
        assert.equal(await res.text(), 'report');
      }
    }
  } finally { s.close(); }
});

test('a locked report still answers 423 (the lock is checked first), even when not reviewed', async () => {
  const s = await start(() => PENDING, () => 1);
  try {
    for (const [method, path] of s.routes) {
      const res = await fetch(s.base + path, { method, headers: { 'x-test-role': 'ADMIN' } });
      assert.equal(res.status, 423, `${method} ${path}`);
      assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'REPORT_LOCKED');
    }
  } finally { s.close(); }
});

test('the headless report printer refuses an inspection that is not reviewed (before any browser is opened)', async () => {
  const { reportLock } = await import('./reportLock');
  const { reportReviewSource } = await import('./reportReviewGuard');
  const { withReportPage } = await import('./reportPdf');
  reportLock.countListed = async () => 0;
  reportReviewSource.inspection = async () => ({ status: 'IN_REVIEW', sections: REVISION });
  let used = false;
  await assert.rejects(
    withReportPage(ID, 'token', async () => { used = true; return 'x'; }),
    (err: { statusCode?: number; code?: string; message?: string }) => err.statusCode === 409 && err.code === 'REPORT_NOT_REVIEWED' && err.message === MESSAGE,
  );
  assert.equal(used, false, 'the report page was never opened');
});

for (const [label, sections] of [['returned to its inspector', REVIEWED], ['never sent for review', PENDING]] as const) {
  test(`a DRAFT inspection (${label}) gets 409 REPORT_NOT_REVIEWED with the "returned to the inspector" message, even with every section approved`, async () => {
    const s = await start(() => [...sections], () => 0, 'DRAFT');
    try {
      for (const role of ROLES) {
        for (const [method, path] of s.routes) {
          const res = await fetch(s.base + path, { method, headers: { 'x-test-role': role } });
          assert.equal(res.status, 409, `${role} ${method} ${path}`);
          const body = (await res.json()) as { error: { message: string; code: string; details: { reason: string; notApproved: string[] } } };
          assert.equal(body.error.code, 'REPORT_NOT_REVIEWED');
          assert.equal(body.error.message, WITH_INSPECTOR);
          assert.deepEqual(body.error.details, { reason: 'with-inspector', notApproved: [] });
        }
      }
    } finally { s.close(); }
  });
}

test('a DRAFT still answers 423 first while a final version exists', async () => {
  const s = await start(() => REVIEWED, () => 1, 'DRAFT');
  try {
    const res = await fetch(s.base + '/report.pdf', { headers: { 'x-test-role': 'ADMIN' } });
    assert.equal(res.status, 423);
  } finally { s.close(); }
});

test('the printer refuses a DRAFT before any browser is opened', async () => {
  const { reportLock } = await import('./reportLock');
  const { reportReviewSource } = await import('./reportReviewGuard');
  const { withReportPage } = await import('./reportPdf');
  reportLock.countListed = async () => 0;
  reportReviewSource.inspection = async () => ({ status: 'DRAFT', sections: REVIEWED });
  let used = false;
  await assert.rejects(
    withReportPage(ID, 'token', async () => { used = true; return 'x'; }),
    (err: { statusCode?: number; code?: string; message?: string }) => err.statusCode === 409 && err.code === 'REPORT_NOT_REVIEWED' && err.message === WITH_INSPECTOR,
  );
  assert.equal(used, false);
});

test('every other status (SUBMITTED, IN_REVIEW, APPROVED, REJECTED) with every section approved reaches the report', async () => {
  for (const status of ['SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED']) {
    const s = await start(() => REVIEWED, () => 0, status);
    try {
      assert.equal((await fetch(s.base + '/report.pdf', { headers: { 'x-test-role': 'REVIEWER' } })).status, 200, status);
    } finally { s.close(); }
  }
});

test('an unknown inspection is not refused here (the handler answers 404 as before); the guard reads status and ordered sections', async () => {
  const { reportReviewSource, assertReportReviewed } = await import('./reportReviewGuard');
  reportReviewSource.inspection = async () => null;
  await assertReportReviewed(ID);
  const src = (await import('node:fs')).readFileSync(require.resolve('./reportReviewGuard'), 'utf8');
  assert.match(src, /select: \{ status: true, sections: \{ orderBy: \{ order: 'asc' \}, select: \{ key: true, name: true, reviewStatus: true \} \} \}/);
});
