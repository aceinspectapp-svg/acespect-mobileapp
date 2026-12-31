import { prisma } from '../../lib/prisma';
import { ApiError } from '../../utils/ApiError';
import { audit } from '../../lib/auditTrail';
import { referencedPhotoIds } from './inspections.service';
import { isStaleCopy, staleCopyError, type SaveStamp } from './saveNumber';

/**
 * An inspector discarded an unfinished inspection on the phone. The phone's background backup may already have created a DRAFT for it on
 * the server (PUT /inspections/:id/sync); that copy is removed too, so nothing is left half-made on the inspector's dashboard -- but only
 * when it is plainly the phone's own unfinished copy. Anything that may matter to someone else is kept, and the phone just forgets its
 * copy (the 409 tells it why):
 *   - not a DRAFT any more (sent for review);
 *   - the office made it for the inspector ("New inspection", or a Post-Dilapidation job), or its job number belongs to a Post-Dilapidation;
 *   - returned by a reviewer at some point;
 *   - a final report version, a reviewer, a review run / summary, a transfer request, or any reviewer mark on a section;
 *   - its job number is a QC project's.
 * The sections (and their defects) go with it. Uploaded photos are kept (a photo may be referenced elsewhere, and Egnyte keeps its copy)
 * and listed in the audit entry. Asking again for one already gone is fine (200, discarded: false), so a retry queued offline always ends.
 */
export type DiscardRefusal =
  | 'NOT_A_DRAFT'
  | 'ASSIGNMENT'
  | 'JOB_HAS_ASSIGNMENT'
  | 'RETURNED'
  | 'FINAL_REPORT'
  | 'REVIEW_ACTIVITY'
  | 'QC_PROJECT';

export interface DiscardFacts {
  status: string;
  /** Made by the office: "New inspection", or a Post-Dilapidation (from an uploaded report, or from an inspection). */
  preparedById: string | null;
  baselineReportId: string | null;
  baselineInspectionId: string | null;
  returnedAt: Date | null;
  returnCount: number;
  reviewerId: string | null;
  submittedAt: Date | null;
  finalVersions: number;
  reviewJobs: number;
  reviewSummary: boolean;
  transferRequests: number;
  reviewedSections: number;
  jobHasAssignment: boolean;
  qcProject: boolean;
}

const MESSAGES: Record<DiscardRefusal, string> = {
  NOT_A_DRAFT: 'This inspection has already been sent for review',
  ASSIGNMENT: 'This inspection was assigned by the office',
  JOB_HAS_ASSIGNMENT: 'This job number belongs to an assigned inspection',
  RETURNED: 'This inspection was returned by a reviewer',
  FINAL_REPORT: 'This inspection has a final report',
  REVIEW_ACTIVITY: 'A reviewer has worked on this inspection',
  QC_PROJECT: 'This job number belongs to a QC project',
};

/** Why the server copy must stay, or null when it is the phone's own unfinished copy and can go. */
export function discardRefusal(f: DiscardFacts): DiscardRefusal | null {
  if (f.status !== 'DRAFT' || f.submittedAt) return 'NOT_A_DRAFT';
  if (f.preparedById || f.baselineReportId || f.baselineInspectionId) return 'ASSIGNMENT';
  if (f.jobHasAssignment) return 'JOB_HAS_ASSIGNMENT';
  if (f.returnedAt || f.returnCount > 0) return 'RETURNED';
  if (f.finalVersions > 0) return 'FINAL_REPORT';
  if (f.reviewerId || f.reviewJobs > 0 || f.reviewSummary || f.transferRequests > 0 || f.reviewedSections > 0) return 'REVIEW_ACTIVITY';
  if (f.qcProject) return 'QC_PROJECT';
  return null;
}

