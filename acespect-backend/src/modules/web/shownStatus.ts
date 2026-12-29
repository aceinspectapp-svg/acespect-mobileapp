import type { InspectionStatus, Prisma } from '@prisma/client';
import { isApprovedReviewStatus, isJobInfoSection, type ReviewableSection } from '../../lib/reportReview';

/**
 * The status an inspection is shown with in the portal (badges, tabs, the dashboards' counts), worked out from what has happened to it.
 *
 * The stored status only says who has it: DRAFT while it is with its inspector, SUBMITTED once it has been sent for review. Reviewers take
 * an inspection and approve its sections; no step ever stored IN_REVIEW or APPROVED, so everything sent for review read "Submitted" for
 * ever. Working it out when it is asked for needs no change to the inspections already there, and can never get out of step with the
 * sections:
 *
 *   - with its inspector (never sent, or returned to be corrected)               -> DRAFT, as stored
 *   - every section of the report approved (Job Information is never reviewed)    -> APPROVED: its report can be generated
 *   - a reviewer has it, or a section has already been approved or sent back      -> IN_REVIEW
 *   - otherwise it is waiting for a reviewer                                      -> SUBMITTED
 *
 * With no section to review yet (only Job Information arrived) there is nothing to approve, so it is never APPROVED on that alone.
 */
export function shownStatus(i: { status: InspectionStatus; reviewerId: string | null; sections: readonly ReviewableSection[] }): InspectionStatus {
  if (i.status === 'DRAFT' || i.status === 'REJECTED') return i.status;
  const sections = i.sections.filter((s) => !isJobInfoSection(s));
  if (!sections.length) return i.status === 'SUBMITTED' && i.reviewerId ? 'IN_REVIEW' : i.status;
  if (sections.every((s) => isApprovedReviewStatus(s.reviewStatus))) return 'APPROVED';
  const reviewed = sections.some((s) => String(s.reviewStatus ?? 'PENDING').toUpperCase() !== 'PENDING');
  return i.reviewerId || reviewed || i.status !== 'SUBMITTED' ? 'IN_REVIEW' : 'SUBMITTED';
}

/** A section of the report: every one except Job Information (isJobInfoSection). */
const REPORT_SECTION: Prisma.SectionWhereInput = { NOT: { key: { startsWith: 'job-info', mode: 'insensitive' } } };

/** The inspections shownStatus() calls APPROVED, as a database filter, for counting them without reading their sections. */
export const SHOWN_APPROVED: Prisma.InspectionWhereInput = {
  status: { notIn: ['DRAFT', 'REJECTED'] },
  OR: [
    { AND: [{ sections: { some: REPORT_SECTION } }, { sections: { none: { AND: [REPORT_SECTION, { reviewStatus: { not: 'APPROVED' } }] } } }] },
    { status: 'APPROVED', sections: { none: REPORT_SECTION } },
  ],
};
