/**
 * Handing a finished report out again (reportStamp.ts, reportJobs.ts), the report page's photographs read straight from storage
 * (reportPhotoSource.ts) and the report page's "make both files ahead" request, against a real PostgreSQL database. Skipped unless
 * TEST_DATABASE_URL points at a local scratch database that has had `prisma migrate deploy` run on it. It creates its own users,
 * inspection, template and photograph, tagged by a unique suffix, and removes them afterwards. No report is printed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : 'set TEST_DATABASE_URL to run';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

async function setUp() {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('./prisma');
  // No website runs in this test: its build version, as the deployed site's version.json would give it (reportWebVersion.ts).
  (await import('./reportWebVersion')).reportWebVersion.read = async () => 'abc0000000000000001';
  const tag = `ru${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const mk = (role: 'REVIEWER' | 'INSPECTOR') => prisma.user.create({ data: { email: `${tag}-${role.toLowerCase()}@example.test`, name: `${tag} ${role}`, role, passwordHash: 'x' } });
  const [reviewer, inspector] = [await mk('REVIEWER'), await mk('INSPECTOR')];
  const inspection = await prisma.inspection.create({ data: {
    inspectorId: inspector.id, reviewerId: reviewer.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}`,
    status: 'IN_REVIEW', submittedAt: new Date(), client: 'A client',
    sections: { create: [
      { key: 'job-info', name: 'Job Information', order: 0, reviewStatus: 'APPROVED' },
      { key: 'fences', name: 'Fences', order: 1, reviewStatus: 'PENDING', reportText: 'The front fence was in fair condition.',
        damages: { create: [{ type: 'Crack', location: 'Front fence', notes: 'Hairline', order: 0 }] } },
    ] },
  }, include: { sections: { include: { damages: true } } } });
  const cleanUp = async () => {
    await prisma.inspection.deleteMany({ where: { id: inspection.id } });
    await prisma.inspectionTemplate.deleteMany({ where: { sectionKey: { startsWith: tag } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } }).catch(() => undefined);
  };
  return { prisma, tag, reviewer, inspector, inspection, cleanUp };
}

test('the fingerprint changes with whatever the report is made from, and not when the inspection is only looked at', { skip }, async () => {
  const { prisma, tag, reviewer, inspector, inspection, cleanUp } = await setUp();
  const { reportStamp } = await import('./reportStamp');
  const { createApp } = await import('../app');
  const { signAccessToken } = await import('../utils/jwt');
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const id = inspection.id;
  const stamp = async () => (await reportStamp(id)).stamp;
  try {
    const s0 = await stamp();
    assert.match(s0 ?? '', /^[0-9a-f]{64}$/);
    assert.equal(await stamp(), s0, 'the same while nothing changes');
    const read = await reportStamp(id);
    assert.equal(read.inspection?.jobNo, `VIC-${tag}`, 'the row it was made from comes with it (the file header is printed from it)');

    // Opened on the website, as the report page and the review page do: nothing changes.
    const token = signAccessToken({ sub: reviewer.id, role: 'REVIEWER', tv: 0 }, 15);
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/web/inspections/${id}`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(res.status, 200);
    assert.equal(await stamp(), s0, 'looking at an inspection is not a change');

    const seen = new Set([s0]);
    const changed = async (what: string) => {
      const s = await stamp();
      assert.ok(!seen.has(s), `${what} gives a new fingerprint`);
      seen.add(s);
    };
    const fences = inspection.sections.find((s) => s.key === 'fences')!;
    await prisma.section.update({ where: { id: fences.id }, data: { reportText: 'The front fence was in poor condition.' } });
    await changed('a section\'s report text');
    await prisma.section.update({ where: { id: fences.id }, data: { reviewStatus: 'APPROVED' } });
    await changed('a section approved');
    await prisma.damage.update({ where: { id: fences.damages[0]!.id }, data: { notes: 'Hairline, 1 mm' } });
    await changed('a defect (which has no time of change of its own)');
    await prisma.inspection.update({ where: { id }, data: { client: 'Another client' } });
    await changed('the client (printed in the header)');
    await prisma.user.update({ where: { id: inspector.id }, data: { name: `${tag} Renamed` } });
    await changed('the inspector\'s name (printed on the cover)');
    await prisma.inspectionTemplate.create({ data: { inspectionType: 'dilapidation', propertyType: 'residential_house', sectionKey: `${tag}-extra`, name: 'Test only', version: 1, fields: [], createdById: reviewer.id } });
    await changed('a template');
    assert.equal((await reportStamp(randomUUID())).stamp, 'missing');
  } finally {
    server.close();
    await cleanUp();
  }
});

test('a report photograph read straight from storage answers as the media route does: the photograph, 403 for a refused link, 404 for none', { skip }, async () => {
  const { prisma, cleanUp } = await setUp();
  const { loadReportPhotoHere } = await import('./reportPhotoSource');
  const { signMediaUrl } = await import('./mediaLinks');
  const { createApp } = await import('../app');
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  // With no storage set up (as in these tests) photographs are kept in the database (storage.ts, useDbStorage).
  const photo = await prisma.photo.create({ data: { data: PNG, contentType: 'image/png' } });
  try {
    const link = signMediaUrl(`/api/v1/media/${photo.id}`);
    const here = await loadReportPhotoHere(link, { origin: 'http://web.test' });
    assert.equal(here.status, 200);
    assert.equal(here.headers['content-type'], 'image/png');
    assert.equal(here.headers['cross-origin-resource-policy'], 'cross-origin');
    assert.deepEqual(here.body, PNG);
    // The same as the route gives over HTTP.
    const route = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${link}`);
    assert.equal(route.status, 200);
    assert.deepEqual(Buffer.from(await route.arrayBuffer()), here.body);

    const refused = await loadReportPhotoHere(`/api/v1/media/${photo.id}?e=1&s=not-a-signature`);
    assert.equal(refused.status, 403);
    assert.match(refused.body.toString(), /expired or is not valid/);
    assert.equal(refused.headers['content-type'], 'text/plain');
    const none = await loadReportPhotoHere(signMediaUrl(`/api/v1/media/${randomUUID()}`));
    assert.equal(none.status, 404);
  } finally {
    server.close();
    await prisma.photo.deleteMany({ where: { id: photo.id } });
    await cleanUp();
  }
});

test('making both files ahead: refused until the report is reviewed, like every report route; waits while the server is busy; can be switched off', { skip }, async () => {
  const { prisma, reviewer, inspection, cleanUp } = await setUp();
  const { createApp } = await import('../app');
  const { signAccessToken } = await import('../utils/jwt');
  const { clearReportJobs, startReportJob, reportsInProgress } = await import('./reportJobs');
  const { prepareSettings, preparedIdle } = await import('../modules/inspections/reportPrepare');
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const id = inspection.id;
  const prepare = () => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/inspections/${id}/report-jobs/prepare`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${signAccessToken({ sub: reviewer.id, role: 'REVIEWER', tv: 0 }, 15)}` },
  });
  const before = process.env.REPORT_PREPARE;
  const poll = prepareSettings.pollMs;
  prepareSettings.pollMs = 30;
  try {
    // Fences is still pending: refused, as the downloads are.
    const refused = await prepare();
    assert.equal(refused.status, 409);
    assert.equal(((await refused.json()) as { error: { code: string } }).error.code, 'REPORT_NOT_REVIEWED');

    await prisma.section.updateMany({ where: { inspectionId: id }, data: { reviewStatus: 'APPROVED' } });
    // Another report being made: taken on, but nothing is started until the server is free, so a person's own download never waits behind it.
    let finish!: (b: Buffer) => void;
    startReportJob({ inspectionId: randomUUID(), format: 'pdf', userId: reviewer.id, fileName: 'x.pdf', make: () => new Promise<Buffer>((r) => { finish = r; }) });
    const busy = await prepare();
    assert.equal(busy.status, 202);
    assert.deepEqual(await busy.json(), { prepared: true });
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(reportsInProgress(), 1, 'still only the other report');
    // Switched off while it waits: nothing is made once the server is free (no report is printed by this test).
    process.env.REPORT_PREPARE = 'off';
    finish(Buffer.from('x'));
    await preparedIdle(id);
    assert.equal(reportsInProgress(), 0);
    clearReportJobs();

    const off = await prepare();
    assert.equal(off.status, 200);
    assert.deepEqual(await off.json(), { prepared: false, reason: 'off' });
  } finally {
    prepareSettings.pollMs = poll;
    if (before === undefined) delete process.env.REPORT_PREPARE;
    else process.env.REPORT_PREPARE = before;
    clearReportJobs();
    server.close();
    await cleanUp();
  }
});
