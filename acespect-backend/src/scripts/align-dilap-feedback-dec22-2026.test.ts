import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignFeedback, assertProfile, DEFECT_ANSWERS, PROPERTY_TYPES, TYPICAL_WEATHERING_AND_SOME_GAPS_IS_A_DEFECT } from './align-dilap-feedback-dec22-2026';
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
const ours = [...latest.values()].filter((r) => r.inspectionType === 'dilapidation' && (PROPERTY_TYPES as readonly string[]).includes(r.propertyType));
type Q = Field & { autoYesWhen?: { fieldKey: string; equals: string[] }; autoYesWhenAny?: { fieldKey: string; equals?: string[]; rows?: unknown; reason?: string }[] };
const questions = (fields: Field[], out: { q: Q; level: Field[] }[] = []): { q: Q; level: Field[] }[] => {
  for (const f of fields) {
    if (f.type === 'yesno' && /(^|_)hasDefects$/.test(f.key)) out.push({ q: f as Q, level: fields });
    if (f.itemFields) questions(f.itemFields, out);
  }
  return out;
};
const lists = (fields: Field[], out: Field[] = []): Field[] => {
  for (const f of fields) {
    if (f.type === 'damage-list') out.push(f);
    if (f.itemFields) lists(f.itemFields, out);
  }
  return out;
};
const get = (id: string) => latest.get(id)!;

test('the snapshot is already aligned: a run changes nothing and skips nothing (every approved answer is on its form)', () => {
  assert.equal(ours.length, 52);
  for (const row of ours) {
    const fields = copy(row.fields);
    const r = alignFeedback(row.propertyType, row.sectionKey, fields);
    assert.deepEqual(r.changes, [], `${row.propertyType} ${row.sectionKey}`);
    assert.deepEqual(r.skipped, [], `${row.propertyType} ${row.sectionKey}`);
    assert.deepEqual(fields, row.fields);
  }
});

test('from the form before it: each change is made once, and twice is the same as once', () => {
  let changed = 0;
  for (const row of ours) {
    const before = copy(row.fields);
    // Undo it: no extra answers, no photo needed in each defect, and the Location a text box.
    for (const { q } of questions(before)) delete q.autoYesWhenAny;
    for (const l of lists(before)) {
      const repeat = l.repeat as { requiredInEach?: string[] } | undefined;
      // (The Public Assets street lists' photo is Dec 24's, align-crack-photos-dec24-2026.ts: kept.)
      if (repeat?.requiredInEach && (l.repeat as { requireWhen?: unknown }).requireWhen) repeat.requiredInEach = repeat.requiredInEach.filter((k) => k !== 'photos');
      const location = l.itemFields?.find((f) => f.key === 'location');
      if (location) delete location.areaPicker;
    }
    const once = alignFeedback(row.propertyType, row.sectionKey, before);
    assert.deepEqual(before, row.fields, `${row.propertyType} ${row.sectionKey}`);
    if (once.changes.length) changed += 1;
    assert.deepEqual(alignFeedback(row.propertyType, row.sectionKey, before).changes, []);
  }
  assert.equal(changed, 41, 'the sections the snapshot run changed (the rest have no defect list)');
});

test('the condition rule is kept as it was for older phone builds; the extra answers are added beside it', () => {
  let withExtra = 0;
  for (const row of ours) {
    for (const { q } of questions(row.fields)) {
      if (row.sectionKey === 'notes') {
        assert.equal(q.autoYesWhen, undefined);
        assert.equal(q.autoYesWhenAny, undefined, 'the Notes have no condition');
        continue;
      }
      assert.deepEqual(q.autoYesWhen?.equals, ['average', 'poor'], `${row.propertyType} ${row.sectionKey} ${q.key}`);
      if (q.autoYesWhenAny) withExtra += 1;
    }
  }
  assert.equal(withExtra, 30);
});

test('never a defect: the ordinary answers, and for now "paint is weathered", "surface wear" and "typical weathering and some gaps"', () => {
  assert.equal(TYPICAL_WEATHERING_AND_SOME_GAPS_IS_A_DEFECT, false, 'the manager has not decided yet');
  const NEVER = ['satisfactory_with_typical_wear_and_tear', 'fair', 'new', 'no_visible_significant_damage', 'not_applicable_item', 'typical_weathering', 'satisfactory_to_fair_with_typical_weathering', 'paint_is_weathered', 'surface_wear', 'typical_weathering_and_some_gaps', 'ok'];
  const said = JSON.stringify(ours.map((r) => questions(r.fields).map(({ q }) => q.autoYesWhenAny ?? [])));
  for (const v of NEVER) assert.ok(!said.includes(`"${v}"`), v);
});

