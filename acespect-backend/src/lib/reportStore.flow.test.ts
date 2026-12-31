/**
 * Finished report files kept in the Blob store (reportStore.ts), through the real report routes, against a real PostgreSQL database.
 * Skipped unless TEST_DATABASE_URL points at a local scratch database that has had `prisma migrate deploy` run on it. The Blob container
 * is replaced by an in-memory one (reportStoreBackend), and the files by stand-ins (reportStart.ts, reportMakers): no report is printed.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : 'set TEST_DATABASE_URL to run';

type Entry = { data: Buffer; metadata: Record<string, string>; lastModified: Date };

async function setUp() {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('./prisma');
  const { reportWebVersion } = await import('./reportWebVersion');
  reportWebVersion.read = async () => 'abc0000000000000001';
  const store = await import('./reportStore');
  const jobs = await import('./reportJobs');
  const { reportMakers } = await import('../modules/inspections/reportStart');
  const { createApp } = await import('../app');
  const { signAccessToken } = await import('../utils/jwt');

  // The Blob container, in memory, counting what is asked of it; each operation can be made to fail.
  const blobs = new Map<string, Entry>();
  const asked: string[] = [];
  const fail = { put: false, head: false, get: false, midway: false };
  const savedBackend = { ...store.reportStoreBackend };
  Object.assign(store.reportStoreBackend, {
    enabled: () => true,
    put: async (key: string, path: string, _type: string, metadata: Record<string, string>) => { asked.push(`put ${key}`); if (fail.put) throw new Error('put refused'); blobs.set(key, { data: readFileSync(path), metadata, lastModified: new Date() }); },
    head: async (key: string) => { asked.push(`head ${key}`); if (fail.head) throw new Error('head refused'); const b = blobs.get(key); return b ? { length: b.data.length, metadata: b.metadata } : null; },
    get: async (key: string) => {
      asked.push(`get ${key}`);
      if (fail.get) throw new Error('get refused');
      const b = blobs.get(key);
      if (!b) return null;
      if (fail.midway) return { stream: new Readable({ read() { this.push(b.data.subarray(0, 3)); this.destroy(new Error('cut off')); } }), length: b.data.length };
      return { stream: Readable.from([b.data]), length: b.data.length };
    },
    delete: async (key: string) => { asked.push(`delete ${key}`); blobs.delete(key); },
    list: async (prefix: string) => [...blobs].filter(([k]) => k.startsWith(prefix)).map(([name, b]) => ({ name, lastModified: b.lastModified })),
    names: async (prefix: string) => [...blobs.keys()].filter((k) => k.startsWith(prefix)),
  });

  const tag = `rs${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const mk = (role: 'REVIEWER' | 'INSPECTOR', n = '') => prisma.user.create({ data: { email: `${tag}-${role.toLowerCase()}${n}@example.test`, name: `${tag} ${role}${n}`, role, passwordHash: 'x' } });
  const [reviewer, other, inspector] = [await mk('REVIEWER'), await mk('REVIEWER', '2'), await mk('INSPECTOR')];
  const inspection = await prisma.inspection.create({ data: {
    inspectorId: inspector.id, reviewerId: reviewer.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}`,
    status: 'IN_REVIEW', submittedAt: new Date(), client: 'A client',
    sections: { create: [
      { key: 'job-info', name: 'Job Information', order: 0, reviewStatus: 'APPROVED' },
      { key: 'fences', name: 'Fences', order: 1, reviewStatus: 'APPROVED', reportText: 'The front fence was in fair condition.' },
    ] },
  } });
  const id = inspection.id;

  // The files: each one made is numbered, so a file handed out again can be told from one made again.
  let made = 0;
  const savedMakers = { ...reportMakers };
  reportMakers.docx = (async () => Buffer.from(`docx file ${++made}`)) as unknown as typeof reportMakers.docx;
  reportMakers.pdf = (async () => Buffer.from(`pdf file ${++made}`)) as unknown as typeof reportMakers.pdf;

  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/inspections/${id}`;
  const auth = (who: { id: string }) => ({ Authorization: `Bearer ${signAccessToken({ sub: who.id, role: 'REVIEWER', tv: 0 }, 15)}`, 'Content-Type': 'application/json' });
  const logs: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => { logs.push(a.map(String).join(' ')); };
  /** Asks for the file and downloads it, as the web app does. */
  const download = async (format: 'pdf' | 'docx' = 'pdf', who = reviewer) => {
    const start = await fetch(`${base}/report-jobs`, { method: 'POST', headers: auth(who), body: JSON.stringify({ format }) });
    if (!start.ok) return { status: start.status, code: ((await start.json()) as { error: { code: string } }).error.code };
    let { job } = (await start.json()) as { job: { id: string; state: string; reused?: boolean } };
    const ready = job.state === 'done';
    for (let i = 0; i < 100 && job.state !== 'done' && job.state !== 'failed'; i++) {
      await new Promise((r) => setTimeout(r, 10));
      job = ((await (await fetch(`${base}/report-jobs/${job.id}`, { headers: auth(who) })).json()) as { job: typeof job }).job;
    }
    const file = await fetch(`${base}/report-jobs/${job.id}/file`, { headers: auth(who) });
    const body = file.ok ? Buffer.from(await file.arrayBuffer()).toString() : ((await file.json()) as { error: { code: string } }).error.code;
    return { status: file.status, body, ready, reused: job.reused === true, jobId: job.id };
  };
  /** Lets the background storing finish. */
  const settle = () => new Promise((r) => setTimeout(r, 80));
  const restart = () => jobs.clearReportJobs(); // a restart loses the jobs and the files on disk; the store keeps its files
  const cleanUp = async () => {
    console.log = log;
    Object.assign(store.reportStoreBackend, savedBackend);
    Object.assign(reportMakers, savedMakers);
    jobs.clearReportJobs();
    server.close();
    await prisma.inspection.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } }).catch(() => undefined);
  };
  return { prisma, store, jobs, id, reviewer, other, blobs, asked, fail, logs, download, settle, restart, reportWebVersion, base, auth, cleanUp };
}

