import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignDescription, assertProfile, PROFILES } from './align-dilap-construction-stage-dec2026';
import { updateTemplateSchema } from '../modules/templates/templates.schemas';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; fields: Field[] };
const snapshot: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const description = (propertyType: string): Field[] =>
  copy(snapshot.find((r) => r.inspectionType === 'dilapidation' && r.propertyType === propertyType && r.sectionKey === 'description')!.fields);
/** The form as it was before the question. */
const before = (propertyType: string): Field[] => {
  const fields = description(propertyType).filter((f) => f.key !== 'underConstruction');
  fields.forEach((f, i) => (f.order = i));
  const stage = fields.find((f) => f.key === 'underConstructionStage')!;
  delete stage.gate;
  delete stage.requiredInGroup;
  return fields;
};

for (const { propertyType } of PROFILES) {
  test(`${propertyType}: the snapshot has the question; a second run changes nothing`, () => {
    const fields = description(propertyType);
    const was = JSON.stringify(fields);
    assert.deepEqual(alignDescription(fields).changes, []);
    assert.equal(JSON.stringify(fields), was);
  });

  test(`${propertyType}: only the question, the stage's rule and the numbering change; twice is the same as once`, () => {
    const old = before(propertyType);
    const fields = copy(old);
    const r = alignDescription(fields);
    assert.equal(r.changes.length, 3, r.changes.join('\n'));
    assert.deepEqual(fields, description(propertyType));
    assert.equal(fields[fields.findIndex((f) => f.key === 'constructedYear') - 1]!.key, 'underConstruction');
    const rest = (list: Field[]) => list.filter((f) => !['underConstruction', 'underConstructionStage'].includes(f.key)).map((f) => ({ ...f, order: 0 }));
    assert.deepEqual(rest(fields), rest(old)); // the year question and every Scope question are untouched
    assert.deepEqual(alignDescription(fields).changes, []);
  });

  test(`${propertyType}: the template editor keeps requiredInGroup when the form is saved`, () => {
    const saved = updateTemplateSchema.parse({ fields: description(propertyType) }).fields!;
    assert.equal(saved.find((f) => f.key === 'underConstructionStage')!.requiredInGroup, true);
  });
}

test('fields are found by key: edited, unsorted forms keep their order and labels; a form without both age questions is left alone', () => {
  const fields: Field[] = [
    { key: 'underConstructionStage', type: 'text', label: 'Stage (edited)', order: 7 },
    { key: 'windows', type: 'text', label: 'Windows', order: 2 },
    { key: 'constructedYear', type: 'text', label: 'Built', order: 5, required: true },
  ];
  alignDescription(fields);
  assert.deepEqual(fields.map((f) => f.key), ['windows', 'underConstruction', 'constructedYear', 'underConstructionStage']);
  assert.equal(fields[3]!.label, 'Stage (edited)');
  assert.equal(fields[3]!.required, true);

  const none: Field[] = [{ key: 'constructedYear', type: 'text', label: 'Built', order: 0 }];
  const r = alignDescription(none);
  assert.deepEqual(r.changes, []);
  assert.match(r.skipped[0]!, /underConstructionStage not found/);

  const gated: Field[] = [...copy(none), { key: 'underConstructionStage', type: 'text', label: 'x', order: 1, gate: { fieldKey: 'other', equals: 'a' } }];
  assert.deepEqual(alignDescription(gated).changes, []);
});

test('a form read back from the database (a JSON object\'s keys in another order) counts as aligned', () => {
  const fields = description('residential_house');
  const stage = fields.find((f) => f.key === 'underConstructionStage')!;
  stage.gate = { equals: 'yes', fieldKey: 'underConstruction' };
  assert.deepEqual(alignDescription(fields).changes, []);
});

test('refuses any other template', () => {
  assert.doesNotThrow(() => assertProfile({ inspectionType: 'dilapidation', propertyType: 'residential_house', sectionKey: 'description' }));
  for (const row of [
    { inspectionType: 'pre_purchase', propertyType: 'residential_house', sectionKey: 'description' },
    { inspectionType: 'dilapidation', propertyType: 'apartment', sectionKey: 'description' },
    { inspectionType: 'dilapidation', propertyType: 'residential_house', sectionKey: 'fences' },
  ]) assert.throws(() => assertProfile(row), /refusing/);
});