test('the approved answers, as the form now has them', () => {
  const any = (id: string, at = 0) => questions(get(id).fields)[at]!.q.autoYesWhenAny;
  assert.deepEqual(any('dilapidation|residential_house|fences'), [{ fieldKey: 'conditionDetails', equals: ['decayed', 'loose_or_missing_palings', 'leaning'] }]);
  assert.deepEqual(any('dilapidation|residential_house|pool_spa'), [{ fieldKey: 'pavingCondition', equals: ['average', 'poor'] }, { fieldKey: 'fenceCondition', equals: ['average', 'poor'] }]);
  assert.deepEqual(any('dilapidation|commercial_properties|retaining_walls'), [{ fieldKey: 'conditionDetails', equals: ['decayed', 'leaning'] }]);
  assert.deepEqual(any('dilapidation|commercial_properties|internal_areas', 4), [{ fieldKey: 'roofin_damageSummary', equals: ['water_stains', 'cracks_and_gaps', 'items_of_damage_throughout'] }]);
  assert.deepEqual(any('dilapidation|public_assets|paving_paths'), [{ fieldKey: 'defects', equals: ['trip_hazard', 'settlement'] }]);
  assert.deepEqual(any('dilapidation|public_assets|elevations'), [{
    fieldKey: 'footpaths_assets',
    rows: { when: { fieldKey: 'count', equals: ['item1', 'item2', 'item3'] }, anyOf: [{ fieldKey: 'defectKind', equals: ['crack', 'subsidence', 'gap', 'chipping', 'leaning', 'damage', 'rust', 'graffiti'] }, { fieldKey: 'condition', equals: ['average', 'poor'] }] },
    reason: 'a street asset is damaged or in Average or Poor condition',
  }]);
  assert.deepEqual(Object.keys(DEFECT_ANSWERS).sort(), [...PROPERTY_TYPES].sort());
});

test('every defect of the four report types needs a description and a photo while "Any damage / defects?" is Yes', () => {
  let n = 0;
  for (const row of ours) {
    for (const l of lists(row.fields)) {
      const repeat = l.repeat as { requireWhen?: { fieldKey: string }; requiredInEach?: string[] };
      if (!repeat?.requireWhen) continue; // Public Assets guard rails, retaining walls and bridges: their own yes / no
      assert.deepEqual(repeat.requiredInEach, ['notes', 'photos'], `${row.propertyType} ${row.sectionKey} ${l.key}`);
      assert.match(repeat.requireWhen.fieldKey, /(^|_)hasDefects$/);
      n += 1;
    }
  }
  assert.equal(n, 51);
});

test('every defect\'s Location (54 lists, the guard rails\', retaining walls\' and bridges\' too) is chosen from the sections and areas; it is still text', () => {
  let n = 0;
  for (const row of ours) {
    for (const l of lists(row.fields)) {
      const location = l.itemFields?.find((f) => f.key === 'location');
      assert.equal(location?.type, 'text', `${row.propertyType} ${row.sectionKey} ${l.key}`);
      assert.equal(location?.areaPicker, true, `${row.propertyType} ${row.sectionKey} ${l.key}`);
      n += 1;
    }
  }
  assert.equal(n, 54);
  // Nothing else on the forms is a picker.
  assert.equal((JSON.stringify(ours.map((r) => r.fields)).match(/"areaPicker":true/g) ?? []).length, 54);
  const others = [...latest.values()].filter((r) => !ours.includes(r));
  assert.ok(!JSON.stringify(others.map((r) => r.fields)).includes('areaPicker'), 'Construction, Investigations and Pre-Purchase (PPI House among them) keep free text');
});

test('the template editor keeps the new settings', () => {
  for (const row of ours) {
    const settings = (v: unknown) => JSON.stringify(v).match(/"(autoYesWhenAny|requiredInEach)":\[[^\]]*\]?|"areaPicker":true/g);
    assert.deepEqual(settings(updateTemplateSchema.parse({ fields: row.fields }).fields), settings(row.fields), `${row.propertyType} ${row.sectionKey}`);
  }
  assert.throws(() => updateTemplateSchema.parse({ fields: [{ key: 'q', label: 'Q', type: 'yesno', order: 0, autoYesWhenAny: [{ fieldKey: 'x' }] }] }), 'a rule says what it matches');
});

test('touches only Dilapidation House, Commercial, Apartment and Public Assets', () => {
  assert.throws(() => assertProfile({ inspectionType: 'pre_purchase', propertyType: 'residential_house' }));
  assert.throws(() => assertProfile({ inspectionType: 'dilapidation', propertyType: 'industrial' }));
  assert.doesNotThrow(() => assertProfile({ inspectionType: 'dilapidation', propertyType: 'public_assets' }));
  const other = [...latest.values()].find((r) => r.inspectionType === 'pre_purchase')!;
  const fields = copy(other.fields);
  assert.deepEqual(alignFeedback(other.propertyType, other.sectionKey, fields).changes.filter((c) => /also Yes/.test(c)), []);
});
