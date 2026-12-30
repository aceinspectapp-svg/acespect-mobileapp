import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignSection, assertLocalDatabase, assertProfile, DATA, PROFILES, putInOrder, sectionsOf } from './align-dilap-form-dec2026-2';
import type { Field } from './lib/align-helpers';
import { alignSection as alignInspectorRequests } from './align-dilap-inspector-requests-dec2026';
import { alignSection as alignFloorOther, PROFILES as FLOOR_PROFILES, SECTIONS as FLOOR_SECTIONS } from './align-dilap-floor-other-dec2026';
import { alignDefects, PROPERTY_TYPES as DEFECT_TYPES } from './align-dilap-defects-dec2026';
import { alignSection as alignElevationItems } from './align-dilap-elevation-items-dec2026';
import { alignSection as alignDec16 } from './align-dilap-requests-dec16-2026';
import { alignFeedback } from './align-dilap-feedback-dec22-2026';
import { alignSection as alignPartlyNa } from './align-partial-inspection-na-dec2026';
import { alignCrackPhotos } from './align-crack-photos-dec24-2026';
import { alignManagerDec24Part3 } from './align-manager-dec24-3-2026';
import { alignIfOtherBoxes } from './align-if-other-boxes-dec2026';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; fields: Field[] };
const snapshot: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
/** Every changed section as it was on main before this change (kept for the website's report tests). */
const pre: Record<string, { fields: Field[] }> = JSON.parse(
  readFileSync(join(__dirname, '..', '..', '..', 'acespect-web', 'tests', 'fixtures', 'templates-pre-dec2026-2.json'), 'utf-8'),
).sections;
const row = (profile: string, key: string): Row => snapshot.find((r) => `${r.inspectionType}/${r.propertyType}` === profile && r.sectionKey === key)!;
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const ordered = (fields: Field[]): string[] => [...fields].sort((a, b) => a.order - b.order).map((f) => f.key);
const group = (fields: Field[], key: string): Field[] => fields.find((f) => f.key === key)!.itemFields!;

test('run on the forms as they were, it makes exactly the snapshot', () => {
  const floorChanged: string[] = [];
  for (const [k, { fields }] of Object.entries(pre)) {
    const [it, pt, section] = k.split('|') as [string, string, string];
    const f = copy(fields);
    const r = alignSection(`${it}/${pt}`, section, f);
    assert.ok(r.changes.length > 0, k);
    assert.deepEqual(r.skipped, [], k);
    // The snapshot also has the later Dec 2026 inspector requests (Not obscured, Not applicable, House elevations put back).
    if (it === 'dilapidation') alignInspectorRequests(section, f, pt);
    // ... and then the "Other" button on the floor level questions, on the sections that script is run for.
    const floorRun = FLOOR_PROFILES.some((p) => p.inspectionType === it && p.propertyType === pt) && (FLOOR_SECTIONS as readonly string[]).includes(section);
    if (floorRun && alignFloorOther(section, f)) floorChanged.push(`${pt} ${section}`);
    // ... then "Any damage / defects?" above every defect list.
    if (it === 'dilapidation' && (DEFECT_TYPES as readonly string[]).includes(pt)) alignDefects(f);
    // ... then, on House and Commercial, their elevation / garage items asked on "Any damage / defects? Yes" only (Dec 15).
    if (it === 'dilapidation' && ['residential_house', 'commercial_properties'].includes(pt)) alignElevationItems(section, f);
    // ... and, on every Dilapidation form, the Dec 16 inspector requests.
    if (it === 'dilapidation') alignDec16(pt, section, f);
    // ... and, on House and Commercial, N/A on the elevations' "Could only be partly inspected to the" (Dec 18).
    if (it === 'dilapidation' && ['residential_house', 'commercial_properties'].includes(pt)) alignPartlyNa(section, f);
    // ... and the Dec 22 client feedback: more answers set "Any damage / defects?" to Yes, and each defect needs a photo.
    if (it === 'dilapidation' && (DEFECT_TYPES as readonly string[]).includes(pt)) alignFeedback(pt, section, f);
    // ... and Dec 24: a crack needs a photo (Investigations, PPI Apartment / Commercial, the Public Assets street lists, Construction).
    alignCrackPhotos({ inspectionType: it, propertyType: pt }, section, f);
    // ... and Dec 24 part 3: the roof's "Comments are based on" (House), "Appliances" in the rooms' obscured lists.
    alignManagerDec24Part3({ inspectionType: it, propertyType: pt }, section, f);
    // ... and Dec 29: an "If Other" box for the weather and the Public Assets survey questions that had none.
    alignIfOtherBoxes({ inspectionType: it, propertyType: pt }, section, f);
    assert.equal(JSON.stringify(f), JSON.stringify(row(`${it}/${pt}`, section).fields), k);
  }
  assert.deepEqual(floorChanged.sort(), ['commercial_properties internal_areas', 'commercial_properties pool_spa', 'public_assets internal_areas', 'residential_house internal_areas']);
});

