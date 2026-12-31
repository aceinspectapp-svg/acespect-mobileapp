/**
 * The report made in the background once the review is finished (reportPrepare.ts), through the real approval routes, against a real
 * PostgreSQL database. Skipped unless TEST_DATABASE_URL points at a local scratch database that has had `prisma migrate deploy` run on it.
 * It creates its own users and inspection, tagged by a unique suffix, and removes them afterwards. No report is printed: the two files
 * are made by stand-ins that note when they are asked for (reportStart.ts, reportMakers).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : 'set TEST_DATABASE_URL to run';

async function setUp() {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('../../lib/prisma');
  // No website runs in this test: its build version, as the deployed site's version.json would give it (reportWebVersion.ts).
  (await import('../../lib/reportWebVersion')).reportWebVersion.read = async () => 'abc0000000000000001';
  const { createApp } = await import('../../app');
  const { signAccessToken } = await import('../../utils/jwt');
  const { reportMakers } = await import('./reportStart');
  const { prepareSettings, preparedIdle } = await import('./reportPrepare');
  const jobs = await import('../../lib/reportJobs');
  const tag = `rp${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const mk = (role: 'REVIEWER' | 'INSPECTOR') => prisma.user.create({ data: { email: `${tag}-${role.toLowerCase()}@example.test`, name: `${tag} ${role}`, role, passwordHash: 'x' } });
  const [reviewer, inspector] = [await mk('REVIEWER'), await mk('INSPECTOR')];
  const inspection = await prisma.inspection.create({ data: {
    inspectorId: inspector.id, reviewerId: reviewer.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}`,
    status: 'IN_REVIEW', submittedAt: new Date(), client: 'A client',
    sections: { create: [
      { key: 'job-info', name: 'Job Information', order: 0, reviewStatus: 'APPROVED' },
      { key: 'fences', name: 'Fences', order: 1, reviewStatus: 'PENDING', reportText: 'The front fence was in fair condition.' },
      { key: 'driveway', name: 'Driveway', order: 2, reviewStatus: 'PENDING', reportText: 'The driveway was in fair condition.' },
    ] },
  }, include: { sections: true } });
  const id = inspection.id;
  const section = (key: string) => inspection.sections.find((s) => s.key === key)!;

  // The files, made by stand-ins: each call is noted, and each waits until the test lets it finish (or fail).
  type Call = { format: 'docx' | 'pdf'; inspectionId: string; at: number; finish: (ok?: boolean) => void };
  const calls: Call[] = [];
  const saved = { ...reportMakers };
  const maker = (format: 'docx' | 'pdf') => (inspectionId: string) =>
    new Promise<Buffer>((resolve, reject) => {
      calls.push({ format, inspectionId, at: Date.now(), finish: (ok = true) => (ok ? resolve(Buffer.from(`${format} file`)) : reject(new Error(`${format} could not be made`))) });
    });
  reportMakers.docx = maker('docx') as unknown as typeof reportMakers.docx;
  reportMakers.pdf = maker('pdf') as unknown as typeof reportMakers.pdf;
  const settings = { ...prepareSettings };
  prepareSettings.delayMs = 80;
  prepareSettings.pollMs = 30;

  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const headers = { Authorization: `Bearer ${signAccessToken({ sub: reviewer.id, role: 'REVIEWER', tv: 0 }, 15)}`, 'Content-Type': 'application/json' };
  const approve = (key: string) => fetch(`${base}/web/sections/${section(key).id}`, { method: 'PATCH', headers, body: JSON.stringify({ reviewStatus: 'approved' }) });
  const reopen = (key: string) => fetch(`${base}/web/sections/${section(key).id}`, { method: 'PATCH', headers, body: JSON.stringify({ reviewStatus: 'pending' }) });
  const approveAll = () => fetch(`${base}/web/inspections/${id}/approve-all`, { method: 'POST', headers });
  /** Waits until `n` files have been asked for (or fails after a while). */
  const until = async (n: number, what: string) => {
    for (let i = 0; i < 200 && calls.length < n; i++) await new Promise((r) => setTimeout(r, 20));
    assert.ok(calls.length >= n, `${what}: ${calls.length} of ${n} files asked for`);
  };
  const settle = () => new Promise((r) => setTimeout(r, 300));
  const cleanUp = async () => {
    Object.assign(reportMakers, saved);
    Object.assign(prepareSettings, settings);
    jobs.clearReportJobs();
    server.close();
    await prisma.inspection.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } }).catch(() => undefined);
  };
  return { prisma, id, section, calls, approve, reopen, approveAll, until, settle, preparedIdle, jobs, base, headers, cleanUp };
}

