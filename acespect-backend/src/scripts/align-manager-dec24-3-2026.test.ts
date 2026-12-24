import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignManagerDec24Part3, APPLIANCES, assertProfile, COMMENTS_BASED_ON, PROFILES, RULES } from './align-manager-dec24-3-2026';
import { alignCrackPhotos } from './align-crack-photos-dec24-2026';
import { updateTemplateSchema } from '../modules/templates/templates.schemas';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; version: number; fields: Field[] };
const snapshot: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const latest = new Map<string, Row>();
for (const r of snapshot) {
  const k = `${r.inspectionType}|${r.propertyType}|${r.sectionKey}`;
  if (!latest.has(k) || latest.get(k)!.version < r.version) latest.set(k, r);
}
const ofType = (r: Row) => `${r.inspectionType}|${r.propertyType}`;
const get = (id: string) => latest.get(id)!;
const ROOF = 'dilapidation|residential_house|roof_chimneys';
const everyField = (fields: Field[], out: Field[] = []): Field[] => {
  for (const f of fields) {
    out.push(f);
    if (f.itemFields) everyField(f.itemFields, out);
  }
  return out;
};
const roofLevel = (fields: Field[]) => fields.find((f) => f.key === 'sections')!.itemFields!;

/** The form as it was before this script: what each rule added, taken out (the orders closed up again). */
function before(row: Row): Field[] {
  const fields = copy(row.fields);
  if (`${ofType(row)}|${row.sectionKey}` === ROOF) {
    const level = roofLevel(fields);
    const at = level.findIndex((f) => f.key === COMMENTS_BASED_ON.key);
    const gone = level.splice(at, 1)[0]!;
    for (const f of level) if (f.order > gone.order) f.order -= 1;
  }
  for (const key of RULES[ofType(row)]?.[row.sectionKey]?.obscuredAppliances ?? []) {
    for (const f of everyField(fields)) if (f.key === key) f.options = f.options!.filter((o) => o.value !== APPLIANCES.value);
  }
  return fields;
}

test('the snapshot is aligned: a run changes and skips nothing', () => {
  for (const row of latest.values()) {
    const r = alignManagerDec24Part3(row, row.sectionKey, copy(row.fields));
    assert.deepEqual(r, { changes: [], skipped: [] }, `${ofType(row)} ${row.sectionKey}`);
  }
});

test('from the forms as they were: each change is made once, and a second run changes nothing', () => {
  let changed = 0;
  for (const row of latest.values()) {
    const fields = before(row);
    const r = alignManagerDec24Part3(row, row.sectionKey, fields);
    if (r.changes.length) changed += 1;
    assert.deepEqual(r.skipped, [], `${ofType(row)} ${row.sectionKey}`);
    assert.deepEqual(fields, row.fields, `${ofType(row)} ${row.sectionKey}`);
    assert.deepEqual(alignManagerDec24Part3(row, row.sectionKey, fields).changes, [], `${ofType(row)} ${row.sectionKey}: twice`);
  }
  assert.equal(changed, 4);
});

test('9: the roof gets "Comments are based on" after the inspection status, with exactly three choices', () => {
  const fields = before(get(ROOF));
  assert.deepEqual(alignManagerDec24Part3(get(ROOF), 'roof_chimneys', fields).changes, ['sections.commentsBasedOn: new "Comments are based on" (3 choices), after inspectionStatus']);
  const level = roofLevel(fields);
  const order = [...level].sort((a, b) => a.order - b.order).map((f) => f.key);
  assert.equal(order[order.indexOf('inspectionStatus') + 1], 'commentsBasedOn');
  assert.deepEqual(new Set(level.map((f) => f.order)).size, level.length, 'orders stay distinct');
  const f = level.find((x) => x.key === 'commentsBasedOn')!;
  assert.deepEqual(f.options!.map((o) => o.label), [
    'limited observations from ground level using camera zoom and monopod',
    'observations to sections that are visible through safe access via a ladder',
    'aerial photographs captured using a drone',
  ]);
  assert.equal(f.required, false);
  assert.equal(f.allowOther, undefined);
});

