import type { Request } from 'express';
import { inspectionsService } from './inspections.service';
import { generateInspectionReportPdf } from '../../lib/reportPdf';
import { generateInspectionReportDocx } from '../../lib/reportDocx';
import { reusePrintedPhotoNumbers } from '../../lib/reportPhotoNumbers';
import { adoptStoredReport, reusableJob, startReportJob, type ReportFormat, type ReportJob } from '../../lib/reportJobs';
import { findStoredReport, storeFinishedReport } from '../../lib/reportStore';
import { reportStamp } from '../../lib/reportStamp';
import { reportFileNameFor, reportKind, reportKindTitle } from '../../lib/reportKind';
import { signAccessToken, verifyAccessToken } from '../../utils/jwt';

/**
 * Starting a report job (lib/reportJobs.ts) for one person: a download they asked for, the report page's "make both files ahead", or the
 * report made in the background once the review is finished (reportPrepare.ts). Shared by all three, so they make, join and hand out the
 * very same jobs.
 */

/** Whom a report page is opened as: the person's user, role and session version (a revoked session still stops it). */
export interface ReportPerson {
  userId: string;
  sub: string;
  role: string;
  tv?: number;
}

/** The person signed in on this request, as their own access token says. */
export function personOf(req: Request): ReportPerson {
  const caller = verifyAccessToken((req.headers.authorization ?? '').slice('Bearer '.length).trim());
  return { userId: req.user!.id, sub: caller.sub, role: caller.role, tv: caller.tv };
}

/** What makes each file. Replaceable by a test, which then prints nothing. */
export const reportMakers = {
  pdf: generateInspectionReportPdf,
  docx: generateInspectionReportDocx,
};

/** The inspection date as the report footer prints it: "3 October 2026". */
export const footerDate = (date: Date | string): string => new Date(date).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' });

type DetailsRow = { jobNo: string | null; client: string | null; date: Date | string; inspectionType: string | null; propertyType?: string | null; baselineReportId?: string | null };

/** What a report of this inspection needs: its kind, file name and the details printed in its header and footer. */
export async function reportDetails(id: string, inspection: DetailsRow, format: ReportFormat) {
  const kind = reportKind(inspection.inspectionType, inspection.propertyType, inspection.baselineReportId);
  const jobNo = await inspectionsService.reportJobNo(id, inspection.jobNo);
  return {
    kind,
    fileName: reportFileNameFor(inspection.jobNo || id, kind, format),
    meta: {
      clientName: await inspectionsService.reportClientName(id, inspection.client),
      jobNo,
      title: `${reportKindTitle(kind)} Report ${jobNo}`.trim(),
      inspectionDate: footerDate(inspection.date),
    },
  };
}

/**
 * Starts the report job of one format as `person` (or joins the one being made, or hands out the file already made while the inspection is
 * unchanged -- reportJobs.ts). The report page is opened as that person, with a sign-in of its own made now, that lasts long enough for a
 * report that has to wait its turn. When the file is done its fingerprint is taken again: a file whose inspection changed while it was
 * being made is never handed out as current (reportJobs.ts, `outdated`).
 *
 * A file of the same fingerprint is looked for here first (a finished job), then in the report store (reportStore.ts: kept across
 * restarts), and only then made; a file made here is kept in the store once it is done.
 */
export async function startReportAs(
  person: ReportPerson,
  id: string,
  inspection: DetailsRow | null,
  format: ReportFormat,
): Promise<{ job: ReportJob; joined: boolean; reused?: boolean }> {
  const jobToken = signAccessToken({ sub: person.sub, role: person.role, tv: person.tv }, 45);
  // The fingerprint first, and the header and footer details from that same read (reportStamp.ts says why).
  const { stamp, inspection: current } = await reportStamp(id);
  const row = current ?? inspection;
  if (!row) throw new Error(`inspection ${id} not found`);
  const details = await reportDetails(id, row, format);
  if (stamp && !reusableJob(id, format, stamp)) {
    const stored = await findStoredReport(id, format, stamp);
    if (stored) {
      const job = adoptStoredReport({ inspectionId: id, format, userId: person.userId, fileName: details.fileName, meta: { kind: details.kind, stored: true }, stamp, blobKey: stored.key, bytes: stored.bytes, sha256: stored.sha256 });
      await reusePrintedPhotoNumbers(id, stamp).catch(() => undefined);
      return { job, joined: true, reused: true };
    }
  }
  const started = startReportJob({
    inspectionId: id,
    format,
    userId: person.userId,
    fileName: details.fileName,
    meta: { kind: details.kind },
    stamp,
    stampNow: async () => (await reportStamp(id)).stamp,
    make: (onStage) => reportMakers[format](id, jobToken, details.meta, onStage),
  });
  // The same finished file handed out again: its photo numbers are the latest again, so the original-photos zip matches it.
  if (started.reused) await reusePrintedPhotoNumbers(id, started.job.stamp).catch(() => undefined);
  // Made here: kept in the store once done (in the background; a failure there only means it is made again next time).
  if (!started.joined && !started.reused) void started.job.settled.then(() => storeFinishedReport(started.job)).catch(() => undefined);
  return started;
}
