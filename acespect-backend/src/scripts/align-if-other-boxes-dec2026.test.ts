import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignIfOtherBoxes, assertProfile, boxKey, PROFILES, RULES } from './align-if-other-boxes-dec2026';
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
const ruleOf = (r: Row) => RULES[ofType(r)]?.[r.sectionKey];
const levelOf = (r: Row, fields: Field[]) => (ruleOf(r)?.inside ? fields.find((f) => f.key === ruleOf(r)!.inside)!.itemFields! : fields);

/** The form as it was before this script: the boxes taken out (the orders closed up again). */
function before(row: Row): Field[] {
  const fields = copy(row.fields);
  const rule = ruleOf(row);
  if (!rule) return fields;
  const level = levelOf(row, fields);
  for (const key of rule.questions) {
    const at = level.findIndex((f) => f.key === boxKey(key));
    const gone = level.splice(at, 1)[0]!;
    for (const f of level) if (f.order > gone.order) f.order -= 1;
  }
  return fields;
}

test('the snapshot is aligned: a run changes and skips nothing', () => {
  for (const row of latest.values()) assert.deepEqual(alignIfOtherBoxes(row, row.sectionKey, copy(row.fields)), { changes: [], skipped: [] }, `${ofType(row)} ${row.sectionKey}`);
});

test('from the forms as they were: each box is added once, and a second run changes nothing', () => {
  const changed: string[] = [];
  for (const row of latest.values()) {
    const fields = before(row);
    const r = alignIfOtherBoxes(row, row.sectionKey, fields);
    if (r.changes.length) changed.push(`${ofType(row)}|${row.sectionKey}: ${r.changes.length}`);
    assert.deepEqual(r.skipped, [], `${ofType(row)} ${row.sectionKey}`);
    assert.deepEqual(fields, row.fields, `${ofType(row)} ${row.sectionKey}`);
    assert.deepEqual(alignIfOtherBoxes(row, row.sectionKey, fields).changes, [], `${ofType(row)} ${row.sectionKey}: twice`);
  }
  assert.deepEqual(changed.sort(), [
    'construction_stage|apartment|job-info: 1',
    'construction_stage|residential_house|job-info: 1',
    'dilapidation|apartment|job-info: 1',
    'dilapidation|public_assets|elevations: 4',
  ]);
});

test('each box comes straight after its question, is required, and is asked only for "Other"', () => {
  for (const row of latest.values()) {
    const rule = ruleOf(row);
    if (!rule) continue;
    const level = levelOf(row, row.fields);
    const inOrder = [...level].sort((a, b) => a.order - b.order).map((f) => f.key);
    assert.equal(new Set(level.map((f) => f.order)).size, level.length, `${ofType(row)}: orders stay distinct`);
    for (const key of rule.questions) {
      const question = level.find((f) => f.key === key)!;
      const box = level.find((f) => f.key === boxKey(key))!;
      assert.equal(inOrder[inOrder.indexOf(key) + 1], box.key, `${ofType(row)} ${key}`);
      assert.equal(level[level.indexOf(question) + 1], box, `${ofType(row)} ${key}: in the list too`);
      assert.equal(box.type, 'textarea');
      assert.equal(box.required, true);
      const other = question.options!.find((o) => o.label === 'Other')!;
      assert.deepEqual(box.gate, { fieldKey: key, equalsAny: [other.value] });
    }
  }
});

test('no report type is left with an "Other" in Weather and no box to say what it was', () => {
  for (const row of latest.values()) {
    const weather = row.fields.find((f) => f.key === 'weather');
    if (row.sectionKey !== 'job-info' || !weather?.options?.some((o) => o.value === 'other')) continue;
    assert.ok(row.fields.some((f) => f.key === 'weatherOther'), ofType(row));
  }
});

test('the words of the boxes are those the forms already use', () => {
  const house = get('dilapidation|residential_house|job-info').fields.find((f) => f.key === 'weatherOther')!;
  assert.equal(RULES['dilapidation|apartment']!['job-info']!.label, house.label);
  const siteSide = get('dilapidation|public_assets|description').fields.find((f) => f.key === 'siteSideOther')!;
  assert.equal(RULES['dilapidation|public_assets']!.elevations!.label, siteSide.label);
});

test('a question it names but cannot find, or that has no "Other", is skipped, never guessed at', () => {
  const row = get('dilapidation|public_assets|elevations');
  const fields = before(row);
  const parts = fields.find((f) => f.key === 'parts')!;
  parts.itemFields = parts.itemFields!.filter((f) => f.key !== 'surveyStart');
  const end = parts.itemFields.find((f) => f.key === 'surveyEnd')!;
  end.options = end.options!.filter((o) => o.label !== 'Other');
  const r = alignIfOtherBoxes(row, 'elevations', fields);
  assert.deepEqual(r.skipped, ['parts.surveyStart: not on this form', 'parts.surveyEnd: has no "Other" answer']);
  assert.equal(r.changes.length, 2);
  const none = alignIfOtherBoxes(row, 'elevations', fields.filter((f) => f.key !== 'parts'));
  assert.deepEqual(none.changes, []);
  assert.equal(none.skipped.length, 4);
});

test('a question that already lets the inspector type its "Other" gets no second box', () => {
  const row = get('dilapidation|apartment|job-info');
  const fields = before(row);
  fields.find((f) => f.key === 'weather')!.allowOther = true;
  assert.deepEqual(alignIfOtherBoxes(row, 'job-info', fields), { changes: [], skipped: ['weather: has its own typed "Other"'] });
});

test('only its report types: every other form is not touched', () => {
  assert.deepEqual(Object.keys(RULES).sort(), PROFILES.map((p) => `${p.inspectionType}|${p.propertyType}`).sort());
  assert.throws(() => assertProfile({ inspectionType: 'pre_purchase', propertyType: 'residential_house' }), /refusing/);
  for (const row of latest.values()) {
    if (ruleOf(row)) continue;
    const fields = copy(row.fields);
    assert.deepEqual(alignIfOtherBoxes(row, row.sectionKey, fields).changes, []);
    assert.deepEqual(fields, row.fields);
  }
});

test('the template editor accepts the changed sections and keeps the new boxes', () => {
  for (const row of latest.values()) {
    if (!ruleOf(row)) continue;
    const parsed = updateTemplateSchema.parse({ fields: row.fields }) as { fields: Field[] };
    assert.deepEqual(parsed.fields, row.fields, `${ofType(row)} ${row.sectionKey}`);
  }
});
