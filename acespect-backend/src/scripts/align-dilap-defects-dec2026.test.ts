import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignDefects, assertProfile, LEFT_ALONE, PROPERTY_TYPES, REPLACED } from './align-dilap-defects-dec2026';
import { updateTemplateSchema } from '../modules/templates/templates.schemas';
import type { Field } from './lib/align-helpers';
import { alignSection as alignElevationItems } from './align-dilap-elevation-items-dec2026';
import { alignSection as alignDec16 } from './align-dilap-requests-dec16-2026';
import { alignSection as alignPartlyNa } from './align-partial-inspection-na-dec2026';
import { alignFeedback } from './align-dilap-feedback-dec22-2026';
import { alignCrackPhotos } from './align-crack-photos-dec24-2026';
import { alignManagerDec24Part3 } from './align-manager-dec24-3-2026';
import { alignIfOtherBoxes } from './align-if-other-boxes-dec2026';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; version: number; fields: Field[] };
const root = join(__dirname, '..', '..', '..');
const read = (p: string) => JSON.parse(readFileSync(join(root, p), 'utf-8'));
const snapshot: Row[] = read('acespect-backend/prisma/templates-snapshot.json');
/** The sections as they were before the question. */
const before: [string, { version: number; fields: Field[] }][] = Object.entries(read('acespect-web/tests/fixtures/dilap-forms-pre-defect-question.json').sections);
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const now = (id: string): Row => snapshot.find((r) => `${r.inspectionType}|${r.propertyType}|${r.sectionKey}` === id)!;
/** The later steps on the snapshot: Dec 15 2026 (items on "Any damage? Yes" only), Dec 16 2026 (inspector requests). True when they changed the section. */
const later = (id: string, fields: Field[]): boolean => {
  const [it, pt, section] = id.split('|') as [string, string, string];
  const items = ['residential_house', 'commercial_properties'].includes(pt) && alignElevationItems(section, fields);
  const photos = it === 'dilapidation' && alignDec16(pt, section, fields);
  return items || photos;
};
/** Then Dec 18 2026: N/A on the elevations' "Could only be partly inspected to the" (House and Commercial). True when it changed the section. */
const partlyNa = (id: string, fields: Field[]): boolean => {
  const [, pt, section] = id.split('|') as [string, string, string];
  return ['residential_house', 'commercial_properties'].includes(pt) && alignPartlyNa(section, fields);
};

/** Then Dec 22 2026: the client feedback (more answers set the question to Yes; a photo in each defect). True when it changed the section. */
const feedback = (id: string, fields: Field[]): boolean => {
  const [, pt, section] = id.split('|') as [string, string, string];
  return alignFeedback(pt, section, fields).changes.length > 0;
};

/** Then Dec 24 2026: a photo in each defect of the Public Assets street lists. True when it changed the section. */
const crackPhotos = (id: string, fields: Field[]): boolean => {
  const [it, pt, section] = id.split('|') as [string, string, string];
  return alignCrackPhotos({ inspectionType: it, propertyType: pt }, section, fields).changes.length > 0;
};

/** Then Dec 24 2026 part 3: the roof's "Comments are based on", and "Appliances" in the rooms' obscured lists. True when it changed the section. */
const managerPart3 = (id: string, fields: Field[]): boolean => {
  const [it, pt, section] = id.split('|') as [string, string, string];
  return alignManagerDec24Part3({ inspectionType: it, propertyType: pt }, section, fields).changes.length > 0;
};

/** Then Dec 29 2026: an "If Other" box for the Public Assets survey questions. True when it changed the section. */
const otherBoxes = (id: string, fields: Field[]): boolean => {
  const [it, pt, section] = id.split('|') as [string, string, string];
  return alignIfOtherBoxes({ inspectionType: it, propertyType: pt }, section, fields).changes.length > 0;
};

test('each section: the old form becomes the snapshot\'s, twice is the same as once, and the template editor keeps the new settings', () => {
  assert.equal(before.length, 41);
  for (const [id, old] of before) {
    const fields = copy(old.fields);
    assert.ok(alignDefects(fields).changes.length, id);
    const steps = (later(id, fields) ? 2 : 1) + (partlyNa(id, fields) ? 1 : 0) + (feedback(id, fields) ? 1 : 0) + (crackPhotos(id, fields) ? 1 : 0) + (managerPart3(id, fields) ? 1 : 0) + (otherBoxes(id, fields) ? 1 : 0);
    assert.deepEqual(fields, now(id).fields, id);
    // At least one version per step; later steps (Dec 16: no photo required) may have published one more.
    assert.ok(now(id).version >= old.version + steps && now(id).version <= old.version + steps + 1, `${id}: v${now(id).version}`);
    assert.deepEqual(alignDefects(fields).changes, [], id);
    assert.deepEqual(fields, now(id).fields, id);
    const settings = (list: unknown) => JSON.stringify(list).match(/"(autoYesWhen|requiredInEach)":[[{][^\]}]*/g);
    assert.ok(settings(fields), id);
    assert.deepEqual(settings(updateTemplateSchema.parse({ fields }).fields), settings(fields), id);
  }
});

