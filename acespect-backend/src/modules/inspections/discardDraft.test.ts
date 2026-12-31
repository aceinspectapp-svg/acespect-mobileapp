import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://u:p@localhost:5432/app?schema=public';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

import type { DiscardFacts } from './discardDraft';
const PHONE_DRAFT: DiscardFacts = {
  status: 'DRAFT', preparedById: null, baselineReportId: null, baselineInspectionId: null, returnedAt: null, returnCount: 0, reviewerId: null, submittedAt: null,
  finalVersions: 0, reviewJobs: 0, reviewSummary: false, transferRequests: 0, reviewedSections: 0, jobHasAssignment: false, qcProject: false,
};

test("a phone's own unfinished copy may go; anything that may matter to someone else stays (each refusal)", async () => {
  const { discardRefusal } = await import('./discardDraft');
  assert.equal(discardRefusal(PHONE_DRAFT), null);
  const cases: [Partial<DiscardFacts>, string][] = [
    [{ status: 'IN_REVIEW' }, 'NOT_A_DRAFT'],
    [{ submittedAt: new Date() }, 'NOT_A_DRAFT'],
    [{ baselineInspectionId: 'b1' }, 'ASSIGNMENT'],
    [{ baselineReportId: 'b2' }, 'ASSIGNMENT'],
    [{ preparedById: 'admin' }, 'ASSIGNMENT'],
    [{ jobHasAssignment: true }, 'JOB_HAS_ASSIGNMENT'],
    [{ returnedAt: new Date() }, 'RETURNED'],
    [{ returnCount: 1 }, 'RETURNED'],
    [{ finalVersions: 1 }, 'FINAL_REPORT'],
    [{ reviewerId: 'r1' }, 'REVIEW_ACTIVITY'],
    [{ reviewJobs: 1 }, 'REVIEW_ACTIVITY'],
    [{ reviewSummary: true }, 'REVIEW_ACTIVITY'],
    [{ transferRequests: 1 }, 'REVIEW_ACTIVITY'],
    [{ reviewedSections: 1 }, 'REVIEW_ACTIVITY'],
    [{ qcProject: true }, 'QC_PROJECT'],
  ];
  for (const [change, code] of cases) assert.equal(discardRefusal({ ...PHONE_DRAFT, ...change }), code, JSON.stringify(change));
});