test('the snapshot is already aligned: a second run changes nothing (idempotent)', () => {
  for (const p of PROFILES) {
    for (const s of sectionsOf(p)) {
      const f = copy(row(p, s).fields);
      const r = alignSection(p, s, f);
      assert.deepEqual(r.changes, [], `${p} ${s}`);
      assert.equal(JSON.stringify(f), JSON.stringify(row(p, s).fields), `${p} ${s}`);
    }
  }
});

test('only the listed report types are touched -- never Pre-Purchase / House, Apartment or Commercial, or Construction', () => {
  for (const [it, pt] of [['pre_purchase', 'residential_house'], ['pre_purchase', 'apartment'], ['pre_purchase', 'commercial_properties'], ['construction_stage', 'apartment']] as const) {
    if (PROFILES.includes(`${it}/${pt}`)) continue; // a later change may add one on purpose
    assert.throws(() => assertProfile({ inspectionType: it, propertyType: pt }), /refusing/);
    assert.throws(() => alignSection(`${it}/${pt}`, 'elevations', []), /refusing/);
  }
});

test('--apply writes to a localhost database only', () => {
  assert.doesNotThrow(() => assertLocalDatabase('postgresql://me@localhost:5432/x?schema=public'));
  assert.doesNotThrow(() => assertLocalDatabase('postgresql://me@127.0.0.1:5432/x'));
  assert.throws(() => assertLocalDatabase('postgresql://u:p@acespect.postgres.database.azure.com:5432/prod'), /localhost only/);
  assert.throws(() => assertLocalDatabase(undefined), /localhost only/);
  // --production: the deliberate run on the live server.
  assert.doesNotThrow(() => assertLocalDatabase('postgresql://u:p@acespect.postgres.database.azure.com:5432/prod', true));
});

test('the movement question is four questions, each Yes / No / No access / Not in scope / Other, with "Where?" on Yes', () => {
  for (const [p, prefix] of [['dilapidation/residential_house', ''], ['dilapidation/commercial_properties', 'gen_']] as const) {
    const f = row(p, 'internal_areas').fields;
    assert.ok(!f.some((x) => x.key === `${prefix}movementObserved` || x.key === `${prefix}movementWhere`), p);
    for (const q of ['bouncyFloors', 'slopingFloors', 'bindingDoors', 'bindingWindows']) {
      const ask = f.find((x) => x.key === `${prefix}${q}`)!;
      assert.equal(ask.type, 'pill-select');
      assert.equal(ask.allowOther, true);
      assert.deepEqual(ask.options!.map((o) => o.label), ['Yes', 'No', 'No access', 'Not in scope']);
      const where = f.find((x) => x.key === `${prefix}${q}Where`)!;
      assert.deepEqual(where.gate, { fieldKey: `${prefix}${q}`, equals: 'yes' });
      assert.equal(ordered(f).indexOf(where.key), ordered(f).indexOf(ask.key) + 1);
    }
  }
});

