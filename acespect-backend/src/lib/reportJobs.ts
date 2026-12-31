import { randomUUID, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError } from '../utils/ApiError';
import type { ReportPhotoLog } from './reportPhotos';
import type { ReportStage } from './reportPdf';

/**
 * Reports (PDF and Word) made in the background.
 *
 * A report with a few hundred photographs takes minutes to make on a small server, and a single request that long is cut off by the
 * hosting front end (Azure App Service ends a request after about 230 seconds) or given up on by the browser. So the web app asks for a
 * report to be made (a job), shows "Preparing report…" while asking every few seconds how it is going, and downloads the finished file,
 * which is then a quick request.
 *
 * Jobs live in this server process and the finished files in its temporary folder, kept for FILE_TTL_MS. That suits one running server
 * (the App Service plan has one instance): with several, a status request could reach a server that does not have the job, and the web
 * app then says the report was lost and to try again. A restart loses running jobs the same way.
 *
 * The same report asked for again while it is still being made (a double click, or two people) joins that job rather than starting a
 * second browser. A finished file is handed out again only while the inspection is unchanged since it was made: each job carries the
 * fingerprint of everything the report is made from at the time it started (reportStamp.ts), and a new request with a different
 * fingerprint makes the report again. That is what lets the report page have both files made ahead (prepareReports) and the download
 * then be immediate.
 */

export type ReportFormat = 'pdf' | 'docx';
export type ReportJobState = 'waiting' | 'opening' | 'photos' | 'printing' | 'done' | 'failed';

export interface ReportJob {
  id: string;
  inspectionId: string;
  format: ReportFormat;
  /** Who asked first (the job is shown to anyone who may open the inspection). */
  userId: string;
  state: ReportJobState;
  createdAt: number;
  finishedAt?: number;
  fileName: string;
  /** The finished file on disk, its size and checksum. */
  path?: string;
  /** Instead of `path`: the finished file kept in the report store (reportStore.ts), found there by the inspection's fingerprint. */
  blobKey?: string;
  /** The last download request that asked for this job: when, and whether the file was already made (for the download log). */
  lastAsk?: { at: number; ready: boolean };
  bytes?: number;
  sha256?: string;
  error?: { message: string; code: string; status: number };
  /** Photographs loaded so far, while the report page opens. */
  photos?: ReportPhotoLog;
  /** Anything the caller wants back with the finished file (the audit details). */
  meta: Record<string, unknown>;
  /** The fingerprint of the inspection when the job started (reportStamp.ts); a job without one is never handed out again. */
  stamp?: string;
  /**
   * The inspection changed while the file was being made (its fingerprint when the file was done was not `stamp`): the file may show some
   * of the old and some of the new, so it is never handed out -- not again, and not to whoever asked for it (they are told to ask again).
   */
  outdated?: boolean;
  /** Settles when the job is done or has failed. */
  settled: Promise<void>;
}

/** How long a finished file (or a failed job) is kept for the download, in ms. */
export const FILE_TTL_MS = Math.max(60_000, Number(process.env.REPORT_FILE_TTL_MS ?? 30 * 60_000));
/** Jobs kept at most (finished ones are dropped oldest first beyond this). */
const MAX_JOBS = 200;
const DIR = join(tmpdir(), 'acespect-reports');

const jobs = new Map<string, ReportJob>();

function ensureDir(): void {
  mkdirSync(DIR, { recursive: true });
}

/** Removes finished jobs and files past their time (and files left by an earlier run of the server). */
export function sweepReportJobs(now = Date.now()): void {
  for (const [id, job] of jobs) {
    const done = job.state === 'done' || job.state === 'failed';
    if (done && now - (job.finishedAt ?? job.createdAt) > FILE_TTL_MS) dropJob(id);
  }
  try {
    for (const name of readdirSync(DIR)) {
      const p = join(DIR, name);
      const owned = [...jobs.values()].some((j) => j.path === p);
      if (!owned && now - statSync(p).mtimeMs > FILE_TTL_MS) rmSync(p, { force: true });
    }
  } catch {
    /* the folder does not exist yet */
  }
}

