import test from 'node:test';
import assert from 'node:assert/strict';

// The module reads the server settings when it loads: give it what it needs, without a database.
process.env.DATABASE_URL ||= 'postgresql://unused@localhost:5432/unused';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { isPhoneClient, mobileSessionApplies, stillThisPhone } = require('./mobileSession') as typeof import('./mobileSession');

// One phone per inspector (SINGLE_MOBILE_SESSION). The rule itself, without a database.

const inspector = { role: 'INSPECTOR', houspectAccess: true };

test('the newest phone sign-in wins; an earlier phone is signed out', () => {
  assert.equal(stillThisPhone({ ...inspector, tokenSid: 'B', currentSid: 'B', phone: true }, true), true);
  assert.equal(stillThisPhone({ ...inspector, tokenSid: 'A', currentSid: 'B', phone: true }, true), false);
  // Back on phone A (signed in again there): A's new sign-in is the current one, B's is not.
  assert.equal(stillThisPhone({ ...inspector, tokenSid: 'A2', currentSid: 'A2', phone: true }, true), true);
  assert.equal(stillThisPhone({ ...inspector, tokenSid: 'B', currentSid: 'A2', phone: true }, true), false);
});

test('the web portal, reviewers, admins and QC-only people are never affected', () => {
  assert.equal(stillThisPhone({ ...inspector, phone: false, currentSid: 'B' }, true), true, 'web token');
  for (const role of ['REVIEWER', 'ADMIN']) assert.equal(stillThisPhone({ role, houspectAccess: true, tokenSid: 'A', currentSid: 'B', phone: true }, true), true, role);
  assert.equal(stillThisPhone({ role: 'INSPECTOR', houspectAccess: false, tokenSid: 'A', currentSid: 'B', phone: true }, true), true, 'QC only');
  assert.equal(mobileSessionApplies({ role: 'REVIEWER' }), false);
  assert.equal(mobileSessionApplies(inspector), true);
});

test('with the switch off nobody is signed out', () => {
  assert.equal(stillThisPhone({ ...inspector, tokenSid: 'A', currentSid: 'B', phone: true }, false), true);
});

test('nobody is signed out at release: a phone token from before has no sign-in id and holds until a phone signs in under the rule', () => {
  assert.equal(stillThisPhone({ ...inspector, phone: true, currentSid: null }, true), true);
  assert.equal(stillThisPhone({ ...inspector, phone: null, currentSid: 'B' }, true), true, 'a token that does not say where it is from');
  assert.equal(stillThisPhone({ ...inspector, phone: true, currentSid: 'B' }, true), false, 'another phone signed in since');
});

test('anything that does not say it is the web portal is a phone', () => {
  assert.equal(isPhoneClient('web'), false);
  assert.equal(isPhoneClient('mobile'), true);
  assert.equal(isPhoneClient(null), true);
});