test('Dilapidation House: rooms first in Internal Areas, then the general questions; the standard order inside items', () => {
  const ia = ordered(row('dilapidation/residential_house', 'internal_areas').fields);
  assert.deepEqual(ia.slice(0, 2), ['rooms', 'renovationsInProgress']);
  const rooms = ordered(group(row('dilapidation/residential_house', 'internal_areas').fields, 'rooms'));
  assert.ok(rooms.indexOf('photos') < rooms.indexOf('generalCondition') && rooms.indexOf('damageSummary') < rooms.indexOf('obscuredBy') && rooms.indexOf('obscuredByOther') < rooms.indexOf('notes'));
  const garage = ordered(group(row('dilapidation/residential_house', 'garage_carport_sheds').fields, 'structures'));
  assert.ok(garage.indexOf('roof') < garage.indexOf('photos') && garage.indexOf('floor') < garage.indexOf('photos'));
  assert.equal(garage[garage.indexOf('damages') + 1], 'obscuredBy');
  const sides = ordered(group(row('dilapidation/residential_house', 'elevations').fields, 'sides'));
  assert.equal(sides[sides.indexOf('damages') + 1], 'damageSummary');
});

test('a question the target order does not name (added later in the template editor) stays after the one it follows', () => {
  const f = (key: string, order: number): Field => ({ key, type: 'text', label: key, order });
  const list = [f('a', 0), f('b', 1), f('extra', 2), f('c', 3)];
  const out = { changes: [] as string[], skipped: [] as string[] };
  putInOrder(list, ['c', 'b', 'a', 'gone'], 'x', out);
  assert.deepEqual(ordered(list), ['c', 'b', 'extra', 'a']);
  assert.deepEqual(out.skipped, ['x: not found, left out of the order: gone']);
});

test('the data names every report type it changes, and no other', () => {
  assert.deepEqual(Object.keys(DATA.profiles).sort(), PROFILES.slice().sort());
});

test('PPI House: the two yes/no checks keep their key and yes / no, and gain No access / Not in scope / Other', () => {
  for (const [s, k] of [['elevations', 'alfresco_saggingMovement'], ['pool_spa', 'subsidence']] as const) {
    const f = row('pre_purchase/residential_house', s).fields.find((x) => x.key === k)!;
    assert.equal(f.type, 'pill-select', k);
    assert.equal(f.allowOther, true, k);
    assert.deepEqual(f.options!.map((o) => o.value), ['yes', 'no', 'no_access', 'not_in_scope'], k);
  }
});

test('PPI House: each group\'s photos come before its condition (or before its comments), comments last; "No visible significant damage" first and exclusive', () => {
  for (const s of ['elevations', 'garage_carport_sheds', 'internal_areas', 'roof_chimneys']) {
    const fields = row('pre_purchase/residential_house', s).fields;
    const keys = ordered(fields);
    for (const photos of keys.filter((k) => k.endsWith('_photos'))) {
      const pre = photos.slice(0, -'photos'.length);
      const cond = [...fields].sort((a, b) => a.order - b.order).find((x) => x.key.startsWith(pre) && x.type === 'color-select');
      const anchor = cond?.key ?? (keys.includes(`${pre}comments`) ? `${pre}comments` : undefined);
      if (anchor) assert.equal(keys.indexOf(photos) + 1, keys.indexOf(anchor), `${s} ${photos}`);
      if (keys.includes(`${pre}comments`)) assert.ok(keys.indexOf(`${pre}comments`) > keys.indexOf(photos), `${s} ${pre}comments`);
    }
  }
  for (const [s, ks] of Object.entries(DATA.profiles['pre_purchase/residential_house']!.noVisibleDamage!)) {
    for (const k of ks['']!) {
      const o = row('pre_purchase/residential_house', s).fields.find((x) => x.key === k)!.options![0]!;
      assert.deepEqual(o, { label: 'No visible significant damage', value: 'no_visible_significant_damage', exclusive: true }, `${s} ${k}`);
    }
  }
});
