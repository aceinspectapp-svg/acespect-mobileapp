import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignDefects, assertProfile, PROFILES, ASK, LABEL } from './align-construction-defects-dec2026';
import { updateTemplateSchema } from '../modules/templates/templates.schemas';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; fields: Field[] };
const snapshot: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const section = (propertyType: string, sectionKey: string): Field[] =>
  copy(snapshot.find((r) => r.inspectionType === 'construction_stage' && r.propertyType === propertyType && r.sectionKey === sectionKey)!.fields);
/** The form as it was before the question. */
const before = (propertyType: string, sectionKey: string): Field[] => {
  const fields = section(propertyType, sectionKey).filter((f) => f.key !== ASK);
  fields.forEach((f, i) => (f.order = i));
  const list = fields.find((f) => f.key === 'defects')!;
  delete list.gate;
  const repeat = list.repeat as Record<string, unknown>;
  delete repeat.requireWhen;
  delete repeat.requiredInEach;
  return fields;
};

test('16 templates: the 8 stages, House and Apartment; nothing else', () => {
  assert.equal(PROFILES.length, 16);
  for (const p of PROFILES) assert.ok(snapshot.some((r) => r.inspectionType === p.inspectionType && r.propertyType === p.propertyType && r.sectionKey === p.sectionKey), p.sectionKey);
});

for (const { propertyType, sectionKey } of PROFILES) {
  test(`${propertyType} ${sectionKey}: the snapshot has the question; a second run changes nothing`, () => {
    const fields = section(propertyType, sectionKey);
    const was = JSON.stringify(fields);
    assert.deepEqual(alignDefects(fields).changes, []);
    assert.equal(JSON.stringify(fields), was);
    const [ask, list] = fields;
    assert.deepEqual([ask!.key, ask!.type, ask!.label, ask!.required, ask!.order], [ASK, 'yesno', LABEL, true, 0]);
    assert.deepEqual(list!.gate, { fieldKey: ASK, equals: 'yes' });
    assert.deepEqual((list!.repeat as Record<string, unknown>).requireWhen, { fieldKey: ASK, equals: ['yes'] });
    // Each defect still needs what it needed before.
    assert.deepEqual((list!.itemFields as Field[]).map((f) => [f.key, f.required]), [['location', true], ['description', true], ['photos', true]]);
  });

  test(`${propertyType} ${sectionKey}: only the question and the list's rules change; twice is the same as once`, () => {
    const old = before(propertyType, sectionKey);
    const fields = copy(old);
    const r = alignDefects(fields);
    assert.equal(r.changes.length, 3, r.changes.join('\n'));
    assert.deepEqual(fields, section(propertyType, sectionKey));
    const listOf = (l: Field[]) => ({ ...l.find((f) => f.key === 'defects')!, gate: undefined, order: 0, repeat: undefined });
    assert.deepEqual(listOf(fields), listOf(old)); // label, item fields: untouched
    assert.deepEqual(alignDefects(fields).changes, []);
  });

  test(`${propertyType} ${sectionKey}: the template editor keeps the rules when the form is saved`, () => {
    const saved = updateTemplateSchema.parse({ fields: section(propertyType, sectionKey) }).fields!;
    const list = saved.find((f) => f.key === 'defects')!;
    assert.deepEqual(list.repeat?.requiredInEach, ['location', 'description', 'photos']);
    assert.deepEqual(list.repeat?.requireWhen, { fieldKey: ASK, equals: ['yes'] });
  });
}

test('typical defects, previous defects and summaries are not touched', () => {
  for (const r of snapshot.filter((x) => x.inspectionType === 'construction_stage' && /_(typical_defects|previous_defects|summary)$/.test(x.sectionKey))) {
    assert.ok(!r.fields.some((f) => f.key === ASK), r.sectionKey);
    assert.throws(() => assertProfile(r), /refusing/);
  }
});

test('the list is found by key: an edited, unsorted form keeps its order and labels; a form without the list or gated elsewhere is left alone', () => {
  const fields: Field[] = [
    { key: 'note', type: 'text', label: 'Note', order: 3 },
    { key: 'defects', type: 'repeating-group', label: 'Defects (edited)', order: 1, repeat: { addable: true, itemNoun: 'defect' }, itemFields: [] },
  ];
  alignDefects(fields);
  assert.deepEqual(fields.map((f) => f.key), [ASK, 'defects', 'note']);
  assert.equal(fields[1]!.label, 'Defects (edited)');
  assert.equal((fields[1]!.repeat as Record<string, unknown>).itemNoun, 'defect');

  const none: Field[] = [{ key: 'note', type: 'text', label: 'Note', order: 0 }];
  assert.deepEqual(alignDefects(none).changes, []);
  assert.match(alignDefects(none).skipped[0]!, /defects list not found/);

  const gated: Field[] = [{ key: 'defects', type: 'repeating-group', label: 'x', order: 0, gate: { fieldKey: 'other', equals: 'a' }, repeat: {} }];
  assert.deepEqual(alignDefects(gated).changes, []);
  assert.match(alignDefects(gated).skipped[0]!, /already depends on "other"/);
});

test('a form read back from the database (a JSON object\'s keys in another order) counts as aligned', () => {
  const fields = section('apartment', 'pci_defects');
  const list = fields.find((f) => f.key === 'defects')!;
  list.gate = { equals: 'yes', fieldKey: ASK };
  const repeat = list.repeat as Record<string, unknown>;
  list.repeat = Object.fromEntries(Object.entries(repeat).reverse());
  assert.deepEqual(alignDefects(fields).changes, []);
});

test('refuses any other template', () => {
  assert.doesNotThrow(() => assertProfile({ inspectionType: 'construction_stage', propertyType: 'apartment', sectionKey: 'lf_defects' }));
  for (const row of [
    { inspectionType: 'construction_stage', propertyType: 'apartment', sectionKey: 'pci_typical_defects' },
    { inspectionType: 'construction_stage', propertyType: 'residential_house', sectionKey: 'fr_previous_defects' },
    { inspectionType: 'dilapidation', propertyType: 'residential_house', sectionKey: 'pp_defects' },
    { inspectionType: 'construction_stage', propertyType: 'commercial_properties', sectionKey: 'pp_defects' },
  ]) assert.throws(() => assertProfile(row), /refusing/);
});
