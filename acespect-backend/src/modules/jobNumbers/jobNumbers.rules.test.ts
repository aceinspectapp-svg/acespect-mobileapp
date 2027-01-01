import test from 'node:test';
import assert from 'node:assert/strict';
import { isOtherStage, mayDecide, needsApproval, numberKey, sameProperty } from './jobNumbers.rules';

test('a job number is the same however it is written', () => {
  for (const written of ['V261204', 'VIC-261204', 'vic 261204', ' v261204 ', '261204', 'VIC261204']) assert.equal(numberKey(written), '261204', written);
  for (const written of ['VIC-B-12', 'VB-12', 'B-12', 'b 12']) assert.equal(numberKey(written), 'b12', written);
  // A letter after the number makes it another one.
  assert.equal(numberKey('VIC-261204-B'), '261204b');
  assert.deepEqual(['', '  ', '-', 'V', 'VIC-', null, undefined].map(numberKey), ['', '', '', '', '', '', '']);
});

test('two addresses typed by different people are of one property, or are not', () => {
  const same: [string, string][] = [
    ['1 Test St, Richmond VIC 3121', '1 Test Street, Richmond'], ['Unit 2/1 Test St', '2/1 Test Street, Kew'], ['U2/1 TEST ST', 'Unit 2, 1 Test St'], ['Lot 5 Hill Rd', 'lot 5, Hill Road'],
    ['1 Test St', ''], ['', ''], ['10-12 Test St', '10 - 12 Test Street'],
  ];
  for (const [a, b] of same) assert.ok(sameProperty(a, b) && sameProperty(b, a), `${a} | ${b}`);
  for (const [a, b] of [['1 Test St', '3 Test St'], ['1 Test St', '1 Hill St'], ['2/1 Test St', '1 Test St'], ['1A Test St', '1 Test St']] as const) assert.ok(!sameProperty(a, b), `${a} | ${b}`);
});

test('only another stage of the same building may share the number without being asked about', () => {
  const place = (stageId: string | null, address = '1 Test St, Kew') => ({ stageId, address }) as Parameters<typeof needsApproval>[0][number];
  const slab = { stageId: 'slab', address: '1 Test Street, Kew' };
  assert.equal(isOtherStage(place('framework'), slab), true);
  assert.equal(needsApproval([place('pre_pour'), place('framework')], slab), false);
  assert.equal(needsApproval([], slab), false);
  for (const [why, place_, job] of [
    ['the same stage again', place('slab'), slab], ['another building', place('framework', '9 Hill St'), slab], ['an inspection of another type has it', place(null), slab],
    ['it is for another type', place('framework'), { address: '1 Test St, Kew' }], ['neither is a stage', place(null), {}],
  ] as const) assert.equal(needsApproval([place('pre_pour'), place_], job), true, why);
});

test('an admin decides, and never the one who asked', () => {
  const request = { askedById: 'a1', status: 'pending' };
  assert.equal(mayDecide({ id: 'a2', role: 'ADMIN' }, request), true);
  assert.equal(mayDecide({ id: 'a1', role: 'ADMIN' }, request), false);
  for (const role of ['CLIENT_SERVICES', 'REVIEWER', 'INSPECTOR']) assert.equal(mayDecide({ id: 'x', role }, request), false, role);
  for (const status of ['approved', 'declined', 'withdrawn']) assert.equal(mayDecide({ id: 'a2', role: 'ADMIN' }, { ...request, status }), false, status);
});
