import test from 'node:test';
import assert from 'node:assert/strict';
import { isStaleCopy, savedFrom } from './saveNumber';

// The save number (which copy of a draft a device is working on), without a database.

test('a save based on the copy the server holds is taken; one based on an older copy is refused', () => {
  assert.equal(isStaleCopy({ saveNumber: 3, lastSavedDevice: 'A' }, { baseSaveNumber: 3, deviceId: 'B' }), false);
  assert.equal(isStaleCopy({ saveNumber: 3, lastSavedDevice: 'B' }, { baseSaveNumber: 2, deviceId: 'A' }), true);
  assert.equal(isStaleCopy({ saveNumber: 3, lastSavedDevice: 'web' }, { baseSaveNumber: 2, deviceId: 'A' }), true, 'saved on the web since');
  assert.equal(isStaleCopy({ saveNumber: 3, lastSavedDevice: null }, { baseSaveNumber: 2, deviceId: 'A' }), true, 'returned or passed on since');
});

test('a device resending its own save (the answer was lost) is not an older copy', () => {
  assert.equal(isStaleCopy({ saveNumber: 3, lastSavedDevice: 'A' }, { baseSaveNumber: 2, deviceId: 'A' }), false);
  assert.equal(isStaleCopy({ saveNumber: 3, lastSavedDevice: 'A' }, { baseSaveNumber: 2 }), true, 'without saying which device, it is not trusted');
});

test('a save that does not say which copy it is based on is not checked', () => {
  assert.equal(isStaleCopy({ saveNumber: 9, lastSavedDevice: 'B' }, { deviceId: 'A' }), false);
});

test('where the last save came from', () => {
  assert.equal(savedFrom('web'), 'web');
  assert.equal(savedFrom('0f3c-phone-id'), 'phone');
  assert.equal(savedFrom(null), 'office');
});
