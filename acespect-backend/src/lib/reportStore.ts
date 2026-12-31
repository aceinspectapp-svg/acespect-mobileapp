import type { Readable } from 'node:stream';
import { azureConfigured, deleteBlob, getBlob, headBlob, listBlobNames, listBlobsWithTimes, putBlobFile } from './blobStorage';
import { storageProvider } from './storage';
import { prisma } from './prisma';
import type { ReportFormat, ReportJob } from './reportJobs';

/**
 * Finished report files (Word and PDF) kept in the private Blob container, so a download is immediate even after a server restart, for as
 * long as the inspection and the website are unchanged.
 *
 * - Each file is kept under its fingerprint (reportStamp.ts): report-files/<inspection>/<format>-<fingerprint>.<format>. A file is only
 *   ever found by the fingerprint the inspection has now, so a changed inspection or a new website build never finds an old file.
 * - Only the newest file per inspection and format is kept (the others are deleted once a new one is stored); files older than
 *   REPORT_STORE_DAYS (90) days, and those of inspections that no longer exist, are deleted by a sweep; discarding an inspection deletes
 *   its files.
 * - The container is the photos' own private one: no public link, no SAS. The API streams a file to the person downloading it, after the
 *   same checks as any report download (permission, final-version lock, review), never holding the whole file in memory.
 * - Anything that goes wrong here only means the file is made as before: storing is in the background, and a lookup or a download that
 *   fails falls back to making the file.
 * - Used only where photos are kept in Azure (STORAGE_PROVIDER=azure, configured); REPORT_STORE=off turns it off.
 */

const PREFIX = 'report-files/';
const MIME: Record<ReportFormat, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export const reportStoreSettings = {
  /** Files older than this are deleted by the sweep. */
  days: Math.max(1, Number(process.env.REPORT_STORE_DAYS ?? 90)),
  /** How often the sweep runs. */
  sweepEveryMs: Math.max(60_000, Number(process.env.REPORT_STORE_SWEEP_MS ?? 12 * 60 * 60_000)),
};

/** Where the files go. Replaceable by a test (an in-memory store). */
export const reportStoreBackend = {
  enabled: (): boolean => process.env.REPORT_STORE !== 'off' && storageProvider() === 'azure' && azureConfigured(),
  put: (key: string, filePath: string, contentType: string, metadata: Record<string, string>): Promise<void> => putBlobFile(key, filePath, contentType, metadata),
  head: (key: string): Promise<{ length: number; metadata: Record<string, string> } | null> => headBlob(key),
  get: async (key: string): Promise<{ stream: Readable; length: number } | null> => {
    const b = await getBlob(key);
    return b ? { stream: b.stream as Readable, length: b.length } : null;
  },
  delete: (key: string): Promise<void> => deleteBlob(key),
  list: (prefix: string): Promise<{ name: string; lastModified: Date }[]> => listBlobsWithTimes(prefix),
  names: (prefix: string): Promise<string[]> => listBlobNames(prefix),
};

const why = (e: unknown) => (e instanceof Error ? e.message.split('\n')[0] : String(e));
/** Fingerprints and ids are hex / uuids; anything else is never used in a name. */
const SAFE = /^[0-9a-zA-Z-]{1,128}$/;

export function reportStoreKey(inspectionId: string, format: ReportFormat, stamp: string): string | null {
  if (!SAFE.test(inspectionId) || !SAFE.test(stamp)) return null;
  return `${PREFIX}${inspectionId}/${format}-${stamp}.${format}`;
}

/** Stored files that failed to download on this server: not offered again until the server restarts (the file is made instead). */
const broken = new Set<string>();

/** The stored file of this fingerprint, or null (none, the store is off, or it could not be asked -- the file is then made as before). */
export async function findStoredReport(inspectionId: string, format: ReportFormat, stamp: string | undefined): Promise<{ key: string; bytes: number; sha256?: string; madeSeconds?: number } | null> {
  if (!stamp || !reportStoreBackend.enabled()) return null;
  const key = reportStoreKey(inspectionId, format, stamp);
  if (!key || broken.has(key)) return null;
  try {
    const head = await reportStoreBackend.head(key);
    if (!head || !(head.length > 0)) return null;
    const made = Number(head.metadata.madeseconds);
    return { key, bytes: head.length, sha256: head.metadata.sha256, ...(Number.isFinite(made) ? { madeSeconds: made } : {}) };
  } catch (e) {
    console.warn(`[report] stored ${format} of ${inspectionId}: could not be looked up (${why(e)}); it is made instead`);
    return null;
  }
}

/** The stored file's bytes as a stream, or null; a failure marks it broken on this server, so the next request makes the file. */
export async function openStoredReport(key: string): Promise<{ stream: Readable; length: number } | null> {
  try {
    const got = await reportStoreBackend.get(key);
    if (got) return got;
  } catch (e) {
    console.warn(`[report] stored file ${key}: could not be read (${why(e)}); it is made again`);
  }
  broken.add(key);
  return null;
}

