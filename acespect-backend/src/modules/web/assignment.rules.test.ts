import test from 'node:test';
import assert from 'node:assert/strict';
import { assignDenial, canEdit, canRespondToTransfer, canViewDetail, isWithInspector, moveToReviewDenial, returnDenial, transferRequestDenial } from './assignment.rules';

const admin = { id: 'a', role: 'ADMIN' };
const rev1 = { id: 'r1', role: 'REVIEWER' };
const rev2 = { id: 'r2', role: 'REVIEWER' };
const inspector = { id: 'i', role: 'INSPECTOR' };
const unassigned = { reviewerId: null, status: 'SUBMITTED' };
const mine = { reviewerId: 'r1', status: 'IN_REVIEW' };

test('view: own and unassigned are open to a reviewer, another reviewer\'s is not', () => {
  assert.equal(canViewDetail(rev1, mine), true);
  assert.equal(canViewDetail(rev1, unassigned), true);
  assert.equal(canViewDetail(rev2, mine), false);
  assert.equal(canViewDetail(admin, mine), true);
  assert.equal(canViewDetail(inspector, unassigned), false);
});

test('edit: only the assignee or an admin; unassigned is read-only until taken', () => {
  assert.equal(canEdit(rev1, mine), true);
  assert.equal(canEdit(rev2, mine), false);
  assert.equal(canEdit(rev1, unassigned), false);
  assert.equal(canEdit(admin, unassigned), true);
  assert.equal(canEdit(inspector, mine), false);
});

test('move to review: an admin, for one that was returned and has not come back', () => {
  const returned = { status: 'DRAFT', returnedAt: new Date() };
  assert.equal(moveToReviewDenial(admin, returned), null);
  for (const who of [rev1, inspector]) assert.equal(moveToReviewDenial(who, returned), 'NOT_ADMIN');
  assert.equal(moveToReviewDenial(admin, { status: 'DRAFT', returnedAt: null, submittedFromPhoneAt: new Date() }), null, 'or one sent in from the phone');
  assert.equal(moveToReviewDenial(admin, { status: 'DRAFT', returnedAt: null, submittedFromPhoneAt: null }), 'NOT_SENT', 'one still being done is its inspector\'s to send');
  assert.equal(moveToReviewDenial(admin, { status: 'SUBMITTED', returnedAt: null }), 'NOT_WITH_INSPECTOR');
});

test('assign: a reviewer takes an unassigned inspection, but not one held by someone else', () => {
  assert.equal(assignDenial(rev2, unassigned, 'r2'), null);
  assert.equal(assignDenial(rev2, mine, 'r2'), 'ASSIGNED_TO_OTHER');
  assert.equal(assignDenial(rev2, mine, 'r3'), 'ASSIGNED_TO_OTHER');
});

test('assign: the holder may hand over; an admin may always reassign; no-ops and drafts are refused', () => {
  assert.equal(assignDenial(rev1, mine, 'r2'), null);
  assert.equal(assignDenial(admin, mine, 'r2'), null);
  assert.equal(assignDenial(rev1, mine, 'r1'), 'SAME_ASSIGNEE');
  assert.equal(assignDenial(rev1, { reviewerId: null, status: 'DRAFT' }, 'r1'), 'NOT_SUBMITTED');
  assert.equal(assignDenial(inspector, unassigned, 'r1'), 'NOT_REVIEWER');
});

test('transfer request: only for an inspection another reviewer holds', () => {
  assert.equal(transferRequestDenial(rev2, mine), null);
  assert.equal(transferRequestDenial(rev1, mine), 'ALREADY_YOURS');
  assert.equal(transferRequestDenial(rev2, unassigned), 'UNASSIGNED');
  assert.equal(transferRequestDenial(admin, mine), 'NOT_REVIEWER');
  assert.equal(transferRequestDenial(rev2, { reviewerId: 'r1', status: 'DRAFT' }), 'NOT_SUBMITTED');
});

test('responding: only the holder named on the request, or an admin', () => {
  const req = { fromReviewerId: 'r1' };
  assert.equal(canRespondToTransfer(rev1, req), true);
  assert.equal(canRespondToTransfer(rev2, req), false);
  assert.equal(canRespondToTransfer(admin, req), true);
});

test('return to inspector: the assigned reviewer or an admin, once submitted, never once the final report is uploaded', () => {
  const open = { ...mine, locked: false };
  assert.equal(returnDenial(rev1, open), null);
  assert.equal(returnDenial(admin, open), null);
  assert.equal(returnDenial(admin, { ...unassigned, locked: false }), null);
  assert.equal(returnDenial(rev2, open), 'NOT_ASSIGNEE');
  assert.equal(returnDenial(rev1, { ...unassigned, locked: false }), 'NOT_ASSIGNEE', 'an unassigned one must be taken first');
  assert.equal(returnDenial(inspector, open), 'NOT_REVIEWER');
  assert.equal(returnDenial({ id: 'f', role: 'FIELD_USER' }, open), 'NOT_REVIEWER');
  assert.equal(returnDenial(rev1, { reviewerId: 'r1', status: 'DRAFT', locked: false }), 'NOT_SUBMITTED');
  assert.equal(returnDenial(rev1, { ...mine, locked: true }), 'REPORT_LOCKED');
  assert.equal(returnDenial(admin, { ...mine, locked: true }), 'REPORT_LOCKED');
  for (const status of ['SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED']) assert.equal(returnDenial(rev1, { reviewerId: 'r1', status, locked: false }), null, status);
});

test('a returned inspection is with its inspector only while it is a draft', () => {
  assert.equal(isWithInspector({ status: 'DRAFT', returnedAt: new Date() }), true);
  assert.equal(isWithInspector({ status: 'DRAFT', returnedAt: null }), false);
  assert.equal(isWithInspector({ status: 'SUBMITTED', returnedAt: new Date() }), false);
});
