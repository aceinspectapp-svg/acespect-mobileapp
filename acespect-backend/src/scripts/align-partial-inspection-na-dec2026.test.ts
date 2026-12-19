import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { alignSection, PARTLY_NOT_APPLICABLE } from './align-partial-inspection-na-dec2026';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; fields: Field[] };
const rows: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const form = (propertyType: string): Field[] =>
  JSON.parse(JSON.stringify(rows.find((r) => r.inspectionType === 'dilapidation' && r.propertyType === propertyType && r.sectionKey === 'elevations')!.fields));
const partly = (fields: Field[]): Field => fields.find((f) => f.key === 'sides')!.itemFields!.find((f) => f.key === 'partialInspection')!;
const withoutNa = (fields: Field[]): Field[] => {
  const p = partly(fields);
  p.options = p.options!.filter((o) => o.value !== PARTLY_NOT_APPLICABLE.value);
  return fields;
};

for (const propertyType of ['residential_house', 'commercial_properties']) {
  test(`${propertyType} elevations: "Could only be partly inspected to the" gets an exclusive N/A after Other; nothing else changes; second run no-op`, () => {
    const before = withoutNa(form(propertyType));
    const fields = JSON.parse(JSON.stringify(before)) as Field[];
    assert.equal(alignSection('elevations', fields), true);
    const options = partly(fields).options!;
    assert.deepEqual(options.map((o) => o.label), ['Front', 'Rear', 'Side', 'To parapet above the roof line', 'Other', 'N/A']);
    assert.deepEqual(options.at(-1), { value: 'not_applicable_item', label: 'N/A', exclusive: true });
    // Only that one option is new: every other question, and this one's other options, are as they were.
    partly(fields).options = options.slice(0, -1);
    assert.deepEqual(fields, before);
    partly(fields).options = options;
    assert.equal(alignSection('elevations', fields), false, 'second run changes nothing');
  });

  test(`${propertyType}: the snapshot already has it (the script was run with --snapshot)`, () => {
    assert.ok(partly(form(propertyType)).options!.some((o) => o.value === 'not_applicable_item' && o.label === 'N/A' && o.exclusive));
  });
}

test('other sections, and a form without the question, are left alone', () => {
  assert.equal(alignSection('garage_carport_sheds', form('residential_house')), false);
  const bare: Field[] = [{ key: 'sides', type: 'repeating-group', label: 'Elevations', order: 0, itemFields: [{ key: 'orientation', type: 'chip-select', label: 'Orientation', order: 0, options: [] }] }];
  assert.equal(alignSection('elevations', bare), false);
});
