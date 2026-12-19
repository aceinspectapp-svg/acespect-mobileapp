import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { ApiError } from '../utils/ApiError';
import { FILE_TTL_MS, clearReportJobs, getReportJob, jobStatus, reportsInProgress, startReportJob, sweepReportJobs, writeTestFile, type MakeReport } from './reportJobs';

afterEach(() => clearReportJobs());

const settle = () => new Promise((r) => setTimeout(r, 10));
/** A report that waits until `finish` is called, telling each stage first. */
function controllable() {
  let finish!: (b: Buffer) => void, fail!: (e: unknown) => void;
  let tell!: Parameters<MakeReport>[0];
  const make: MakeReport = (onStage) => {
    tell = onStage;
    return new Promise<Buffer>((res, rej) => { finish = res; fail = rej; });
  };
  return { make, finish: (b: Buffer) => finish(b), fail: (e: unknown) => fail(e), stage: (...a: Parameters<Parameters<MakeReport>[0]>) => tell(...a) };
}

const INSP = '11111111-1111-4111-8111-111111111111';
const input = (make: MakeReport, format: 'pdf' | 'docx' = 'pdf') => ({ inspectionId: INSP, format, userId: 'u1', fileName: `V1-construction-report.${format}`, meta: { kind: 'construction' }, make });

test('a report is made in the background: waiting → stages → done, then the file is there to download', async () => {
  const c = controllable();
  const { job, joined } = startReportJob(input(c.make));
  assert.equal(joined, false);
  assert.equal(jobStatus(job).state, 'opening', 'a new job is opening the report until it is known to be queued');
  c.stage('waiting');
  assert.equal(jobStatus(job).state, 'waiting');
  const photos = { failed: [], missing: [], pending: () => 3, stats: () => ({ requested: 10, loaded: 7, firstAt: 1, lastAt: 2 }) };
  c.stage('opening', photos);
  assert.equal(jobStatus(job).state, 'opening');
  assert.deepEqual(jobStatus(job).photos, { requested: 10, loaded: 7 });
  c.stage('printing');
  assert.equal(jobStatus(job).state, 'printing');
  c.finish(Buffer.from('%PDF-1.7 test'));
  await settle();
  const done = getReportJob(INSP, job.id)!;
  assert.equal(done.state, 'done');
  assert.equal(done.bytes, 13);
  assert.match(done.sha256!, /^[0-9a-f]{64}$/);
  assert.equal(readFileSync(done.path!, 'utf8'), '%PDF-1.7 test');
  assert.equal(jobStatus(done).fileName, 'V1-construction-report.pdf');
});

test('the same report asked for again while it is being made joins that job; a finished one is not reused', async () => {
  const c = controllable();
  const first = startReportJob(input(c.make));
  const again = startReportJob(input(controllable().make));
  assert.equal(again.joined, true);
  assert.equal(again.job.id, first.job.id);
  // A Word file of the same inspection is its own job.
  assert.equal(startReportJob(input(controllable().make, 'docx')).joined, false);
  c.finish(Buffer.from('x'));
  await settle();
  const later = startReportJob(input(controllable().make));
  assert.equal(later.joined, false);
  assert.notEqual(later.job.id, first.job.id);
});

test('a failed report keeps its plain message and code for the web app', async () => {
  const c = controllable();
  const { job } = startReportJob(input(c.make));
  c.fail(new ApiError(502, '1 photograph could not be loaded (the server answered 500), so the report was not made.', 'REPORT_PHOTOS_FAILED'));
  await settle();
  assert.equal(job.state, 'failed');
  assert.deepEqual(jobStatus(job).error, { message: '1 photograph could not be loaded (the server answered 500), so the report was not made.', code: 'REPORT_PHOTOS_FAILED' });
  assert.equal(job.error!.status, 502);
  // An unexpected error still gives a message (and never a stack).
  const d = controllable();
  const other = startReportJob(input(d.make));
  d.fail(new Error('Target closed\n    at Page.pdf'));
  await settle();
  assert.equal(other.job.error!.code, 'REPORT_FAILED');
  assert.equal(other.job.error!.message, 'The report could not be made. Reason: Target closed');
});

test('a job is only found under its own inspection', () => {
  const { job } = startReportJob(input(controllable().make));
  assert.ok(getReportJob(INSP, job.id));
  assert.equal(getReportJob('22222222-2222-4222-8222-222222222222', job.id), undefined);
  assert.equal(getReportJob(INSP, 'nope'), undefined);
});