/** Marks a stored file broken on this server (its stream failed half-way). */
export function storedReportBroke(key: string): void {
  broken.add(key);
}

/**
 * Keeps a finished file in the store, in the background, and deletes the earlier files of that inspection and format. Only a file that is
 * current: done, not out of date, with a fingerprint. Never throws.
 */
export async function storeFinishedReport(job: ReportJob): Promise<void> {
  if (job.state !== 'done' || job.outdated || !job.stamp || !job.path || job.blobKey || !reportStoreBackend.enabled()) return;
  const key = reportStoreKey(job.inspectionId, job.format, job.stamp);
  if (!key) return;
  const t0 = Date.now();
  try {
    await reportStoreBackend.put(key, job.path, MIME[job.format], {
      sha256: job.sha256 ?? '',
      madeseconds: String(Math.round(((job.finishedAt ?? Date.now()) - job.createdAt) / 1000)),
      madeat: new Date(job.finishedAt ?? Date.now()).toISOString(),
    });
    broken.delete(key);
    console.log(`[report] stored ${job.format} ${job.inspectionId} (${((job.bytes ?? 0) / 1048576).toFixed(1)} MB in ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  } catch (e) {
    console.warn(`[report] ${job.format} ${job.inspectionId}: could not be stored (${why(e)}); it is made again next time`);
    return;
  }
  // Only the newest per inspection and format.
  try {
    const others = (await reportStoreBackend.names(`${PREFIX}${job.inspectionId}/${job.format}-`)).filter((n) => n !== key);
    for (const n of others) await reportStoreBackend.delete(n);
  } catch (e) {
    console.warn(`[report] ${job.format} ${job.inspectionId}: earlier stored files not deleted (${why(e)}); the sweep deletes them`);
  }
}

/** Deletes every stored file of an inspection (it was deleted). Never throws. */
export async function deleteStoredReports(inspectionId: string): Promise<void> {
  if (!reportStoreBackend.enabled() || !SAFE.test(inspectionId)) return;
  try {
    for (const n of await reportStoreBackend.names(`${PREFIX}${inspectionId}/`)) await reportStoreBackend.delete(n);
  } catch (e) {
    console.warn(`[report] stored files of ${inspectionId}: not deleted (${why(e)}); the sweep deletes them`);
  }
}

/**
 * The clean-up: deletes stored files older than `days`, all but the newest per inspection and format, and those of inspections that no
 * longer exist. Returns what it deleted.
 */
export async function sweepStoredReports(now = Date.now(), inspectionExists: (ids: string[]) => Promise<Set<string>> = existingInspections): Promise<{ old: number; superseded: number; orphaned: number }> {
  const out = { old: 0, superseded: 0, orphaned: 0 };
  if (!reportStoreBackend.enabled()) return out;
  const files = await reportStoreBackend.list(PREFIX);
  const cutoff = now - reportStoreSettings.days * 24 * 60 * 60_000;
  const parsed = files
    .map((f) => ({ ...f, m: /^report-files\/([^/]+)\/(pdf|docx)-[^/]+$/.exec(f.name) }))
    .filter((f): f is typeof f & { m: RegExpExecArray } => !!f.m);
  const live = await inspectionExists([...new Set(parsed.map((f) => f.m[1]!))]);
  const newest = new Map<string, number>();
  for (const f of parsed) {
    const g = `${f.m[1]}/${f.m[2]}`;
    newest.set(g, Math.max(newest.get(g) ?? 0, f.lastModified.getTime()));
  }
  for (const f of parsed) {
    const t = f.lastModified.getTime();
    const reason = !live.has(f.m[1]!) ? 'orphaned' : t < cutoff ? 'old' : t < newest.get(`${f.m[1]}/${f.m[2]}`)! ? 'superseded' : null;
    if (!reason) continue;
    try {
      await reportStoreBackend.delete(f.name);
      out[reason] += 1;
    } catch (e) {
      console.warn(`[report] stored file ${f.name}: not deleted (${why(e)})`);
    }
  }
  if (out.old || out.superseded || out.orphaned) console.log(`[report] stored files cleaned up: ${out.old} older than ${reportStoreSettings.days} days, ${out.superseded} superseded, ${out.orphaned} of deleted inspections`);
  return out;
}

async function existingInspections(ids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await prisma.inspection.findMany({ where: { id: { in: ids.slice(i, i + 500) } }, select: { id: true } });
    for (const r of rows) found.add(r.id);
  }
  return found;
}

/** Starts the periodic clean-up (the first a minute after start-up). */
export function startReportStoreSweeper(): void {
  const run = () => void sweepStoredReports().catch((e: unknown) => console.warn(`[report] stored files clean-up failed: ${why(e)}`));
  setTimeout(run, 60_000).unref();
  setInterval(run, reportStoreSettings.sweepEveryMs).unref();
}