test('every other section of the four report types has nothing to change', () => {
  for (const r of snapshot.filter((x) => x.inspectionType === 'dilapidation' && (PROPERTY_TYPES as readonly string[]).includes(x.propertyType))) {
    assert.deepEqual(alignDefects(copy(r.fields)).changes, [], `${r.propertyType} ${r.sectionKey}`);
  }
});

test('no question is lost but the four it replaces, and the three Public Assets "details" lists are as they were', () => {
  const keys = (fields: Field[]): string[] => fields.flatMap((f) => [f.key, ...(f.itemFields ? keys(f.itemFields).map((k) => `${f.key}.${k}`) : [])]);
  let kept = 0;
  for (const [id, old] of before) {
    const after = new Set(keys(now(id).fields));
    for (const k of keys(old.fields)) if (!after.has(k)) assert.ok(REPLACED.includes(k.split('.').pop()!), `${id} ${k}`);
    // (Their Location is chosen from the sections and areas since Dec 22 2026, align-dilap-feedback-dec22-2026.ts: left out here.)
    // (... and they need a photo in each defect since Dec 24 2026, align-crack-photos-dec24-2026.ts: left out here too.)
    const unpicked = (f: Field): Field => {
      const { requiredInEach, ...repeat } = (f.repeat ?? {}) as { requiredInEach?: string[] };
      const each = requiredInEach?.filter((k) => k !== 'photos');
      return { ...f, ...(f.repeat ? { repeat: { ...repeat, ...(each?.length ? { requiredInEach: each } : {}) } } : {}), itemFields: f.itemFields?.map(({ areaPicker: _a, ...x }) => x as Field) };
    };
    const details = (fields: Field[]) =>
      fields.flatMap((f) => f.itemFields ?? []).filter((f) => LEFT_ALONE.includes(f.key)).map((f) => ({ ...unpicked(f), order: 0 }));
    assert.deepEqual(details(now(id).fields), details(old.fields), id);
    kept += details(old.fields).length;
  }
  assert.equal(kept, 3);
});

test('fields are found by key: an edited form keeps its own labels and extra questions, with photos, condition, question, defects in order', () => {
  const fields: Field[] = [
    { key: 'damages', type: 'damage-list', label: 'Defects (edited)', order: 1, gate: { fieldKey: 'present', equals: 'yes' }, repeat: { requireWhen: { fieldKey: 'condition', equals: ['poor'] } }, itemFields: [{ key: 'photos', type: 'photos', label: 'Pics', order: 0 }] },
    { key: 'extra', type: 'text', label: 'Added in the editor', order: 9 },
    { key: 'condition', type: 'pill-select', label: 'Condition', order: 2 },
    { key: 'photos', type: 'photos', label: 'Photographs', order: 5 },
    { key: 'present', type: 'yesno', label: 'Present?', order: 0 },
  ];
  alignDefects(fields);
  assert.deepEqual(fields.map((f) => f.key), ['present', 'photos', 'condition', 'hasDefects', 'damages', 'extra']);
  assert.deepEqual(fields.map((f) => f.order), [0, 1, 2, 3, 4, 5]);
  const [, , , question, list] = fields;
  assert.deepEqual(question!.gate, { fieldKey: 'present', equals: 'yes' });
  assert.deepEqual(question!.autoYesWhen, { fieldKey: 'condition', equals: ['poor'] });
  assert.equal(list!.label, 'Defects (edited)');
  assert.deepEqual(list!.itemFields!.map((f) => [f.key, f.label, f.required]), [['notes', 'Description', true], ['photos', 'Pics', undefined]]);
});

test("a form read back from the database (a JSON object's keys in another order) counts as aligned", () => {
  const reversed = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(reversed) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reversed(x)])) : v;
  for (const [id] of before) assert.deepEqual(alignDefects(reversed(copy(now(id).fields)) as Field[]).changes, [], id);
});

test('refuses any other template', () => {
  for (const propertyType of PROPERTY_TYPES) assert.doesNotThrow(() => assertProfile({ inspectionType: 'dilapidation', propertyType }));
  for (const row of [
    { inspectionType: 'pre_purchase', propertyType: 'residential_house' },
    { inspectionType: 'construction_stage', propertyType: 'residential_house' },
    { inspectionType: 'investigation', propertyType: 'apartment' },
  ]) assert.throws(() => assertProfile(row), /refusing/);
});
