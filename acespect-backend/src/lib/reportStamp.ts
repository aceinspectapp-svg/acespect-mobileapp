import { createHash } from 'node:crypto';
import { prisma } from './prisma';
import { webBuildVersion } from './reportWebVersion';

/**
 * A fingerprint of everything an inspection's report is made from, so a PDF or Word file made a little earlier can be handed out again
 * instead of being made a second time -- but only while it would still come out the same (reportJobs.ts).
 *
 * It covers what the report page reads (web: pages/ReportView.tsx and the hooks it uses): the inspection itself, every section with its
 * defects, the people it names (inspector, reviewer and the others the inspection points at -- their name or signature may print), the
 * templates (a Construction or Pre-Purchase report lays itself out from the active ones), a post-dilapidation's original (an inspection or
 * an uploaded report), a Construction stage's previous-stage details and its photo deletions (a deleted photo is not printed). Any
 * change to any of these gives a different fingerprint.
 *
 * Deliberately on the safe side: a change that would not show in the report (a template of another report type, say) also counts, which
 * only means the file is made again. It also covers the deployed website's build version (reportWebVersion.ts): the report's wording and
 * layout are the website's code, so a web deploy gives every report a new fingerprint. When that version cannot be read there is no
 * fingerprint (`stamp` undefined): the file is made again, and never handed out again (reportJobs.ts).
 *
 * Returns the inspection row it read as well: whatever the file prints from the row itself (the header and footer details) is to be taken
 * from that very read, so a file never carries a fingerprint newer than what it was made from. (The report page is opened afterwards, so
 * it is never older than the fingerprint either.)
 */
export async function reportStamp(inspectionId: string) {
  const inspection = await prisma.inspection.findUnique({
    where: { id: inspectionId },
    include: { sections: { include: { damages: true }, orderBy: [{ order: 'asc' }, { id: 'asc' }] } },
  });
  if (!inspection) return { stamp: 'missing' as string | undefined, inspection: null };
  const userIds = [
    inspection.inspectorId,
    inspection.reviewerId,
    inspection.returnedById,
    inspection.withInspectorId,
    inspection.lastSavedById,
    inspection.originalReviewerId,
  ].filter((v): v is string => !!v);
  const [web, users, templates, baselineInspection, baselineReport, previousStage, photoDeletions] = await Promise.all([
    webBuildVersion(),
    prisma.user.findMany({ where: { id: { in: [...new Set(userIds)] } }, select: { id: true, updatedAt: true }, orderBy: { id: 'asc' } }),
    prisma.inspectionTemplate.aggregate({ _max: { updatedAt: true }, _count: { _all: true } }),
    inspection.baselineInspectionId
      ? prisma.inspection.findUnique({
          where: { id: inspection.baselineInspectionId },
          select: { id: true, updatedAt: true, sections: { select: { id: true, updatedAt: true }, orderBy: { id: 'asc' } } },
        })
      : null,
    inspection.baselineReportId ? prisma.baselineReport.findUnique({ where: { id: inspection.baselineReportId }, select: { id: true, updatedAt: true } }) : null,
    prisma.previousStageReport.findMany({ where: { linkedInspectionId: inspectionId }, select: { id: true, updatedAt: true } }),
    prisma.photoDeletion.findMany({ where: { inspectionId }, select: { id: true }, orderBy: { id: 'asc' } }),
  ]);
  // Added only while it has deleted photos, so every other fingerprint stays the same.
  const deletions = photoDeletions.length ? { photoDeletions } : {};
  // No website version, no fingerprint: an earlier file may have been made by another build of the website.
  if (!web) return { stamp: undefined as string | undefined, inspection };
  return { stamp: stampOf({ v: 2, web, inspection, users, templates, baselineInspection, baselineReport, previousStage, ...deletions }) as string | undefined, inspection };
}

/** The fingerprint of a value: dates as their time, everything else as JSON. */
export function stampOf(value: unknown): string {
  const json = JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
  return createHash('sha256').update(json ?? '').digest('hex');
}