test('approving the last section makes the Word file and then the PDF in the background; approving does not wait for them', { skip }, async () => {
  const t = await setUp();
  try {
    // Not the last section: nothing is made.
    assert.equal((await t.approve('fences')).status, 200);
    await t.settle();
    assert.equal(t.calls.length, 0, 'the review is not finished yet');

    // The last one: the approval answers at once, and the Word file is asked for afterwards.
    const answered = Date.now();
    assert.equal((await t.approve('driveway')).status, 200);
    await t.until(1, 'Word');
    assert.deepEqual(t.calls.map((c) => c.format), ['docx']);
    assert.ok(t.calls[0]!.at >= answered, 'started after the approval had answered');
    await t.settle();
    assert.equal(t.calls.length, 1, 'the PDF waits for the Word file');
    t.calls[0]!.finish();
    await t.until(2, 'PDF');
    assert.deepEqual(t.calls.map((c) => c.format), ['docx', 'pdf']);
    t.calls[1]!.finish();
    await t.preparedIdle(t.id);

    // The download then gets that very file at once.
    const res = await fetch(`${t.base}/inspections/${t.id}/report-jobs`, { method: 'POST', headers: t.headers, body: JSON.stringify({ format: 'pdf' }) });
    const { job } = (await res.json()) as { job: { reused?: boolean; state: string } };
    assert.equal(job.reused, true);
    assert.equal(job.state, 'done');
    assert.equal(t.calls.length, 2, 'nothing made again');
  } finally {
    await t.cleanUp();
  }
});

test('two approvals close together, or an approval while it is being made, never make two files of the same data', { skip }, async () => {
  const t = await setUp();
  try {
    await t.prisma.section.updateMany({ where: { inspectionId: t.id }, data: { reviewStatus: 'APPROVED' } });
    const [a, b] = await Promise.all([t.approveAll(), t.approve('fences')]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);
    await t.until(1, 'Word');
    // While the Word file is being made, another approval (the data is the same): the run that follows joins or reuses it.
    assert.equal((await t.approveAll()).status, 200);
    await t.settle();
    assert.equal(t.calls.length, 1);
    t.calls[0]!.finish();
    await t.until(2, 'PDF');
    t.calls[1]!.finish();
    await t.preparedIdle(t.id);
    await t.settle();
    assert.deepEqual(t.calls.map((c) => c.format), ['docx', 'pdf'], 'one of each, however many approvals');
  } finally {
    await t.cleanUp();
  }
});

test('a server busy with another report: the file waits and starts once it is free (it is not skipped)', { skip }, async () => {
  const t = await setUp();
  try {
    let other!: (b: Buffer) => void;
    t.jobs.startReportJob({ inspectionId: randomUUID(), format: 'pdf', userId: 'someone', fileName: 'x.pdf', make: () => new Promise<Buffer>((r) => { other = r; }) });
    await t.prisma.section.updateMany({ where: { inspectionId: t.id }, data: { reviewStatus: 'APPROVED' } });
    assert.equal((await t.approve('fences')).status, 200);
    await t.settle();
    assert.equal(t.calls.length, 0, 'waiting while another report is being made');
    other(Buffer.from('x'));
    await t.until(1, 'Word, once the server is free');
    assert.equal(t.calls[0]!.format, 'docx');
    t.calls[0]!.finish();
    await t.until(2, 'PDF');
    t.calls[1]!.finish();
    await t.preparedIdle(t.id);
  } finally {
    await t.cleanUp();
  }
});