function dropJob(id: string): void {
  const job = jobs.get(id);
  if (job?.path) rmSync(job.path, { force: true });
  jobs.delete(id);
}

const sweeper = setInterval(() => sweepReportJobs(), 5 * 60_000);
sweeper.unref();

/** What the web app is shown about a job. */
export function jobStatus(job: ReportJob, extra: { reused?: boolean } = {}) {
  const st = job.photos?.stats();
  return {
    ...(extra.reused ? { reused: true } : {}),
    id: job.id,
    inspectionId: job.inspectionId,
    format: job.format,
    state: job.state,
    fileName: job.fileName,
    createdAt: new Date(job.createdAt).toISOString(),
    elapsedSeconds: Math.round(((job.finishedAt ?? Date.now()) - job.createdAt) / 1000),
    photos: st ? { requested: st.requested, loaded: st.loaded } : undefined,
    bytes: job.bytes,
    error: job.error ? { message: job.error.message, code: job.error.code } : undefined,
  };
}

export type MakeReport = (onStage: (stage: ReportStage, photos?: ReportPhotoLog) => void) => Promise<Buffer>;

/** A finished file of that inspection and format, made from the same fingerprint, still on disk (or in the store) and within its time. */
export function reusableJob(inspectionId: string, format: ReportFormat, stamp: string | undefined, now = Date.now()): ReportJob | undefined {
  if (!stamp) return undefined;
  let best: ReportJob | undefined;
  for (const job of jobs.values()) {
    if (job.inspectionId !== inspectionId || job.format !== format || job.state !== 'done' || job.outdated || job.stamp !== stamp || !(job.path || job.blobKey)) continue;
    if (now - (job.finishedAt ?? job.createdAt) > FILE_TTL_MS || (job.path && !existsSync(job.path))) continue;
    if (!best || (job.finishedAt ?? 0) > (best.finishedAt ?? 0)) best = job;
  }
  return best;
}

/**
 * Starts making a report in the background, or joins the one already being made for the same inspection and format, or hands out the
 * file already made while the inspection is unchanged (`stamp`, see above). Returns at once. `make` does the work
 * (generateInspectionReportPdf / Docx); it is told each stage as the report gets there.
 */
export function startReportJob(input: {
  inspectionId: string;
  format: ReportFormat;
  userId: string;
  fileName: string;
  meta?: Record<string, unknown>;
  /** The fingerprint of the inspection now (reportStamp.ts). Without one the job is neither handed out again nor joined by one with. */
  stamp?: string;
  /**
   * The fingerprint again, taken when the file is done: a different one marks the job `outdated`. One that cannot be taken (undefined:
   * the website version or the database could not be read) leaves the job without a fingerprint, so its file goes to whoever asked for it
   * but is never handed out again.
   */
  stampNow?: () => Promise<string | undefined>;
  make: MakeReport;
}): { job: ReportJob; joined: boolean; reused?: boolean } {
  const ready = reusableJob(input.inspectionId, input.format, input.stamp);
  if (ready) return { job: ready, joined: true, reused: true };
  for (const job of jobs.values()) {
    if (job.inspectionId === input.inspectionId && job.format === input.format && job.state !== 'done' && job.state !== 'failed') {
      // A report being made from what the inspection was a moment ago is not this one: it is made again (that one still finishes).
      if (input.stamp && job.stamp && job.stamp !== input.stamp) continue;
      return { job, joined: true };
    }
  }
  sweepReportJobs();
  if (jobs.size >= MAX_JOBS) {
    const oldestFinished = [...jobs.values()].filter((j) => j.state === 'done' || j.state === 'failed').sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldestFinished) dropJob(oldestFinished.id);
    else throw new ApiError(503, 'Too many reports are being prepared right now. Please try again in a minute.', 'REPORT_BUSY');
  }
  const job: ReportJob = {
    id: randomUUID(),
    inspectionId: input.inspectionId,
    format: input.format,
    userId: input.userId,
    state: 'opening', // 'waiting' only once it is known to be queued behind other reports (reportPdf.ts)
    createdAt: Date.now(),
    fileName: input.fileName,
    meta: input.meta ?? {},
    ...(input.stamp ? { stamp: input.stamp } : {}),
    settled: Promise.resolve(),
  };
  jobs.set(job.id, job);
  job.settled = input
    .make((stage, photos) => {
      job.state = stage;
      if (photos) job.photos = photos;
    })
    .then(async (file) => {
      ensureDir();
      const path = join(DIR, `${job.id}.${job.format}`);
      writeFileSync(path, file);
      job.path = path;
      job.bytes = file.length;
      job.sha256 = createHash('sha256').update(file).digest('hex');
      // Checked before the job is marked done, so it is never handed out in between.
      if (input.stamp && input.stampNow) {
        const now = await input.stampNow().catch(() => undefined);
        if (now === undefined) {
          delete job.stamp;
        } else if (now !== input.stamp) {
          job.outdated = true;
          console.warn(`[report] ${job.format} ${job.inspectionId}: the inspection or the website changed while the file was being made; it is not handed out`);
        }
      }
      job.state = 'done';
      job.finishedAt = Date.now();
    })
    .catch((e: unknown) => {
      const api = e instanceof ApiError ? e : null;
      if (!api) console.error(`[report] ${job.format} job ${job.id} for inspection ${job.inspectionId} failed:`, e);
      job.error = {
        message: api?.message ?? (e instanceof Error ? `The report could not be made. Reason: ${e.message.split('\n')[0]}` : 'The report could not be made.'),
        code: api?.code ?? 'REPORT_FAILED',
        status: api?.statusCode ?? 502,
      };
      job.state = 'failed';
      job.finishedAt = Date.now();
    });
  return { job, joined: false };
}