export async function discardDraft(inspectorId: string, id: string, stamp: SaveStamp = {}): Promise<{ discarded: boolean; inspectionId: string; keptPhotoIds: string[] }> {
  const insp = await prisma.inspection.findUnique({
    where: { id },
    select: {
      id: true, inspectorId: true, status: true, jobNo: true, saveNumber: true, lastSavedDevice: true, lastSavedAt: true, preparedById: true, baselineReportId: true, baselineInspectionId: true, returnedAt: true, returnCount: true, reviewerId: true, submittedAt: true,
      _count: { select: { finalVersions: true, reviewJobs: true, transferRequests: true, postDilapidationJobs: true } },
      reviewSummary: { select: { id: true } },
      sections: { select: { key: true, answers: true, photos: true, reviewStatus: true, reviewComment: true, textEdits: true, damages: { select: { photos: true } } } },
    },
  });
  // Already gone (discarded before, or never reached the server): nothing to do, and nothing for a queued retry to keep failing on.
  if (!insp) return { discarded: false, inspectionId: id, keptPhotoIds: [] };
  if (insp.inspectorId !== inspectorId) throw ApiError.forbidden('You can only discard your own inspections');

  const jobNo = insp.jobNo?.trim() || null;
  const [jobAssignments, qcProjects] = jobNo
    ? await Promise.all([
        prisma.inspection.count({ where: { id: { not: id }, jobNo, baselineInspectionId: { not: null } } }),
        prisma.qcProject.count({ where: { jobNumber: jobNo } }),
      ])
    : [0, 0];
  const reviewedSections = insp.sections.filter(
    (s) => s.reviewStatus !== 'PENDING' || s.reviewComment.trim() !== '' || Object.keys((s.textEdits as Record<string, unknown>) ?? {}).length > 0,
  ).length;
  const refusal = discardRefusal({
    status: insp.status,
    preparedById: insp.preparedById,
    baselineReportId: insp.baselineReportId,
    baselineInspectionId: insp.baselineInspectionId,
    returnedAt: insp.returnedAt,
    returnCount: insp.returnCount,
    reviewerId: insp.reviewerId,
    submittedAt: insp.submittedAt,
    finalVersions: insp._count.finalVersions,
    reviewJobs: insp._count.reviewJobs,
    reviewSummary: !!insp.reviewSummary,
    transferRequests: insp._count.transferRequests,
    reviewedSections,
    jobHasAssignment: jobAssignments > 0 || insp._count.postDilapidationJobs > 0,
    qcProject: qcProjects > 0,
  });
  if (refusal) throw new ApiError(409, `${MESSAGES[refusal]}: only the copy on the phone was removed`, refusal);
  // Carried on on another device since this phone's copy: the newer work stays; only the copy on this phone was removed.
  if (isStaleCopy(insp, stamp)) throw staleCopyError(insp);

  const keptPhotoIds = referencedPhotoIds(insp.sections.map((s) => ({ answers: s.answers, photos: s.photos, damages: s.damages })));
  // deleteMany, not delete: two discards racing each other both end cleanly.
  // Not if it was saved again in the meantime (a save racing this discard).
  const { count } = await prisma.inspection.deleteMany({ where: { id, inspectorId, status: 'DRAFT', saveNumber: insp.saveNumber } });
  if (count === 0) return { discarded: false, inspectionId: id, keptPhotoIds: [] };
  // Its finished report files kept in Blob (lib/reportStore.ts), if it had any from before it was returned: in the background.
  void import('../../lib/reportStore').then((m) => m.deleteStoredReports(id)).catch(() => undefined);
  await audit({
    category: 'mobile',
    action: 'inspection.discard',
    inspectionId: id,
    jobNo,
    target: { type: 'Inspection', id, label: jobNo },
    before: { status: 'DRAFT', sections: insp.sections.length },
    message: `Unfinished inspection discarded on the phone (${insp.sections.length} saved section(s) removed; ${keptPhotoIds.length} uploaded photo(s) kept)`,
    metadata: { sections: insp.sections.map((s) => s.key), keptPhotoIds },
  });
  return { discarded: true, inspectionId: id, keptPhotoIds };
}
