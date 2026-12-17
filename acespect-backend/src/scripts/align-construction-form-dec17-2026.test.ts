import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'fs';
import { join } from 'path';
import { alignSection, assertProfile, isChecklist, wanted, ROOF_SECTIONS, PHOTOS, NOTES, OTHER, DESCRIBE, REMOVED } from './align-construction-form-dec17-2026';
import { updateTemplateSchema } from '../modules/templates/templates.schemas';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; version: number; fields: Field[] };
const snapshot: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** The published (latest) version of each section the script reads. */
const latest = new Map<string, Row>();
for (const r of snapshot.filter(wanted)) {
  const k = `${r.propertyType}|${r.sectionKey}`;
  if (!latest.has(k) || latest.get(k)!.version < r.version) latest.set(k, r);
}
const rows = [...latest.values()];
const sorted = (fields: Field[]): Field[] => [...fields].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

test('the 8 stages, House and Apartment: every checklist section and every Description; nothing else', () => {
  assert.equal(rows.filter((r) => r.sectionKey.endsWith('_description')).length, 16);
  assert.equal(new Set(rows.map((r) => `${r.propertyType}|${r.sectionKey.split('_')[0]}`)).size, 16);
  for (const r of rows) assert.doesNotThrow(() => assertProfile(r));
  for (const r of snapshot.filter((x) => x.inspectionType === 'construction_stage' && /^job-info$|_(defects|previous_defects|client_issues|summary|typical_defects)$/.test(x.sectionKey))) {
    assert.ok(!wanted(r), r.sectionKey);
    assert.ok(!r.fields.some((f) => f.key === PHOTOS || f.key === NOTES), r.sectionKey);
  }
  for (const r of snapshot.filter((x) => x.inspectionType !== 'construction_stage')) assert.ok(!wanted(r), `${r.inspectionType} ${r.sectionKey}`);
});

for (const r of rows) {
  test(`${r.propertyType} ${r.sectionKey}: aligned in the snapshot; a second run changes nothing; the template editor keeps it`, () => {
    const fields = copy(r.fields);
    const was = JSON.stringify(fields);
    assert.deepEqual(alignSection(r.sectionKey, fields), { changes: [], skipped: [] });
    assert.equal(JSON.stringify(fields), was);
    assert.deepEqual(sorted(fields).map((f) => f.order), fields.map((_, i) => i), 'orders 0, 1, 2 ...');
    const saved = updateTemplateSchema.parse({ fields: r.fields }).fields!;
    assert.deepEqual(saved.map((f) => f.key), r.fields.map((f) => f.key));
    if (isChecklist(r.sectionKey)) {
      const [photos, notes] = sorted(fields);
      assert.deepEqual([photos!.key, photos!.type, photos!.label, !!photos!.required], [PHOTOS, 'photos', 'Photos', false]);
      assert.deepEqual([notes!.key, notes!.type, notes!.label, !!notes!.required], [NOTES, 'textarea', 'Notes', false]);
    }
  });
}

for (const r of rows.filter((x) => (ROOF_SECTIONS as readonly string[]).includes(x.sectionKey))) {
  test(`${r.propertyType} ${r.sectionKey}: "Other" last, with the section's own buttons, counted as a defect; "Describe" required on a defect`, () => {
    const s = sorted(r.fields);
    const [other, describe] = s.slice(-2);
    assert.equal(other!.key, OTHER);
    assert.equal(other!.label, 'Other');
    const buttons = (f: Field) => JSON.stringify([(f.options as { label: string; value: string; color?: string }[]).map((o) => [o.label, o.value, o.color]), f.defectOn]);
    assert.ok(s.some((f) => f !== other && f.type === 'pill-select' && buttons(f) === buttons(other!)), buttons(other!));
    const defect = (other!.defectOn as string[])[0];
    assert.deepEqual([describe!.key, describe!.type, describe!.label, describe!.required], [DESCRIBE, 'textarea', 'Describe', true]);
    assert.deepEqual(describe!.gate, { fieldKey: OTHER, equals: defect });
  });
}

for (const r of rows.filter((x) => x.sectionKey.endsWith('_description'))) {
  test(`${r.propertyType} ${r.sectionKey}: Plans & specifications, Client list of issues and the neighbour photos gone; Safety last, its description on Yes only`, () => {
    assert.ok(!r.fields.some((f) => (REMOVED as readonly string[]).includes(f.key)));
    const s = sorted(r.fields);
    assert.deepEqual(s.slice(-2).map((f) => f.key), ['safetyIssues', 'safetyDescribe']);
    assert.deepEqual(s.at(-1)!.gate, { fieldKey: 'safetyIssues', equals: 'yes' });
    assert.equal(s.at(-1)!.required, true);
  });
}

test('on the form as it was: adds Photos, Notes and the roof Other; removes and moves in Description; keeps everything else as it was', () => {
  const frame: Field[] = [
    { key: 'trusses', type: 'pill-select', label: 'Trusses', order: 0, options: [{ color: '#1FA463', label: 'OK', value: 'ok' }, { color: '#E63329', label: 'No — defect', value: 'no_defect' }], defectOn: ['no_defect'] },
    { key: 'levelPhoto', type: 'photos', label: 'Photo showing the digital level', order: 1 },
  ];
  const r = alignSection('fr_roof_frame', frame);
  assert.ok(r.changes.length >= 3, r.changes.join('\n'));
  assert.deepEqual(frame.map((f) => f.key), [PHOTOS, NOTES, 'trusses', 'levelPhoto', OTHER, DESCRIBE]);
  assert.deepEqual(alignSection('fr_roof_frame', frame).changes, []);

  const description: Field[] = [
    { key: 'constructedBy', type: 'text', label: 'Builder', order: 0 },
    { key: 'safetyIssues', type: 'yesno', label: 'Safety issues', order: 1 },
    { key: 'safetyDescribe', type: 'textarea', label: 'Describe safety matters', order: 2 },
    { key: 'neighbourPhotos', type: 'photos', label: 'Neighbours', order: 3 },
    { key: 'plansSpecs', type: 'chip-multiselect', label: 'Plans & specifications', order: 4 },
    { key: 'plansSpecsOther', type: 'text', label: 'Other plans or documents — specify', order: 5 },
    { key: 'clientIssuesList', type: 'yesno', label: 'Client list of issues', order: 6 },
    { key: 'progress', type: 'text', label: 'Progress', order: 7 },
  ];
  alignSection('fr_description', description);
  assert.deepEqual(sorted(description).map((f) => f.key), ['constructedBy', 'progress', 'safetyIssues', 'safetyDescribe']);
  assert.ok(!description.some((f) => f.key === PHOTOS || f.key === NOTES));
  assert.deepEqual(alignSection('fr_description', description).changes, []);
});

test('refuses any other template', () => {
  assert.doesNotThrow(() => assertProfile({ inspectionType: 'construction_stage', propertyType: 'apartment', sectionKey: 'lf_roofing' }));
  for (const row of [
    { inspectionType: 'dilapidation', propertyType: 'residential_house', sectionKey: 'fr_roof_frame' },
    { inspectionType: 'pre_purchase', propertyType: 'residential_house', sectionKey: 'pci_roof' },
    { inspectionType: 'construction_stage', propertyType: 'commercial_properties', sectionKey: 'fr_roof_frame' },
    { inspectionType: 'construction_stage', propertyType: 'apartment', sectionKey: 'job-info' },
  ]) assert.throws(() => assertProfile(row), /refusing/);
});
