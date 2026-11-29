import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { appsFor, hasHouspectAccess } from './apps';

describe('which apps a person may use on the phone', () => {
  it('a Houspect inspector gets Houspect and QC', () => {
    assert.deepEqual(appsFor({ role: 'INSPECTOR', houspectAccess: true }), ['houspect', 'qc']);
  });
  it('a QC private inspector (INSPECTOR without Houspect access) gets QC only', () => {
    assert.deepEqual(appsFor({ role: 'INSPECTOR', houspectAccess: false }), ['qc']);
  });
  it('QC client, contractor and trade people get QC only', () => {
    assert.deepEqual(appsFor({ role: 'CLIENT', houspectAccess: false }), ['qc']);
    assert.deepEqual(appsFor({ role: 'FIELD_USER', houspectAccess: false }), ['qc']);
  });
  it('admins and reviewers always get Houspect, whatever is stored', () => {
    assert.equal(hasHouspectAccess({ role: 'ADMIN', houspectAccess: false }), true);
    assert.equal(hasHouspectAccess({ role: 'REVIEWER', houspectAccess: false }), true);
  });
  it('an account read before the setting existed keeps Houspect', () => {
    assert.deepEqual(appsFor({ role: 'INSPECTOR' }), ['houspect', 'qc']);
  });
});