test('a file kept in Blob is handed out after a server restart, at once (already done), streamed, and only while nothing has changed', { skip }, async () => {
  const t = await setUp();
  try {
    const first = await t.download('pdf');
    assert.equal(first.body, 'pdf file 1');
    await t.settle();
    assert.equal([...t.blobs.keys()].length, 1, 'kept in the store');
    assert.match([...t.blobs.keys()][0]!, new RegExp(`^report-files/${t.id}/pdf-[0-9a-f]{64}\\.pdf$`));

    t.restart();
    const again = await t.download('pdf');
    assert.equal(again.body, 'pdf file 1', 'the same file, from the store');
    assert.equal(again.ready, true, 'done at once: no "Preparing report" step');
    assert.equal(again.reused, true);
    assert.ok(t.logs.some((l) => /\[report\] download pdf .*: reused \(stored\) · 0\.0 MB · [\d.]+s from asking/.test(l)), 'logged as reused, with its time');
    assert.ok(t.logs.some((l) => /\[report\] download pdf .*: new \(made in [\d.]+s\)/.test(l)), 'the first logged as new');

    // The inspection changes: the kept file is not handed out; the new one replaces it (only the newest is kept).
    await t.prisma.inspection.update({ where: { id: t.id }, data: { client: 'Another client' } });
    t.restart();
    const changed = await t.download('pdf');
    assert.equal(changed.body, 'pdf file 2');
    await t.settle();
    assert.equal([...t.blobs.keys()].filter((k) => k.includes('/pdf-')).length, 1, 'only the newest PDF is kept');
    assert.equal([...t.blobs.values()][0]!.data.toString(), 'pdf file 2');

    // A new website build: not handed out either.
    t.reportWebVersion.read = async () => 'abc0000000000000002';
    t.restart();
    assert.equal((await t.download('pdf')).body, 'pdf file 3');
    await t.settle();
    // Word and PDF are kept side by side.
    assert.equal((await t.download('docx')).body, 'docx file 4');
    await t.settle();
    assert.deepEqual([...t.blobs.keys()].map((k) => k.replace(/-[0-9a-f]{64}\./, '-*.')).sort(), [`report-files/${t.id}/docx-*.docx`, `report-files/${t.id}/pdf-*.pdf`]);
  } finally {
    await t.cleanUp();
  }
});