test('16: "Appliances" in the internal areas\' obscured lists of Dilapidation House, Apartment and Commercial, before "Other"', () => {
  const lists = (id: string, keys: string[]) => everyField(get(id).fields).filter((f) => keys.includes(f.key)).map((f) => f.options!.map((o) => o.label));
  assert.deepEqual(lists('dilapidation|residential_house|internal_areas', ['obscuredBy']), [['Not obscured', 'Furniture', 'Stored goods', 'Appliances', 'Other']]);
  assert.deepEqual(lists('dilapidation|apartment|internal_areas', ['obscuredBy']), [['Not obscured', 'Furniture', 'Shelving', 'Work benches', 'Equipment', 'Machinery', 'Stored goods', 'Pallets', 'Appliances']]);
  const commercial = lists('dilapidation|commercial_properties|internal_areas', ['wh_obscuredBy', 'prod_obscuredBy', 'hard_obscuredBy', 'pfl_obscuredBy']);
  assert.equal(commercial.length, 4);
  for (const l of commercial) assert.deepEqual(l, ['Not obscured', 'Shelving', 'Bench', 'Equipment / machinery', 'Pallets', 'Stored goods', 'Appliances', 'Other']);
  // Elevations already had it: nothing added twice, and no other obscured list changes.
  const house = get('dilapidation|residential_house|elevations');
  assert.equal(JSON.stringify(house.fields).match(/"Appliances"/g)?.length, 1);
  const changes = alignManagerDec24Part3(get('dilapidation|residential_house|internal_areas'), 'internal_areas', before(get('dilapidation|residential_house|internal_areas'))).changes;
  assert.deepEqual(changes, ['rooms.obscuredBy: "Appliances" added before "Other"']);
});

test('a list it names but cannot find is skipped, never guessed at', () => {
  const row = get('dilapidation|apartment|internal_areas');
  const fields = copy(row.fields).map((f) => ({ ...f, itemFields: f.itemFields?.filter((x) => x.key !== 'obscuredBy') }));
  assert.deepEqual(alignManagerDec24Part3(row, 'internal_areas', fields as Field[]).skipped, ['obscuredBy: not on this form']);
});

test('a form without the roof\'s inspection status is skipped, never guessed at', () => {
  const fields = copy(get(ROOF).fields);
  const level = roofLevel(fields);
  level.splice(level.findIndex((f) => f.key === 'inspectionStatus'), 1);
  level.splice(level.findIndex((f) => f.key === 'commentsBasedOn'), 1);
  assert.deepEqual(alignManagerDec24Part3(get(ROOF), 'roof_chimneys', fields), { changes: [], skipped: ['sections.inspectionStatus: not on this form'] });
});

test('only its report types: PPI House and every other type are not touched', () => {
  assert.deepEqual(Object.keys(RULES).sort(), PROFILES.map((p) => `${p.inspectionType}|${p.propertyType}`).sort());
  assert.ok(!RULES['pre_purchase|residential_house']);
  assert.throws(() => assertProfile({ inspectionType: 'pre_purchase', propertyType: 'residential_house' }), /refusing/);
  for (const row of latest.values()) {
    if (RULES[ofType(row)]?.[row.sectionKey]) continue;
    const fields = copy(row.fields);
    assert.deepEqual(alignManagerDec24Part3(row, row.sectionKey, fields).changes, []);
    assert.deepEqual(fields, row.fields);
  }
});

test('runs after align-crack-photos-dec24-2026: the snapshot has that one done', () => {
  for (const row of latest.values()) assert.deepEqual(alignCrackPhotos(row, row.sectionKey, copy(row.fields)).changes, [], `${ofType(row)} ${row.sectionKey}`);
});

test('the template editor accepts the changed sections and keeps the new settings', () => {
  for (const row of latest.values()) {
    if (!RULES[ofType(row)]?.[row.sectionKey]) continue;
    const parsed = updateTemplateSchema.parse({ fields: row.fields }) as { fields: Field[] };
    assert.deepEqual(parsed.fields, row.fields, `${ofType(row)} ${row.sectionKey}`);
  }
});
