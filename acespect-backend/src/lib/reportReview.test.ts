import test from 'node:test';
import assert from 'node:assert/strict';
import { isJobInfoSection, isWithInspector, notApprovedPreview, reportReview, REPORT_NOT_REVIEWED_CODE, REPORT_NOT_REVIEWED_MESSAGE, REPORT_NOT_REVIEWED_TITLE, REPORT_WITH_INSPECTOR_MESSAGE } from './reportReview';

const s = (key: string, reviewStatus: string, name = key) => ({ key, name, reviewStatus });

test('reviewed when every section except Job Information is approved (server values)', () => {
  assert.deepEqual(reportReview({ sections: [s('job-info', 'PENDING'), s('elevations', 'APPROVED'), s('fences', 'APPROVED')] }), { reviewed: true, reason: null, message: '', notApproved: [] });
});

test('reviewed with the web values too ("approved", key or id)', () => {
  assert.equal(reportReview({ sections: [{ id: 'job-info', name: 'Job Information', reviewStatus: 'revision-requested' }, { id: 'pool_spa', name: 'Pool / Spa', reviewStatus: 'approved' }] }).reviewed, true);
});

test('a pending section blocks the report and is named', () => {
  assert.deepEqual(reportReview({ sections: [s('job-info', 'APPROVED'), s('elevations', 'APPROVED', 'Elevations'), s('fences', 'PENDING', 'Fences')] }), { reviewed: false, reason: 'sections', message: REPORT_NOT_REVIEWED_MESSAGE, notApproved: ['Fences'] });
  assert.deepEqual(reportReview({ sections: [s('fences', 'pending', 'Fences')] }).notApproved, ['Fences']);
});

test('a section sent back for revision blocks the report', () => {
  assert.deepEqual(reportReview({ sections: [s('driveway', 'REVISION_REQUESTED', 'Driveway')] }), { reviewed: false, reason: 'sections', message: REPORT_NOT_REVIEWED_MESSAGE, notApproved: ['Driveway'] });
  assert.deepEqual(reportReview({ sections: [s('driveway', 'revision-requested', 'Driveway')] }).notApproved, ['Driveway']);
});

test('a missing or unknown review status counts as not approved', () => {
  assert.equal(reportReview({ sections: [{ key: 'notes', name: 'Notes', reviewStatus: null }] }).reviewed, false);
  assert.equal(reportReview({ sections: [{ key: 'notes', name: 'Notes' }] }).reviewed, false);
});

test('Job Information is ignored whatever its status; nothing else is', () => {
  for (const st of ['PENDING', 'REVISION_REQUESTED', 'pending', 'revision-requested', '']) assert.equal(reportReview({ sections: [s('job-info', st)] }).reviewed, true, st);
  assert.equal(isJobInfoSection({ key: 'job-info' }), true);
  assert.equal(isJobInfoSection({ id: 'job-info' }), true);
  for (const key of ['description', 'notes', 'internal_areas', 'custom_structure']) assert.equal(isJobInfoSection({ key }), false, key);
});

test('apart from DRAFT, the inspection status plays no part (SUBMITTED / IN_REVIEW / APPROVED / REJECTED with every section approved are reviewed)', () => {
  for (const status of ['SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'submitted', 'in-review', 'approved', 'rejected']) {
    assert.equal(reportReview({ status, sections: [s('elevations', 'APPROVED')] }).reviewed, true, status);
  }
});

test('a DRAFT (returned to its inspector, or never sent for review) is never reviewed, even with every section approved', () => {
  const withInspector = { reviewed: false, reason: 'with-inspector', message: REPORT_WITH_INSPECTOR_MESSAGE, notApproved: [] };
  assert.deepEqual(reportReview({ status: 'DRAFT', sections: [s('job-info', 'APPROVED'), s('elevations', 'APPROVED'), s('fences', 'APPROVED')] }), withInspector, 'returned, all approved');
  assert.deepEqual(reportReview({ status: 'draft', sections: [s('elevations', 'PENDING')] }), withInspector, 'web value; the DRAFT message wins over the section list');
  assert.deepEqual(reportReview({ status: 'DRAFT', sections: [] }), withInspector, 'never submitted, no sections');
  assert.equal(isWithInspector('DRAFT'), true);
  assert.equal(isWithInspector('draft'), true);
  for (const st of ['SUBMITTED', 'in-review', undefined, null, '']) assert.equal(isWithInspector(st), false, String(st));
});

test('not-approved names keep the inspection order; the preview shows at most 8 then "+N more"', () => {
  const many = Array.from({ length: 11 }, (_, i) => s(`k${i}`, 'PENDING', `Section ${i + 1}`));
  const r = reportReview({ sections: many });
  assert.deepEqual(r.notApproved, many.map((x) => x.name));
  assert.deepEqual(notApprovedPreview(r.notApproved), { shown: r.notApproved.slice(0, 8), more: 3 });
  assert.deepEqual(notApprovedPreview(['A', 'B']), { shown: ['A', 'B'], more: 0 });
});

test('the wording and code', () => {
  assert.equal(REPORT_NOT_REVIEWED_CODE, 'REPORT_NOT_REVIEWED');
  assert.equal(REPORT_NOT_REVIEWED_TITLE, "Report can't be generated yet");
  assert.equal(REPORT_NOT_REVIEWED_MESSAGE, "This inspection hasn't been reviewed yet. The report can be generated once the review is complete.");
  assert.equal(REPORT_WITH_INSPECTOR_MESSAGE, 'This inspection has been returned to the inspector. The report can be generated once it is resubmitted and reviewed.');
});
