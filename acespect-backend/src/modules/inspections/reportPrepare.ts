import { prisma } from '../../lib/prisma';
import { reportsInProgress, type ReportFormat } from '../../lib/reportJobs';
import { assertReportUnlocked } from '../../lib/reportLock';
import { assertReportReviewed } from '../../lib/reportReviewGuard';
import { startReportAs, type ReportPerson } from './reportStart';

/**
 * The report made in the background, Word first and then the PDF, so the download that follows is immediate: once the review is finished
 * (after each approval -- one section, or "Approve all"), and when the report page opens.
 *
 * - Nothing here ever holds up, or fails, the request that asked for it: `prepareReport` only sets a timer and returns.
 * - A report is made only when one may be downloaded: not locked by a final version (lib/reportLock.ts) and reviewed, by the same rule as
 *   the download (lib/reportReviewGuard.ts). Both are asked again before each file.
 * - One run at a time per inspection. Requests close together are taken as one (`delayMs` after the last); one that comes while a run is
 *   under way runs once more after it. A run makes nothing the inspection already has: the job queue joins the file being made, or hands
 *   out the one already made, while the inspection is unchanged (lib/reportJobs.ts, by its fingerprint) -- so two approvals of the same
 *   data never make two files.
 * - While the server is making other reports, each file waits until it is free (it is never skipped), so it is not put ahead of a
 *   person's own download.
 * - A file whose inspection changed while it was being made is never handed out (reportJobs.ts, `outdated`); the PDF is then not made
 *   either. The next approval makes them again.
 * - REPORT_PREPARE=off turns all of it off (the downloads then make their files when asked, as before).
 */

export const prepareSettings = {
  /** Requests within this time of each other are one run. */
  delayMs: Math.max(0, Number(process.env.REPORT_PREPARE_DELAY_MS ?? 3000)),
  /** How often a waiting file looks whether the server is free. */
  pollMs: Math.max(50, Number(process.env.REPORT_PREPARE_POLL_MS ?? 5000)),
  /** A file that has waited this long for the server is left to the download. */
  maxWaitMs: Math.max(1000, Number(process.env.REPORT_PREPARE_MAX_WAIT_MS ?? 60 * 60_000)),
};

const ORDER: ReportFormat[] = ['docx', 'pdf'];

interface Run {
  person: ReportPerson;
  timer?: NodeJS.Timeout;
  running: boolean;
  again: boolean;
  /** Settles when this inspection has nothing more to do (for tests). */
  idle: Promise<void>;
  settle: () => void;
}
const runs = new Map<string, Run>();

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms).unref());
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Whether background reports are on (REPORT_PREPARE=off turns them off). */
export const prepareIsOn = (): boolean => process.env.REPORT_PREPARE !== 'off';

/**
 * Has this inspection's Word file and then its PDF made in the background, as `person`, if and once it may be downloaded. Returns at once
 * and never throws. `reason` is only for the log.
 */
export function prepareReport(inspectionId: string, person: ReportPerson, reason: 'approval' | 'report page' = 'approval', delayMs = prepareSettings.delayMs): void {
  try {
    if (!prepareIsOn()) return;
    let run = runs.get(inspectionId);
    if (!run) {
      let settle!: () => void;
      const idle = new Promise<void>((r) => (settle = r));
      run = { person, running: false, again: false, idle, settle };
      runs.set(inspectionId, run);
    }
    run.person = person;
    if (run.running) {
      run.again = true;
      return;
    }
    if (run.timer) clearTimeout(run.timer);
    const r = run;
    r.timer = setTimeout(() => {
      r.timer = undefined;
      void go(inspectionId, r, reason);
    }, delayMs);
    r.timer.unref();
  } catch (e) {
    console.warn(`[report] prepare ${inspectionId}: not started: ${why(e)}`);
  }
}

/** After a section was approved: its inspection's report, as `prepareReport`. Returns at once and never throws. */
export function prepareReportAfterSectionApproval(sectionId: string, person: ReportPerson): void {
  if (!prepareIsOn()) return;
  prisma.section
    .findUnique({ where: { id: sectionId }, select: { inspectionId: true } })
    .then((s) => s && prepareReport(s.inspectionId, person, 'approval'))
    .catch((e: unknown) => console.warn(`[report] prepare after approving section ${sectionId}: not started: ${why(e)}`));
}

async function go(inspectionId: string, run: Run, reason: string): Promise<void> {
  run.running = true;
  try {
    do {
      run.again = false;
      await makeBoth(inspectionId, run.person, reason).catch((e: unknown) => console.warn(`[report] prepare ${inspectionId}: stopped: ${why(e)}`));
    } while (run.again && prepareIsOn());
  } finally {
    run.running = false;
    if (!run.timer) {
      runs.delete(inspectionId);
      run.settle();
    }
  }
}

/** Waits until no report is being made on this server. False when it waited `maxWaitMs` in vain. */
async function untilFree(): Promise<boolean> {
  const giveUpAt = Date.now() + prepareSettings.maxWaitMs;
  while (reportsInProgress() > 0) {
    if (Date.now() > giveUpAt) return false;
    await sleep(prepareSettings.pollMs);
  }
  return true;
}

/** One run: the Word file, then the PDF, each only while the report may be downloaded. */
async function makeBoth(inspectionId: string, person: ReportPerson, reason: string): Promise<void> {
  for (const format of ORDER) {
    if (!prepareIsOn()) return;
    try {
      await assertReportUnlocked(inspectionId);
      await assertReportReviewed(inspectionId);
    } catch (e) {
      // Not ready for a report (a section not approved, or a final version uploaded): nothing is made. Quiet: most approvals are not the last.
      if (format === 'pdf') console.log(`[report] prepare ${inspectionId}: PDF not made: ${why(e)}`);
      return;
    }
    const waited = Date.now();
    if (!(await untilFree())) {
      console.log(`[report] prepare ${inspectionId}: ${format} not made: the server was busy for ${Math.round(prepareSettings.maxWaitMs / 60_000)} min`);
      return;
    }
    if (!prepareIsOn()) return; // switched off while it waited
    const { job, joined, reused } = await startReportAs(person, inspectionId, null, format);
    const queued = Date.now() - waited > prepareSettings.pollMs ? ` after waiting ${((Date.now() - waited) / 1000).toFixed(0)}s for the server` : '';
    console.log(`[report] prepare ${inspectionId}: ${format} ${reused ? 'already made, unchanged' : joined ? 'already being made, joined' : `started (${reason})${queued}`}`);
    await job.settled;
    if (job.state !== 'done' || job.outdated) {
      console.log(`[report] prepare ${inspectionId}: ${format} ${job.outdated ? 'out of date (the inspection changed meanwhile)' : `failed: ${job.error?.message ?? ''}`}; nothing more is made now`);
      return;
    }
  }
}

/** For tests: settles once nothing is waiting or running for this inspection. */
export function preparedIdle(inspectionId: string): Promise<void> {
  return runs.get(inspectionId)?.idle ?? Promise.resolve();
}
