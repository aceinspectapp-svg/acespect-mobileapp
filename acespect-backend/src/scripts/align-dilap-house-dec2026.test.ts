import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignSection, assertProfile, ELEVATION_REMOVALS, REMOVE_ELEVATION_ITEMS, SECTIONS } from './align-dilap-house-dec2026';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; fields: Field[] };
const snapshot: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const house = (key: string): Field[] =>
  JSON.parse(JSON.stringify(snapshot.find((r) => r.inspectionType === 'dilapidation' && r.propertyType === 'residential_house' && r.sectionKey === key)!.fields));
/** The form this script left, before "Any damage / defects?" replaced "No defects observed?" (align-dilap-defects-dec2026.ts). */
const PRE_DEFECTS = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'acespect-web', 'tests', 'fixtures', 'dilap-forms-pre-defect-question.json'), 'utf-8')).sections;
const asLeft = (key: string): Field[] => JSON.parse(JSON.stringify(PRE_DEFECTS[`dilapidation|residential_house|${key}`].fields));
const group = (fields: Field[], key: string): Field[] => fields.find((f) => f.key === key)!.itemFields!;
const keys = (fields: Field[]): string[] => [...fields].sort((a, b) => a.order - b.order).map((f) => f.key);

test('the snapshot is already aligned: a second run changes nothing (idempotent)', () => {
  for (const s of SECTIONS) {
    const fields = house(s);
    const before = JSON.stringify(fields);
    const r = alignSection(s, fields);
    assert.deepEqual(r.changes, [], s);
    assert.equal(JSON.stringify(fields), before, s);
  }
});

test('Elevations: cladding / windows & doors / eaves kept (removing them was a mistake, Dec 13 2026), photos straight above condition', () => {
  assert.equal(REMOVE_ELEVATION_ITEMS, false);
  const sides = keys(group(asLeft('elevations'), 'sides'));
  for (const k of ELEVATION_REMOVALS) assert.ok(sides.includes(k), k);
  assert.ok(sides.includes('downpipesGutters') && sides.includes('downpipesGuttersPhotos'));
  assert.equal(sides[sides.indexOf('condition') - 1], 'photos');
  assert.equal(sides[sides.indexOf('condition') + 1], 'noDefects');
});

test('Garage keeps its own cladding / windows / eaves questions', () => {
  const s = keys(group(house('garage_carport_sheds'), 'structures'));
  for (const k of ELEVATION_REMOVALS) assert.ok(s.includes(k), k);
  assert.equal(s[s.indexOf('wallsCondition') - 1], 'photos');
});

test('Fences offer Colorbond; the roof covering already did', () => {
  assert.ok(group(house('fences'), 'items').find((f) => f.key === 'material')!.options!.some((o) => o.value === 'colorbond'));
  assert.ok(group(house('roof_chimneys'), 'sections').find((f) => f.key === 'coveringType')!.options!.some((o) => o.value === 'colorbond'));
});

test('noDefects is optional and shows only for Satisfactory / New; damages stay optional for those conditions', () => {
  const scopes: [string, string | null][] = [
    ['elevations', 'sides'], ['fences', 'items'], ['garage_carport_sheds', 'structures'], ['internal_areas', 'rooms'], ['paving_paths', 'areas'],
    ['retaining_walls', 'items'], ['roof_chimneys', 'sections'], ['driveway', null], ['pool_spa', null], ['custom_structure', null],
  ];
  for (const [s, g] of scopes) {
    const f = g ? group(asLeft(s), g) : asLeft(s);
    const nd = f.find((x) => x.key === 'noDefects')!;
    assert.ok(nd, s);
    assert.equal(nd.required, false, s);
    const gate = nd.gate as { fieldKey: string; equalsAny: string[] };
    assert.deepEqual(gate.equalsAny, ['satisfactory_with_typical_wear_and_tear', 'new'], s);
    const damages = f.find((x) => x.key === 'damages')!;
    const req = (damages.repeat as { requireWhen?: { fieldKey: string; equals: string[] } }).requireWhen!;
    assert.equal(req.fieldKey, gate.fieldKey, s);
    assert.ok(!req.equals.includes('satisfactory_with_typical_wear_and_tear') && !req.equals.includes('new'), s);
  }
});

test('a template changed in the editor: missing fields and sections are skipped and listed, never guessed', () => {
  // Elevations without the cladding questions already, with the photos field renamed and the fields out of array order.
  const fields: Field[] = [
    { key: 'sides', type: 'repeating-group', label: 'Sides', order: 0, itemFields: [
      { key: 'notes', type: 'textarea', label: 'Notes', order: 9 },
      { key: 'condition', type: 'color-select', label: 'Condition', order: 2, options: [{ label: 'New', value: 'new' }] },
      { key: 'sidePhotos', type: 'photos', label: 'Photos', order: 5 },
      { key: 'eaves', type: 'chip-multiselect', label: 'Eaves', order: 7 },
      { key: 'damages', type: 'damage-list', label: 'Damages', order: 3, repeat: { requireWhen: { fieldKey: 'condition', equals: ['poor'] } } },
    ] },
  ];
  const r = alignSection('elevations', fields);
  assert.deepEqual(r.changes.filter((c) => c.startsWith('-')), []); // nothing is removed any more (Dec 13 2026)
  assert.ok(r.skipped.includes('elevations.sides: photos not found: photo move skipped'));
  assert.deepEqual(keys(fields[0]!.itemFields!), ['condition', 'noDefects', 'damages', 'sidePhotos', 'eaves', 'notes']);
  const gate = fields[0]!.itemFields!.find((f) => f.key === 'noDefects')!.gate as { equalsAny: string[] };
  assert.deepEqual(gate.equalsAny, ['new']); // only the choices the template actually has

  const noGroup = alignSection('fences', [{ key: 'fenceList', type: 'repeating-group', label: 'x', order: 0, itemFields: [] }]);
  assert.deepEqual(noGroup.changes, []);
  assert.ok(noGroup.skipped.some((s) => s.startsWith('fences.items.material not found')));
  assert.ok(noGroup.skipped.some((s) => s.startsWith('fences.items not found')));
});

test('refuses any template that is not Dilapidation / Residential House', () => {
  assert.throws(() => assertProfile({ inspectionType: 'pre_purchase', propertyType: 'residential_house' }), /refusing/);
  assert.throws(() => assertProfile({ inspectionType: 'dilapidation', propertyType: 'apartment' }), /refusing/);
  assert.doesNotThrow(() => assertProfile({ inspectionType: 'dilapidation', propertyType: 'residential_house' }));
});
