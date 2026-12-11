import type { NextFunction, Request, Response } from 'express';
import { prisma } from './prisma';
import { ApiError } from '../utils/ApiError';
import { REPORT_NOT_REVIEWED_CODE, REPORT_NOT_REVIEWED_MESSAGE, reportReview, type ReviewableSection } from './reportReview';

/**
 * No report of an inspection that has not been reviewed yet -- back with its inspector (DRAFT) or with sections not approved (the rule:
 * lib/reportReview.ts, shared with the web). 409 REPORT_NOT_REVIEWED, for every role, no override.
 *
 * Enforced on the server in the same two places as the final-version lock (lib/reportLock.ts): on each report route (`requireReportReviewed`,
 * after `requireReportUnlocked`, so a locked report still answers 423) and inside the report printer itself (`withReportPage` in
 * reportPdf.ts), so any other or future caller of the printer is refused too.
 */
export const reportNotReviewedError = (message: string = REPORT_NOT_REVIEWED_MESSAGE, reason: string = 'sections', notApproved: string[] = []) =>
  new ApiError(409, message, REPORT_NOT_REVIEWED_CODE, { reason, notApproved });

/**
 * The inspection's status and sections as the rule needs them (null when there is no such inspection -- the route then answers 404 as
 * before). Replaceable by a test (the routes and the printer read it through this object).
 */
export const reportReviewSource = {
  inspection: (inspectionId: string): Promise<{ status: string; sections: ReviewableSection[] } | null> =>
    prisma.inspection.findUnique({
      where: { id: inspectionId },
      select: { status: true, sections: { orderBy: { order: 'asc' }, select: { key: true, name: true, reviewStatus: true } } },
    }),
};

/** Throws 409 REPORT_NOT_REVIEWED while the inspection is with its inspector (DRAFT) or any section except Job Information is not approved. */
export async function assertReportReviewed(inspectionId: string): Promise<void> {
  const inspection = await reportReviewSource.inspection(inspectionId);
  if (!inspection) return;
  const review = reportReview(inspection);
  if (!review.reviewed) throw reportNotReviewedError(review.message, review.reason ?? 'sections', review.notApproved);
}

/** Route guard for the report routes (after requireAuth and requireReportUnlocked). */
export function requireReportReviewed(req: Request, _res: Response, next: NextFunction): void {
  const id = req.params.id;
  if (!id) return next();
  assertReportReviewed(id).then(() => next(), next);
}
