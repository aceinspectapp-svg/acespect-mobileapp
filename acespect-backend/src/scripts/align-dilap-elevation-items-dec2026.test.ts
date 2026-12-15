import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { alignSection, ITEMS } from './align-dilap-elevation-items-dec2026';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; fields: Field[] };
const rows: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const form = (propertyType: string, sectionKey: string): Field[] =>
  JSON.parse(JSON.stringify(rows.find((r) => r.inspectionType === 'dilapidation' && r.propertyType === propertyType && r.sectionKey === sectionKey)!.fields));
const group = (fields: Field[]): Field[] => fields[0]!.itemFields!;
const isItem = (k: string) => ITEMS.some((i) => k === i || k === `${i}Photos`);

for (const propertyType of ['residential_house', 'commercial_properties']) {
  for (const sectionKey of ['elevations', 'garage_carport_sheds']) {
    test(`${propertyType} ${sectionKey}: the items ask only on "Any damage / defects? Yes", optional; second run no-op`, () => {
      const fields = form(propertyType, sectionKey);
      alignSection(sectionKey, fields);
      const items = group(fields);
      const moved = items.filter((f) => isItem(f.key));
      assert.ok(moved.length >= 6, 'at least three items and their photos');
      for (const f of moved) {
        assert.equal((f.gate as { fieldKey: string }).fieldKey, 'hasDefects', f.key);
        assert.equal((f.gate as { equals: string }).equals, 'yes');
        assert.ok((f.gate as { also?: unknown }).also, 'still only where the elevation / structure is in scope');
        assert.ok(!f.required, `${f.key} optional`);
        if (f.type === 'chip-multiselect') assert.ok(f.options!.some((o) => o.value === 'not_applicable_item' && o.exclusive), `${f.key} has Not applicable`);
      }
      const before = group(form(propertyType, sectionKey)).map((f) => f.key);
      assert.deepEqual(items.map((f) => f.key), before, 'no question moves');
      if (sectionKey === 'elevations') assert.ok(!items.find((f) => f.key === 'partialInspection')!.required, 'partly inspected is optional');
      assert.equal(alignSection(sectionKey, fields), false);
    });
  }
}

test('a form without the defect question is left alone', () => {
  const fields: Field[] = [{ key: 'sides', type: 'repeating-group', label: 'Elevations', order: 0, itemFields: [{ key: 'cladding', type: 'chip-multiselect', label: 'Cladding', order: 0, required: true, options: [] }] }];
  assert.equal(alignSection('elevations', fields), false);
});
