import { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { audit } from '../../lib/auditTrail';
import { defaultStore, type FinalReportStore } from './finalReports.service';
import { cachedPdfPaths } from './finalReports.rules';

/**
 * Final Report Versions retention: a version's file is deleted from storage FINAL_REPORT_RETENTION_DAYS (default 30) after it stopped being
 * the current final -- superseded by a newer version, replaced, or deleted. The database row is kept (fileExpiredAt set, shown as "Expired"),
 * the version's cached PDFs (finalReports.pdf.ts) are deleted with it, and each purged file gets one audit event (report.final_version.expired). The current final is never purged, and nothing whose last change
 * (supersededAt / replacedAt / deletedAt, the latest of them) is within the retention period.
 *
 * Runs once a day inside the backend (around 03:00 Melbourne, qc.jobs.ts) and from src/scripts/purge-final-report-versions.ts. A Postgres
 * advisory lock lets only one run happen at a time; each file is handled under the inspection's own lock (the one uploads and deletes take),
 * and is checked again there, so a version that became current again in the meantime is left alone.
 */
export const PURGE_RUN_LOCK = 'final-reports.purge';
const BATCH = 500;

export interface PurgeCandidate {
  id: string;
  inspectionId: string;
  versionNumber: number;
  blobPath: string;
  fileName: string;
  jobNo: string | null;
  /** When it stopped being current (the latest of supersededAt / replacedAt / deletedAt). */
  stoppedAt: Date;
}

export interface PurgeResult {
  /** Another run holds the lock: nothing was looked at. */
  skipped: boolean;
  apply: boolean;
  retentionDays: number;
  cutoff: Date;
  /** What would go (dry run) or what went (--apply). */
  files: PurgeCandidate[];
  failed: { candidate: PurgeCandidate; error: string }[];
}

type Db = Prisma.TransactionClient | typeof prisma;

/** Versions whose file may be purged now: not the current final, file still there, and stopped being current before `cutoff`. */
export async function findPurgeCandidates(db: Db, cutoff: Date, onlyId?: string): Promise<PurgeCandidate[]> {
  return db.$queryRaw<PurgeCandidate[]>`
    SELECT v."id", v."inspectionId", v."versionNumber", v."blobPath", v."fileName", i."jobNo",
           GREATEST(v."supersededAt", v."replacedAt", v."deletedAt") AS "stoppedAt"
    FROM "report_final_versions" v
    JOIN "inspections" i ON i."id" = v."inspectionId"
    WHERE v."fileExpiredAt" IS NULL
      AND (v."supersededAt" IS NOT NULL OR v."replacedAt" IS NOT NULL OR v."deletedAt" IS NOT NULL)
      AND GREATEST(v."supersededAt", v."replacedAt", v."deletedAt") < ${cutoff}
      ${onlyId ? Prisma.sql`AND v."id" = ${onlyId}` : Prisma.empty}
    ORDER BY "stoppedAt" ASC
    LIMIT ${BATCH}`;
}

export interface PurgeOptions {
  apply: boolean;
  now?: Date;
  retentionDays?: number;
  store?: FinalReportStore;
  audit?: typeof audit;
}

export async function purgeFinalReportVersions(opts: PurgeOptions): Promise<PurgeResult> {
  const now = opts.now ?? new Date();
  const retentionDays = opts.retentionDays ?? env.FINAL_REPORT_RETENTION_DAYS;
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000);
  const store = opts.store ?? defaultStore();
  const write = opts.audit ?? audit;
  const result: PurgeResult = { skipped: false, apply: opts.apply, retentionDays, cutoff, files: [], failed: [] };

  await prisma.$transaction(async (run) => {
    // One run at a time (every instance, the daily job and the script): held until this transaction ends.
    const [lock] = await run.$queryRaw<{ ok: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${PURGE_RUN_LOCK})) AS ok`;
    if (!lock?.ok) {
      result.skipped = true;
      return;
    }
    const candidates = await findPurgeCandidates(run, cutoff);
    if (!opts.apply) {
      result.files = candidates;
      return;
    }
    for (const c of candidates) {
      try {
        const purged = await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'final-report:' + c.inspectionId}))`;
          // Checked again under the inspection's lock: still not current, still past the retention period, file still there.
          const still = await findPurgeCandidates(tx, cutoff, c.id);
          if (!still.length) return false;
          await store.remove(c.blobPath);
          // Its cached PDFs (made when it was viewed) go with it.
          for (const pdf of cachedPdfPaths(c.blobPath)) await store.remove(pdf);
          await tx.reportFinalVersion.update({ where: { id: c.id }, data: { fileExpiredAt: now } });
          return true;
        });
        if (!purged) continue;
        result.files.push(c);
        await write({
          category: 'system',
          action: 'report.final_version.expired',
          actor: { id: null, role: 'system', type: 'system' },
          source: 'system',
          inspectionId: c.inspectionId,
          jobNo: c.jobNo,
          target: { type: 'ReportFinalVersion', id: c.id, label: `v${c.versionNumber} ${c.fileName}` },
          message: `Final report Version ${c.versionNumber} file purged after ${retentionDays} days (the database row is kept)`,
          metadata: { versionNumber: c.versionNumber, jobNo: c.jobNo, path: c.blobPath, stoppedAt: new Date(c.stoppedAt).toISOString(), retentionDays },
        });
      } catch (err) {
        result.failed.push({ candidate: c, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }, { timeout: 30 * 60_000, maxWait: 30_000 });
  return result;
}

/** One line for the log: "final-reports.purge: 3 file(s) purged, 0 failed (older than 30 days)". */
export function purgeSummary(r: PurgeResult): string {
  if (r.skipped) return 'final-reports.purge: skipped (another run holds the lock)';
  const what = r.apply ? `${r.files.length} file(s) purged, ${r.failed.length} failed` : `${r.files.length} file(s) would be purged (dry run)`;
  return `final-reports.purge: ${what} (not current for more than ${r.retentionDays} days, before ${r.cutoff.toISOString()})`;
}

/** The hour (0-23) in Melbourne, daylight saving included. */
export function melbourneHour(d: Date): number {
  return Number(new Intl.DateTimeFormat('en-AU', { timeZone: 'Australia/Melbourne', hour: '2-digit', hourCycle: 'h23' }).format(d));
}

/** The daily job's tick (hourly): runs only in the 03:00 Melbourne hour, so once a day. */
export async function dailyPurgeTick(now = new Date(), run: (o: PurgeOptions) => Promise<PurgeResult> = purgeFinalReportVersions): Promise<PurgeResult | null> {
  if (melbourneHour(now) !== 3) return null;
  const r = await run({ apply: true, now });
  // eslint-disable-next-line no-console
  console.log(purgeSummary(r));
  return r;
}