test('a change while the file is being made: that file is never handed out; when everything is approved again it is made again', { skip }, async () => {
  const t = await setUp();
  try {
    await t.prisma.section.updateMany({ where: { inspectionId: t.id }, data: { reviewStatus: 'APPROVED' } });
    assert.equal((await t.approve('fences')).status, 200);
    await t.until(1, 'Word');
    // The reviewer reopens a section while the Word file is being made.
    assert.equal((await t.reopen('driveway')).status, 200);
    t.calls[0]!.finish();
    await t.preparedIdle(t.id);
    await t.settle();
    assert.equal(t.calls.length, 1, 'no PDF made from a review that is not finished');
    assert.equal(t.jobs.reportsInProgress(), 0);

    // The finished, out-of-date file is not handed out to a download: it is made again.
    await t.prisma.section.updateMany({ where: { inspectionId: t.id }, data: { reviewStatus: 'APPROVED' } });
    const ask = await fetch(`${t.base}/inspections/${t.id}/report-jobs`, { method: 'POST', headers: t.headers, body: JSON.stringify({ format: 'docx' }) });
    const asked = (await ask.json()) as { job: { id: string; reused?: boolean } };
    assert.notEqual(asked.job.reused, true, 'the out-of-date file is not handed out');
    await t.until(2, 'Word made again for the download');
    t.calls[1]!.finish();
    await t.settle();

    // Approved again (the last approval): made again, Word then PDF.
    assert.equal((await t.reopen('driveway')).status, 200);
    assert.equal((await t.approve('driveway')).status, 200);
    await t.until(3, 'Word after approving again');
    assert.equal(t.calls[2]!.format, 'docx');
    t.calls[2]!.finish();
    await t.until(4, 'PDF after approving again');
    assert.equal(t.calls[3]!.format, 'pdf');
    t.calls[3]!.finish();
    await t.preparedIdle(t.id);
  } finally {
    await t.cleanUp();
  }
});

test('an out-of-date file asked for by its own job is refused with REPORT_OUTDATED', { skip }, async () => {
  const t = await setUp();
  try {
    await t.prisma.section.updateMany({ where: { inspectionId: t.id }, data: { reviewStatus: 'APPROVED' } });
    const ask = await fetch(`${t.base}/inspections/${t.id}/report-jobs`, { method: 'POST', headers: t.headers, body: JSON.stringify({ format: 'pdf' }) });
    const { job } = (await ask.json()) as { job: { id: string } };
    await t.until(1, 'PDF');
    await t.prisma.inspection.update({ where: { id: t.id }, data: { client: 'Another client' } }); // printed in the header
    t.calls[0]!.finish();
    await t.settle();
    const file = await fetch(`${t.base}/inspections/${t.id}/report-jobs/${job.id}/file`, { headers: t.headers });
    assert.equal(file.status, 409);
    assert.equal(((await file.json()) as { error: { code: string } }).error.code, 'REPORT_OUTDATED');
  } finally {
    await t.cleanUp();
  }
});

test('nothing is made while the report is locked by a final version, when it is switched off, or when the Word file failed (and approving still works)', { skip }, async () => {
  const t = await setUp();
  const { reportLock } = await import('../../lib/reportLock');
  const count = reportLock.countListed;
  const before = process.env.REPORT_PREPARE;
  try {
    await t.prisma.section.updateMany({ where: { inspectionId: t.id }, data: { reviewStatus: 'APPROVED' } });
    reportLock.countListed = async () => 1;
    assert.equal((await t.approveAll()).status, 200);
    await t.preparedIdle(t.id);
    await t.settle();
    assert.equal(t.calls.length, 0, 'locked: nothing made');
    reportLock.countListed = count;

    process.env.REPORT_PREPARE = 'off';
    assert.equal((await t.approveAll()).status, 200);
    await t.settle();
    assert.equal(t.calls.length, 0, 'switched off: nothing made');
    delete process.env.REPORT_PREPARE;

    assert.equal((await t.approveAll()).status, 200);
    await t.until(1, 'Word');
    t.calls[0]!.finish(false);
    await t.preparedIdle(t.id);
    await t.settle();
    assert.equal(t.calls.length, 1, 'the Word file failed: no PDF after it');
  } finally {
    reportLock.countListed = count;
    if (before === undefined) delete process.env.REPORT_PREPARE;
    else process.env.REPORT_PREPARE = before;
    await t.cleanUp();
  }
});