test('permission, the final-version lock and the review are checked before the store is even asked', { skip }, async () => {
  const t = await setUp();
  const { reportLock } = await import('./reportLock');
  const count = reportLock.countListed;
  try {
    await t.download('pdf');
    await t.settle();
    t.restart();
    t.asked.length = 0;
    // Another reviewer's inspection.
    const theirs = await t.download('pdf', t.other);
    assert.equal(theirs.status, 403);
    // Locked by a final version.
    reportLock.countListed = async () => 1;
    assert.equal((await t.download('pdf')).status, 423);
    reportLock.countListed = count;
    // A section reopened.
    await t.prisma.section.updateMany({ where: { inspectionId: t.id, key: 'fences' }, data: { reviewStatus: 'PENDING' } });
    assert.equal((await t.download('pdf')).status, 409);
    assert.deepEqual(t.asked, [], 'the store was not asked');
    // And a stored file's own download link, by someone who may not open the inspection.
    await t.prisma.section.updateMany({ where: { inspectionId: t.id }, data: { reviewStatus: 'APPROVED' } });
    t.restart();
    const mine = await fetch(`${t.base}/report-jobs`, { method: 'POST', headers: t.auth(t.reviewer), body: JSON.stringify({ format: 'pdf' }) });
    const { job } = (await mine.json()) as { job: { id: string } };
    const file = await fetch(`${t.base}/report-jobs/${job.id}/file`, { headers: t.auth(t.other) });
    assert.equal(file.status, 403);
  } finally {
    reportLock.countListed = count;
    await t.cleanUp();
  }
});

test('the store failing: the file is made as before (lookup), still handed to the asker (storing), and made again (reading)', { skip }, async () => {
  const t = await setUp();
  try {
    // Storing fails: the asker still gets the file; after a restart it is made again.
    t.fail.put = true;
    assert.equal((await t.download('pdf')).body, 'pdf file 1');
    await t.settle();
    assert.equal(t.blobs.size, 0);
    t.fail.put = false;
    t.restart();
    assert.equal((await t.download('pdf')).body, 'pdf file 2');
    await t.settle();
    assert.equal(t.blobs.size, 1);

    // The lookup fails: made as before.
    t.restart();
    t.fail.head = true;
    assert.equal((await t.download('pdf')).body, 'pdf file 3');
    t.fail.head = false;
    await t.settle();

    // Reading it fails: that download is told to ask again (the web app does, by itself), and the next request makes the file.
    t.restart();
    t.fail.get = true;
    const broken = await t.download('pdf');
    assert.equal(broken.status, 409);
    assert.equal(broken.body, 'REPORT_STORE_FAILED');
    t.fail.get = false;
    assert.equal((await t.download('pdf')).body, 'pdf file 4', 'made again, not read from the store that failed');
    await t.settle();

    // Cut off half-way: the download breaks off, and the next request makes the file again.
    t.restart();
    t.fail.midway = true;
    await assert.rejects(t.download('pdf'));
    t.fail.midway = false;
    assert.equal((await t.download('pdf')).body, 'pdf file 5');
  } finally {
    await t.cleanUp();
  }
});

test('clean-up: files older than 90 days, all but the newest of an inspection and format, and those of deleted inspections; deleting an inspection deletes its files', { skip }, async () => {
  const t = await setUp();
  try {
    const day = 24 * 60 * 60_000;
    const now = Date.now();
    const put = (key: string, ageDays: number) => t.blobs.set(key, { data: Buffer.from('x'), metadata: {}, lastModified: new Date(now - ageDays * day) });
    const gone = '00000000-0000-4000-8000-000000000000';
    put(`report-files/${t.id}/pdf-${'a'.repeat(64)}.pdf`, 1); // the newest PDF: kept
    put(`report-files/${t.id}/pdf-${'b'.repeat(64)}.pdf`, 3); // an older PDF: superseded
    put(`report-files/${t.id}/docx-${'c'.repeat(64)}.docx`, 91); // the only Word file, but older than 90 days
    put(`report-files/${gone}/pdf-${'d'.repeat(64)}.pdf`, 1); // an inspection that no longer exists
    put('final-reports/x/v1.docx', 400); // not a report file: never touched
    const swept = await t.store.sweepStoredReports(now);
    assert.deepEqual(swept, { old: 1, superseded: 1, orphaned: 1 });
    assert.deepEqual([...t.blobs.keys()].sort(), ['final-reports/x/v1.docx', `report-files/${t.id}/pdf-${'a'.repeat(64)}.pdf`]);

    // The number of days is a setting.
    t.store.reportStoreSettings.days = 0.5;
    assert.deepEqual(await t.store.sweepStoredReports(now), { old: 1, superseded: 0, orphaned: 0 });
    t.store.reportStoreSettings.days = 90;

    put(`report-files/${t.id}/pdf-${'e'.repeat(64)}.pdf`, 0);
    put(`report-files/${t.id}/docx-${'f'.repeat(64)}.docx`, 0);
    await t.store.deleteStoredReports(t.id);
    assert.deepEqual([...t.blobs.keys()], ['final-reports/x/v1.docx'], 'an inspection deleted: its files go');
  } finally {
    await t.cleanUp();
  }
});
