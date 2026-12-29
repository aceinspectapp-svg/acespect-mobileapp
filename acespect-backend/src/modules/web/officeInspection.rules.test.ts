import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultJobPrefix, initialsOf, isDay, isUnopened, isUntouched, jobInfoAnswers, kindProblem, officeJobNumber, OFFICE_PROPERTIES, OFFICE_TYPES, type OfficePropertyId, type OfficeTypeId } from './officeInspection.rules';

test('a job number is written as the phone form writes it, however it was typed', () => {
  const cases: [string, string, string][] = [
    ['261204', 'VIC-', 'VIC-261204'], ['VIC-261204', 'VIC-', 'VIC-261204'], ['vic 261204', 'VIC-', 'VIC-261204'], ['V261204', 'VIC-', 'VIC-261204'], ['VIC261204', 'VIC-', 'VIC-261204'],
    ['261204', 'V', 'V261204'], ['VIC-261204', 'V', 'V261204'], ['v261204', 'V', 'V261204'], ['  V 261204 ', 'V', 'V261204'],
    ['VIC-261204-B', 'VIC-', 'VIC-261204-B'], ['ABC', 'VIC-', 'VIC-ABC'], ['vic-ABC', 'VIC-', 'VIC-ABC'],
    ['VIC-261204', '', 'VIC-261204'], // a form without a fixed start keeps what was typed
    ['', 'VIC-', ''], ['VIC-', 'VIC-', ''], ['V', 'V', ''], ['   ', 'V', ''], // nothing after the start is no job number
  ];
  for (const [typed, prefix, written] of cases) assert.equal(officeJobNumber(typed, prefix), written, `${JSON.stringify(typed)} with ${JSON.stringify(prefix)}`);
  assert.deepEqual((Object.keys(OFFICE_TYPES) as OfficeTypeId[]).map(defaultJobPrefix), ['VIC-', 'VIC-', 'V', 'VIC-']);
});

test('each type is offered for its own property types only, and only a construction stage has a stage', () => {
  const ok: string[] = [];
  for (const type of Object.keys(OFFICE_TYPES) as OfficeTypeId[]) {
    for (const property of Object.keys(OFFICE_PROPERTIES) as OfficePropertyId[]) {
      if (kindProblem(type, property, type === 'construction_stage' ? 'slab' : null) === null) ok.push(`${type}:${property}`);
    }
  }
  assert.deepEqual(ok, [
    'dilapidation:residential_house', 'dilapidation:apartment', 'dilapidation:commercial_properties', 'dilapidation:public_assets',
    'pre_purchase:residential_house', 'pre_purchase:apartment', 'pre_purchase:commercial_properties',
    'construction_stage:residential_house', 'construction_stage:apartment',
    'investigations:residential_house', 'investigations:apartment', 'investigations:commercial_properties',
  ]);
  assert.match(kindProblem('construction_stage', 'apartment')!, /Choose the construction stage/);
  assert.match(kindProblem('pre_purchase', 'apartment', 'slab')!, /Only a Construction Stage/);
});

test('Job Information starts with what the office filled in, and leaves out what it did not', () => {
  const con = { name: 'Con Test-Person', email: 'con@example.test' };
  const details = { jobNo: 'VIC-261204', client: 'A Client', address: '1 Test St, Richmond VIC 3121', date: '2026-12-30' };
  assert.deepEqual(jobInfoAnswers(details, con), { jobNumber: 'VIC-261204', clientName: 'A Client', inspectionAddress: '1 Test St, Richmond VIC 3121', assignedInspector: 'Con Test-Person', inspectionDate: '2026-12-30' });
  // No date: no answer, so the phone fills in the day the inspector starts. A stage: initials, and the stage the form's choices depend on.
  assert.deepEqual(jobInfoAnswers({ ...details, date: null }, con, 'slab'), { jobNumber: 'VIC-261204', clientName: 'A Client', inspectionAddress: '1 Test St, Richmond VIC 3121', assignedInspector: 'CTP', constructionStage: 'slab' });
  assert.equal(jobInfoAnswers(details, { name: null, email: 'con@example.test' }).assignedInspector, 'con@example.test');
  assert.equal(initialsOf('test.inspector@example.test'), 'TI');
  assert.deepEqual(['2026-12-30', '2026-02-29', '2028-02-29', '2026-13-01', '30/12/2026', '2026-1-2', '0026-12-30', ''].map(isDay), [true, false, true, false, false, false, false, false]);
});

test('an office job is unopened until its inspector opens it, and untouched until they save something', () => {
  const job = { preparedById: 'admin', openedAt: null as Date | null, status: 'DRAFT', inspectorId: 'con', lastSavedById: 'admin' as string | null };
  assert.deepEqual([isUnopened(job), isUntouched(job)], [true, true]);
  assert.deepEqual([isUnopened({ ...job, openedAt: new Date() }), isUntouched(job)], [false, true]);
  assert.equal(isUntouched({ ...job, lastSavedById: 'con' }), false);
  for (const other of [{ ...job, preparedById: null }, { ...job, status: 'SUBMITTED' }]) assert.deepEqual([isUnopened(other), isUntouched(other)], [false, false]);
});