/**
 * A file found in the report store (reportStore.ts) for this inspection, format and fingerprint, as a finished job: the download then
 * streams it from the store. Joins an earlier such job of the same file rather than adding another.
 */
export function adoptStoredReport(input: { inspectionId: string; format: ReportFormat; userId: string; fileName: string; meta?: Record<string, unknown>; stamp: string; blobKey: string; bytes: number; sha256?: string }): ReportJob {
  const ready = reusableJob(input.inspectionId, input.format, input.stamp);
  if (ready) return ready;
  sweepReportJobs();
  if (jobs.size >= MAX_JOBS) {
    const oldestFinished = [...jobs.values()].filter((j) => j.state === 'done' || j.state === 'failed').sort((a, b) => a.createdAt - b.createdAt)[0];
    if (oldestFinished) dropJob(oldestFinished.id);
  }
  const now = Date.now();
  const job: ReportJob = {
    id: randomUUID(),
    inspectionId: input.inspectionId,
    format: input.format,
    userId: input.userId,
    state: 'done',
    createdAt: now,
    finishedAt: now,
    fileName: input.fileName,
    blobKey: input.blobKey,
    bytes: input.bytes,
    ...(input.sha256 ? { sha256: input.sha256 } : {}),
    meta: input.meta ?? {},
    stamp: input.stamp,
    settled: Promise.resolve(),
  };
  jobs.set(job.id, job);
  return job;
}

/** Forgets a job (its stored file could not be read): the next request makes the file. */
export function forgetReportJob(id: string): void {
  dropJob(id);
}

/** Running and waiting reports right now, across every inspection (prepareReports leaves a busy server alone). */
export function reportsInProgress(): number {
  let n = 0;
  for (const job of jobs.values()) if (job.state !== 'done' && job.state !== 'failed') n++;
  return n;
}

/** The job, if this server has it and it belongs to that inspection. */
export function getReportJob(inspectionId: string, jobId: string): ReportJob | undefined {
  const job = jobs.get(jobId);
  return job && job.inspectionId === inspectionId ? job : undefined;
}

/** For tests: forget every job and file. */
export function clearReportJobs(): void {
  for (const id of [...jobs.keys()]) dropJob(id);
}

/** For tests: the folder finished files are written to. */
export const REPORT_JOB_DIR = DIR;

/** For tests: a leftover file with the given age. */
export function writeTestFile(name: string, mtime: number): string {
  ensureDir();
  const p = join(DIR, name);
  writeFileSync(p, 'x');
  utimesSync(p, mtime / 1000, mtime / 1000);
  return p;
}
