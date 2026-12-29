import test from 'node:test';
import assert from 'node:assert/strict';
import { shownStatus } from './shownStatus';

const s = (key: string, reviewStatus = 'PENDING') => ({ key, reviewStatus });
const show = (status: 'DRAFT' | 'SUBMITTED' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED', reviewerId: string | null, ...sections: { key: string; reviewStatus: string }[]) =>
  shownStatus({ status, reviewerId, sections });

test('sent for review and nobody has it yet: Submitted', () => {
  assert.equal(show('SUBMITTED', null, s('job-info'), s('elevations'), s('fences')), 'SUBMITTED');
});

test('a reviewer has it: In Review, whatever has been approved so far', () => {
  assert.equal(show('SUBMITTED', 'r1', s('job-info'), s('elevations')), 'IN_REVIEW');
  assert.equal(show('SUBMITTED', 'r1', s('elevations', 'APPROVED'), s('fences')), 'IN_REVIEW');
  assert.equal(show('SUBMITTED', 'r1', s('elevations', 'APPROVED'), s('fences', 'REVISION_REQUESTED')), 'IN_REVIEW');
});

test('an admin who reviews it without taking it: In Review from the first section approved or sent back', () => {
  assert.equal(show('SUBMITTED', null, s('elevations', 'APPROVED'), s('fences')), 'IN_REVIEW');
  assert.equal(show('SUBMITTED', null, s('elevations', 'REVISION_REQUESTED'), s('fences')), 'IN_REVIEW');
});

test('every section approved: Approved -- Job Information does not count, as for the report', () => {
  assert.equal(show('SUBMITTED', 'r1', s('job-info'), s('elevations', 'APPROVED'), s('fences', 'APPROVED')), 'APPROVED');
  assert.equal(show('SUBMITTED', null, s('job-info'), s('elevations', 'APPROVED')), 'APPROVED');
  // An approval taken back (Undo approval) puts it back in review.
  assert.equal(show('SUBMITTED', 'r1', s('elevations', 'APPROVED'), s('fences', 'PENDING')), 'IN_REVIEW');
});

test('with its inspector it is a draft, even with every section still approved from the round before', () => {
  assert.equal(show('DRAFT', 'r1', s('elevations', 'APPROVED')), 'DRAFT');
  assert.equal(show('DRAFT', null), 'DRAFT');
  assert.equal(show('REJECTED', 'r1', s('elevations', 'APPROVED')), 'REJECTED');
});

test('only Job Information arrived: there is nothing to approve, so never Approved on that alone', () => {
  assert.equal(show('SUBMITTED', null), 'SUBMITTED');
  assert.equal(show('SUBMITTED', null, s('job-info', 'APPROVED')), 'SUBMITTED');
  assert.equal(show('SUBMITTED', 'r1', s('job-info', 'APPROVED')), 'IN_REVIEW');
});

test('a status somebody stored through the API still counts when the sections do not say otherwise', () => {
  assert.equal(show('IN_REVIEW', null, s('elevations')), 'IN_REVIEW');
  assert.equal(show('APPROVED', null), 'APPROVED');
  assert.equal(show('APPROVED', null, s('elevations')), 'IN_REVIEW', 'its report cannot be generated yet');
});
