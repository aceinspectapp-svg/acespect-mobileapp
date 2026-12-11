import type { NextFunction, Request, Response } from 'express';
import { prisma } from './prisma';
import { ApiError } from '../utils/ApiError';
import { REPORT_NOT_REVIEWED_CODE, REPORT_NOT_REVIEWED_MESSAGE, reportReview, type ReviewableSection } from './reportReview';

/**
 * No report of an inspection that has not been reviewed yet (the rule: lib/reportReview.ts, shared with the web). 409 REPORT_NOT_REVIEWED,
 * for every role, no override.
 *
 * Enforced on the server in the same two places as the final-version lock (lib/reportLock.ts): on each report route (`requireReportReviewed`,
 * after `requireReportUnlocked`, so a locked report still answers 423) and inside the report printer itself (`withReportPage` in
 * reportPdf.ts), so any other or future caller of the printer is refused too.
 */
export const reportNotReviewedError = (notApproved: string[] = []) =>
  new ApiError(409, REPORT_NOT_REVIEWED_MESSAGE, REPORT_NOT_REVIEWED_CODE, { notApproved });

/** The inspection's sections as the rule needs them. Replaceable by a test (the routes and the printer read it through this object). */
export const reportReviewSource = {
  sections: (inspectionId: string): Promise<ReviewableSection[]> =>
    prisma.section.findMany({ where: { inspectionId }, orderBy: { order: 'asc' }, select: { key: true, name: true, reviewStatus: true } }),
};

/** Throws 409 REPORT_NOT_REVIEWED unless every section except Job Information is approved. */
export async function assertReportReviewed(inspectionId: string): Promise<void> {
  const review = reportReview({ sections: await reportReviewSource.sections(inspectionId) });
  if (!review.reviewed) throw reportNotReviewedError(review.notApproved);
}

/** Route guard for the report routes (after requireAuth and requireReportUnlocked). */
export function requireReportReviewed(req: Request, _res: Response, next: NextFunction): void {
  const id = req.params.id;
  if (!id) return next();
  assertReportReviewed(id).then(() => next(), next);
}