test('finished files are removed after their time, with files an earlier server run left behind', async () => {
  const c = controllable();
  const { job } = startReportJob(input(c.make));
  c.finish(Buffer.from('x'));
  await settle();
  const path = job.path!;
  const leftover = writeTestFile('old-run.pdf', Date.now() - FILE_TTL_MS - 60_000);
  sweepReportJobs(Date.now());
  assert.ok(existsSync(path), 'a fresh file is kept');
  assert.ok(!existsSync(leftover), 'an old leftover is removed');
  sweepReportJobs(Date.now() + FILE_TTL_MS + 1000);
  assert.ok(!existsSync(path));
  assert.equal(getReportJob(INSP, job.id), undefined);
});

test('a finished file is handed out again while the inspection is unchanged (same fingerprint), and made again once it has changed', async () => {
  const c = controllable();
  const first = startReportJob({ ...input(c.make), stamp: 'S1' });
  c.finish(Buffer.from('%PDF first'));
  await first.job.settled;
  let made = 0;
  const again = startReportJob({ ...input(() => { made++; return Promise.resolve(Buffer.from('x')); }), stamp: 'S1' });
  assert.equal(again.reused, true);
  assert.equal(again.job.id, first.job.id, 'the same finished job, so the download is immediate');
  assert.equal(jobStatus(again.job, { reused: again.reused }).reused, true);
  assert.equal(jobStatus(again.job).state, 'done');
  assert.equal(made, 0, 'nothing is made again');
  // The inspection changed (another fingerprint): made again.
  const changed = startReportJob({ ...input(() => { made++; return Promise.resolve(Buffer.from('%PDF second')); }), stamp: 'S2' });
  assert.equal(changed.joined, false);
  assert.equal(changed.reused, undefined);
  await changed.job.settled;
  assert.equal(made, 1);
  assert.equal(readFileSync(changed.job.path!, 'utf8'), '%PDF second');
  // The other format is never handed out for this one.
  assert.equal(startReportJob({ ...input(controllable().make, 'docx'), stamp: 'S2' }).reused, undefined);
});

test('a file without a fingerprint, past its time, or gone from the disk is not handed out again', async () => {
  const none = startReportJob(input(() => Promise.resolve(Buffer.from('a'))));
  await none.job.settled;
  assert.equal(startReportJob(input(controllable().make)).reused, undefined, 'no fingerprint: never handed out again (as before)');
  clearReportJobs();
  const old = startReportJob({ ...input(() => Promise.resolve(Buffer.from('b'))), stamp: 'S1' });
  await old.job.settled;
  old.job.finishedAt = Date.now() - FILE_TTL_MS - 1;
  assert.equal(startReportJob({ ...input(controllable().make), stamp: 'S1' }).reused, undefined, 'past its 30 minutes');
  clearReportJobs();
  const gone = startReportJob({ ...input(() => Promise.resolve(Buffer.from('c'))), stamp: 'S1' });
  await gone.job.settled;
  rmSync(gone.job.path!);
  assert.equal(startReportJob({ ...input(controllable().make), stamp: 'S1' }).reused, undefined, 'its file is gone');
});

test('a report being made from an older fingerprint is not joined: the current one is made beside it', async () => {
  const older = controllable();
  const first = startReportJob({ ...input(older.make), stamp: 'S1' });
  const same = startReportJob({ ...input(controllable().make), stamp: 'S1' });
  assert.equal(same.joined, true);
  assert.equal(same.job.id, first.job.id, 'the same fingerprint joins as before');
  const newer = startReportJob({ ...input(controllable().make), stamp: 'S2' });
  assert.equal(newer.joined, false);
  assert.notEqual(newer.job.id, first.job.id);
  assert.equal(reportsInProgress(), 2);
  older.finish(Buffer.from('x'));
  await first.job.settled;
  assert.equal(reportsInProgress(), 1, 'a finished one is no longer counted');
});

test('settled: resolves when the job is done and when it has failed', async () => {
  const c = controllable();
  const { job } = startReportJob(input(c.make));
  c.fail(new ApiError(409, 'locked', 'REPORT_LOCKED'));
  await job.settled;
  assert.equal(job.state, 'failed');
  assert.equal(job.error?.code, 'REPORT_LOCKED');
  assert.equal(reportsInProgress(), 0);
});
