import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignCrackPhotos, assertProfile, PROFILES, PUBLIC_ASSET_LISTS, RULES } from './align-crack-photos-dec24-2026';
import { updateTemplateSchema } from '../modules/templates/templates.schemas';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; version: number; fields: Field[] };
type Repeat = { requireWhen?: { fieldKey: string; equals: string[] }; requiredInEach?: string[] };
const snapshot: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const latest = new Map<string, Row>();
for (const r of snapshot) {
  const k = `${r.inspectionType}|${r.propertyType}|${r.sectionKey}`;
  if (!latest.has(k) || latest.get(k)!.version < r.version) latest.set(k, r);
}
const ofType = (r: Row) => `${r.inspectionType}|${r.propertyType}`;
const ours = [...latest.values()].filter((r) => RULES[ofType(r)]);
const lists = (fields: Field[], out: Field[] = []): Field[] => {
  for (const f of fields) {
    if (f.type === 'damage-list') out.push(f);
    if (f.itemFields) lists(f.itemFields, out);
  }
  return out;
};
const all = (fields: Field[], out: { f: Field; level: Field[] }[] = []): { f: Field; level: Field[] }[] => {
  for (const f of fields) {
    out.push({ f, level: fields });
    if (f.itemFields) all(f.itemFields, out);
  }
  return out;
};
const get = (id: string) => latest.get(id)!;
const NEW_PHOTOS = new Set(['renderCrackingPhotos', 'crackingPhotos']);

/** The form as it was before this script: what each rule changed, put back. */
function before(row: Row): Field[] {
  const fields = copy(row.fields);
  for (const l of lists(fields)) {
    const repeat = l.repeat as Repeat;
    const rule = RULES[ofType(row)]!.everyDefectPhoto;
    const named = rule === true || (Array.isArray(rule) && rule.includes(l.key));
    if (named && repeat.requiredInEach) {
      repeat.requiredInEach = repeat.requiredInEach.filter((k) => k !== 'photos');
      if (!repeat.requiredInEach.length) delete repeat.requiredInEach;
    }
    if ((l.gate as { fieldKey?: string } | undefined)?.fieldKey === 'notableCracking') repeat.requireWhen = { equals: ['average', 'poor'], fieldKey: 'condition' };
  }
  for (const { f, level } of all(fields)) {
    if (NEW_PHOTOS.has(f.key)) {
      level.splice(level.indexOf(f), 1);
      for (const x of level) if (x.order > f.order) x.order -= 1;
    }
    if (f.key === 'roof_tiles_pics') delete f.required;
  }
  return fields;
}

test('the snapshot is already aligned: a run changes nothing and skips nothing', () => {
  assert.deepEqual([...new Set(ours.map(ofType))].sort(), PROFILES.map((p) => `${p.inspectionType}|${p.propertyType}`).sort());
  for (const row of ours) {
    const fields = copy(row.fields);
    const r = alignCrackPhotos(row, row.sectionKey, fields);
    assert.deepEqual(r.changes, [], `${ofType(row)} ${row.sectionKey}`);
    assert.deepEqual(r.skipped, [], `${ofType(row)} ${row.sectionKey}`);
    assert.deepEqual(fields, row.fields);
  }
});

test('from the form before it: each change is made once, and twice is the same as once', () => {
  let changed = 0;
  for (const row of ours) {
    const fields = before(row);
    const once = alignCrackPhotos(row, row.sectionKey, fields);
    assert.deepEqual(fields, row.fields, `${ofType(row)} ${row.sectionKey}`);
    if (once.changes.length) changed += 1;
    assert.deepEqual(alignCrackPhotos(row, row.sectionKey, fields).changes, []);
  }
  assert.equal(changed, 52, 'the sections the snapshot run changed (45, and 7 of PPI House)');
});

test('1. a photo in every defect: Investigations x3, PPI House, Apartment and Commercial, and the Public Assets street lists that had none', () => {
  const count: Record<string, number> = {};
  for (const row of ours) {
    for (const l of lists(row.fields)) {
      const each = (l.repeat as Repeat).requiredInEach ?? [];
      if (row.inspectionType === 'construction_stage') continue;
      if (row.inspectionType === 'dilapidation') {
        // The street lists: a photo only (their description stays optional); every other list has had both since Dec 22.
        assert.deepEqual(each, PUBLIC_ASSET_LISTS.includes(l.key) ? ['photos'] : ['notes', 'photos'], l.key);
        if (PUBLIC_ASSET_LISTS.includes(l.key)) count['dilapidation|public_assets'] = (count['dilapidation|public_assets'] ?? 0) + 1;
        continue;
      }
      assert.deepEqual(each, ['photos'], `${ofType(row)} ${row.sectionKey} ${l.key}`);
      count[ofType(row)] = (count[ofType(row)] ?? 0) + 1;
    }
  }
  assert.deepEqual(count, {
    'investigations|residential_house': 9,
    'investigations|apartment': 9,
    'investigations|commercial_properties': 9,
    'pre_purchase|apartment': 27,
    'pre_purchase|commercial_properties': 36,
    'pre_purchase|residential_house': 37,
    'dilapidation|public_assets': 3,
  });
});

