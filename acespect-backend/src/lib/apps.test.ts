import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { appsFor, hasHouspectAccess } from './apps';
import { isOffice, isStaff, roleLabel } from './roles';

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
  it('admins, reviewers and Client Services always get Houspect, whatever is stored', () => {
    for (const role of ['ADMIN', 'REVIEWER', 'CLIENT_SERVICES']) assert.equal(hasHouspectAccess({ role, houspectAccess: false }), true, role);
  });
  it('an account read before the setting existed keeps Houspect', () => {
    assert.deepEqual(appsFor({ role: 'INSPECTOR' }), ['houspect', 'qc']);
  });
});

describe('the account roles', () => {
  const roles = ['INSPECTOR', 'ADMIN', 'REVIEWER', 'CLIENT', 'FIELD_USER', 'CLIENT_SERVICES'];
  it('the office makes inspections: admins and Client Services', () => {
    assert.deepEqual(roles.filter(isOffice), ['ADMIN', 'CLIENT_SERVICES']);
    assert.deepEqual(roles.filter(isStaff), ['ADMIN', 'REVIEWER', 'CLIENT_SERVICES']);
  });
  it('are written the way people say them', () => {
    assert.deepEqual(roles.map(roleLabel), ['Inspector', 'Admin', 'Reviewer', 'Client', 'Field User', 'Client Services']);
  });
});
