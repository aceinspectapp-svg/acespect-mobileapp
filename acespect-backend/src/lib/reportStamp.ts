import { createHash } from 'node:crypto';
import { prisma } from './prisma';

/**
 * A fingerprint of everything an inspection's report is made from, so a PDF or Word file made a little earlier can be handed out again
 * instead of being made a second time -- but only while it would still come out the same (reportJobs.ts).
 *
 * It covers what the report page reads (web: pages/ReportView.tsx and the hooks it uses): the inspection itself, every section with its
 * defects, the people it names (inspector, reviewer and the others the inspection points at -- their name or signature may print), the
 * templates (a Construction or Pre-Purchase report lays itself out from the active ones), a post-dilapidation's original (an inspection or
 * an uploaded report), a Construction stage's previous-stage details and photo deletions (a deleted photo is not printed; the latest
 * delete or restore of any photo counts, as the templates do, since a photo can be shown by more than one inspection). Any change to any
 * of these gives a different fingerprint.
 *
 * Deliberately on the safe side: a change that would not show in the report (a template of another report type, say) also counts, which
 * only means the file is made again. What it cannot see is a new version of the website itself (the report's layout code); a file is kept
 * for at most 30 minutes (FILE_TTL_MS), so that window is short.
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
  if (!inspection) return { stamp: 'missing', inspection: null };
  const userIds = [
    inspection.inspectorId,
    inspection.reviewerId,
    inspection.returnedById,
    inspection.withInspectorId,
    inspection.lastSavedById,
    inspection.originalReviewerId,
  ].filter((v): v is string => !!v);
  const [users, templates, baselineInspection, baselineReport, previousStage, photoDeletions] = await Promise.all([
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
    prisma.photo.aggregate({ _max: { deletionChangedAt: true } }),
  ]);
  // Added only once a photo was ever deleted, so every fingerprint made before stays the same until then.
  const deletions = photoDeletions._max.deletionChangedAt ? { photoDeletions } : {};
  return { stamp: stampOf({ v: 1, inspection, users, templates, baselineInspection, baselineReport, previousStage, ...deletions }), inspection };
}

/** The fingerprint of a value: dates as their time, everything else as JSON. */
export function stampOf(value: unknown): string {
  const json = JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
  return createHash('sha256').update(json ?? '').digest('hex');
}
