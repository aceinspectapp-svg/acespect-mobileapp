/**
 * Whether an inspection has been reviewed, so its report may be generated. The ONE rule for this, used by the web (the review page's Report
 * button and the report page) and by the server (every route that makes or hands out the generated report, and the report printer itself).
 *
 * Kept free of imports so the very same file can live in both apps:
 *   acespect-backend/src/lib/reportReview.ts  and  acespect-web/src/web/reportReview.ts
 * (acespect-web/tests/report-requires-review.test.mjs fails if the two copies ever differ).
 *
 * Reviewed = every section except Job Information is approved. A section still pending or sent back for revision means "not reviewed yet".
 * The inspection's own status is not used: reviewers approve sections, and nothing in the app moves an inspection to APPROVED.
 * Works with the server's values (reviewStatus "APPROVED") and the web's ("approved").
 */
export const REPORT_NOT_REVIEWED_CODE = 'REPORT_NOT_REVIEWED';
export const REPORT_NOT_REVIEWED_TITLE = "Report can't be generated yet";
export const REPORT_NOT_REVIEWED_MESSAGE = "This inspection hasn't been reviewed yet. The report can be generated once the review is complete.";

export interface ReviewableSection {
  key?: string | null;
  id?: string | null;
  name?: string | null;
  reviewStatus?: string | null;
}

export interface ReportReview {
  /** True when the report may be generated. */
  reviewed: boolean;
  /** The sections not approved yet (their names), in the inspection's order. */
  notApproved: string[];
}

/** Job Information is never reviewed (it is not a report section of its own), so it never blocks the report. */
export function isJobInfoSection(section: ReviewableSection): boolean {
  const key = String(section.key ?? section.id ?? '').trim().toLowerCase();
  return key === 'job-info' || key.startsWith('job-info');
}

export function isApprovedReviewStatus(status: string | null | undefined): boolean {
  return String(status ?? '').trim().toLowerCase() === 'approved';
}

export function reportReview(inspection: { sections?: readonly ReviewableSection[] | null }): ReportReview {
  const notApproved = (inspection.sections ?? [])
    .filter((s) => !isJobInfoSection(s) && !isApprovedReviewStatus(s.reviewStatus))
    .map((s) => String(s.name || s.key || s.id || 'Section'));
  return { reviewed: notApproved.length === 0, notApproved };
}

/** The not-approved sections as a short list: at most `max` names, then "+N more". */
export function notApprovedPreview(notApproved: readonly string[], max = 8): { shown: string[]; more: number } {
  return { shown: notApproved.slice(0, max), more: Math.max(0, notApproved.length - max) };
}