test('a web deploy: a file made by the earlier website is not handed out after it; a website version that cannot be read: made again, and the asker still gets it', { skip }, async () => {
  const t = await setUp();
  const { reportWebVersion } = await import('../../lib/reportWebVersion');
  const { reportStamp } = await import('../../lib/reportStamp');
  const ask = async (format: 'pdf' | 'docx') => {
    const res = await fetch(`${t.base}/inspections/${t.id}/report-jobs`, { method: 'POST', headers: t.headers, body: JSON.stringify({ format }) });
    return ((await res.json()) as { job: { id: string; reused?: boolean; state: string } }).job;
  };
  const download = (jobId: string) => fetch(`${t.base}/inspections/${t.id}/report-jobs/${jobId}/file`, { headers: t.headers });
  try {
    await t.prisma.section.updateMany({ where: { inspectionId: t.id }, data: { reviewStatus: 'APPROVED' } });
    const v1 = (await reportStamp(t.id)).stamp;
    assert.ok(v1);
    const first = await ask('pdf');
    await t.until(1, 'PDF');
    t.calls[0]!.finish();
    await t.settle();
    assert.equal((await ask('pdf')).reused, true, 'the same website: handed out again');

    // The website is deployed again: a new fingerprint, and the earlier file is not handed out.
    reportWebVersion.read = async () => 'abc0000000000000002';
    assert.notEqual((await reportStamp(t.id)).stamp, v1);
    const after = await ask('pdf');
    assert.notEqual(after.reused, true);
    assert.notEqual(after.id, first.id);
    await t.until(2, 'PDF made again after the deploy');
    t.calls[1]!.finish();
    await t.settle();

    // Deployed while a file is being made: that file is out of date.
    const during = await ask('docx');
    await t.until(3, 'Word');
    reportWebVersion.read = async () => 'abc0000000000000003';
    t.calls[2]!.finish();
    await t.settle();
    assert.equal(((await (await download(during.id)).json()) as { error: { code: string } }).error.code, 'REPORT_OUTDATED');

    // The version cannot be read: no fingerprint; each request makes the file, and the person who asked gets it.
    reportWebVersion.read = async () => null;
    assert.equal((await reportStamp(t.id)).stamp, undefined);
    const blind = await ask('pdf');
    await t.until(4, 'PDF without a website version');
    t.calls[3]!.finish();
    await t.settle();
    const got = await download(blind.id);
    assert.equal(got.status, 200, 'the person who asked gets the file');
    assert.equal(Buffer.from(await got.arrayBuffer()).toString(), 'pdf file');
    const again = await ask('pdf');
    assert.notEqual(again.reused, true, 'but it is never handed out again');
    await t.until(5, 'made again');
    t.calls[4]!.finish();
    await t.settle();

    // Readable when the job starts, unreadable when it is done: given to the asker, never handed out again.
    reportWebVersion.read = async () => 'abc0000000000000003';
    const half = await ask('docx');
    await t.until(6, 'Word');
    reportWebVersion.read = async () => null;
    t.calls[5]!.finish();
    await t.settle();
    assert.equal((await download(half.id)).status, 200);
    reportWebVersion.read = async () => 'abc0000000000000003';
    assert.notEqual((await ask('docx')).reused, true);
    await t.until(7, 'made again');
    t.calls[6]!.finish();
    await t.settle();
  } finally {
    reportWebVersion.read = async () => 'abc0000000000000001';
    await t.cleanUp();
  }
});