test('2. "Notable Cracking?" = Yes needs at least one crack, each with a photo', () => {
  const found: string[] = [];
  for (const row of ours) {
    for (const l of lists(row.fields)) {
      if ((l.gate as { fieldKey?: string } | undefined)?.fieldKey !== 'notableCracking') continue;
      assert.deepEqual((l.repeat as Repeat).requireWhen, { fieldKey: 'notableCracking', equals: ['yes'] });
      assert.ok((l.repeat as Repeat).requiredInEach?.includes('photos'));
      found.push(`${ofType(row)} ${row.sectionKey}`);
    }
  }
  assert.equal(found.length, 12, found.join('\n'));
  for (const t of ['investigations|residential_house', 'investigations|apartment', 'investigations|commercial_properties', 'pre_purchase|apartment']) {
    for (const s of ['fences', 'paving_paths', 'retaining_walls']) assert.ok(found.includes(`${t} ${s}`), `${t} ${s}`);
  }
});

test('3. "Render cracking" opens a required photo question of its own, straight after it', () => {
  for (const t of ['investigations|residential_house', 'investigations|apartment', 'investigations|commercial_properties', 'pre_purchase|apartment', 'pre_purchase|commercial_properties']) {
    const sides = get(`${t}|elevations`).fields.find((f) => f.key === 'sides')!.itemFields!;
    const obs = sides.find((f) => f.key === 'claddingObs')!;
    const photos = sides.find((f) => f.key === 'renderCrackingPhotos')!;
    assert.deepEqual({ ...photos, order: 0 }, { key: 'renderCrackingPhotos', type: 'photos', label: 'Render cracking photos', order: 0, required: true, gate: { fieldKey: 'claddingObs', equalsAny: ['render_cracking'] } }, t);
    assert.equal(photos.order, obs.order + 1, t);
    assert.equal(sides[sides.indexOf(obs) + 1], photos, t);
    // The form's order is still one number for each question.
    assert.equal(new Set(sides.map((f) => f.order)).size, sides.length, t);
  }
});

test('3. Construction: "Roof tiles cracked / chipped" photos are required; the other typical defects\' photos are not', () => {
  const fields = get('construction_stage|residential_house|pci_typical_defects').fields;
  const pics = fields.filter((f) => f.type === 'photos' && f.gate);
  assert.deepEqual(pics.filter((f) => f.required).map((f) => f.key), ['roof_tiles_pics']);
  assert.ok(pics.length > 20);
});

test('3. PPI House: the driveway\'s, fences\' and paving\'s cracking answers open a required "Cracking photos" straight after them', () => {
  const want = {
    driveway: ['minor_cracking', 'major_cracking_or_subsidence_that_may_cause_a_tripping_hazar'],
    fences: ['brickwork_fences_cracking'],
    paving_paths: ['minor_cracking', 'significant_cracking_or_subsidence_that_may_cause_a_tripping'],
  };
  for (const [section, cracks] of Object.entries(want)) {
    const fields = get(`pre_purchase|residential_house|${section}`).fields;
    const checks = fields.find((f) => f.key === 'checks')!;
    const photos = fields.find((f) => f.key === 'crackingPhotos')!;
    assert.deepEqual({ ...photos, order: 0 }, { key: 'crackingPhotos', type: 'photos', label: 'Cracking photos', order: 0, required: true, gate: { fieldKey: 'checks', equalsAny: cracks } }, section);
    assert.equal(photos.order, checks.order + 1, section);
    assert.equal(new Set(fields.map((f) => f.order)).size, fields.length, section);
    // Every other question of the section is as it was.
    const old = before(get(`pre_purchase|residential_house|${section}`));
    assert.deepEqual(fields.filter((f) => f !== photos).map((f) => f.key), old.map((f) => f.key), section);
  }
  // Nothing else changes on PPI House but the photo in every defect.
  const house = ours.filter((r) => ofType(r) === 'pre_purchase|residential_house');
  assert.equal(house.length, 12);
  for (const r of house) {
    const strip = (fields: Field[]) => JSON.stringify(fields.filter((f) => f.key !== 'crackingPhotos').map((f) => ({ ...f, order: 0 })), (k, v) => (k === 'requiredInEach' ? undefined : v));
    assert.equal(strip(r.fields), strip(before(r)), r.sectionKey);
  }
});

test('every other report type is not touched', () => {
  const others = [...latest.values()].filter((r) => !RULES[ofType(r)]);
  for (const r of others) assert.deepEqual(alignCrackPhotos(r, r.sectionKey, copy(r.fields)), { changes: [], skipped: [] });
  assert.throws(() => assertProfile({ inspectionType: 'dilapidation', propertyType: 'residential_house' }));
  assert.doesNotThrow(() => assertProfile({ inspectionType: 'investigations', propertyType: 'apartment' }));
});

test('the template editor keeps the new settings', () => {
  // What this script sets, field by field (compared as values: the editor may give an object's keys back in another order).
  const settings = (fields: Field[]) =>
    all(fields).map(({ f }) => ({ key: f.key, required: f.required, gate: f.gate, requireWhen: (f.repeat as Repeat | undefined)?.requireWhen, requiredInEach: (f.repeat as Repeat | undefined)?.requiredInEach }));
  for (const row of ours) {
    assert.deepEqual(settings(updateTemplateSchema.parse({ fields: row.fields }).fields as Field[]), settings(row.fields), `${ofType(row)} ${row.sectionKey}`);
  }
});
