import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { alignSection, APARTMENT_SHOWN, PROPERTY_TYPES, SECTIONS } from './align-ppi-source-dec2026';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; version: number; fields: Field[] };
const rows: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const latest = (pt: string): Row[] => {
  const by = new Map<string, Row>();
  for (const r of rows) if (r.inspectionType === 'pre_purchase' && r.propertyType === pt && (by.get(r.sectionKey)?.version ?? -1) < r.version) by.set(r.sectionKey, r);
  return [...by.values()];
};
const form = (pt: string, s: string): Field[] => copy(latest(pt).find((r) => r.sectionKey === s)!.fields);
const all = (fields: Field[]): Field[] => fields.flatMap((f) => [f, ...(f.type === 'damage-list' ? [] : all(f.itemFields ?? []))]);
const find = (fields: Field[], key: string): Field => {
  const f = all(fields).find((x) => x.key === key);
  assert.ok(f, `${key} is asked`);
  return f;
};
type Gate = { fieldKey: string; equals?: string; equalsAny?: string[] };
const gateOf = (f: Field) => f.gate as Gate | undefined;
const opensOn = (f: Field, key: string, value: string) => {
  const g = gateOf(f);
  return !!g && g.fieldKey === key && (g.equals === value || !!g.equalsAny?.includes(value));
};

for (const propertyType of PROPERTY_TYPES) {
  test(`pre_purchase ${propertyType}: the saved forms are as wanted, and running again changes nothing`, () => {
    const forms = latest(propertyType);
    assert.ok(forms.length > 0);
    for (const r of forms) {
      if (!(SECTIONS as readonly string[]).includes(r.sectionKey)) continue;
      const fields = copy(r.fields);
      assert.equal(alignSection(propertyType, r.sectionKey, fields), false, `${r.sectionKey}: second run`);
      if (propertyType === 'apartment' && !APARTMENT_SHOWN.includes(r.sectionKey)) continue;
      const keys = new Set<string>();
      for (const f of fields) {
        assert.ok(!keys.has(f.key), `${r.sectionKey} ${f.key}: asked once`);
        keys.add(f.key);
      }
      for (const f of all(fields)) {
        const where = `${r.sectionKey} ${f.key}`;
        // Comments are optional, as the source has them.
        if (f.type === 'textarea' && /^(other )?comments$|^recommend$/i.test(f.label)) assert.ok(!f.required, `${where}: comments optional`);
        // One "If Other" box per question.
        if (f.options?.some((o) => o.value === 'other')) {
          const boxes = fields.filter((x) => x.key === `${f.key}Other`);
          assert.ok(boxes.length <= 1, `${where}: one Other box`);
          if (boxes.length) assert.ok(!f.allowOther, `${where}: no built-in Other box beside its own`);
        }
      }
    }
  });
}

test('House: each "If ..." box of the source opens only on its answer', () => {
  const internal = form('residential_house', 'internal_areas');
  const cases: [string, string, string][] = [
    ['plumbing_whichFailed', 'plumbing_allOperated', 'no'],
    ['plumbing_whichTaps', 'plumbing_waterHammer', 'yes'],
    ['plumbing_whichDrainFailed', 'plumbing_allDrained', 'no'],
    ['plumbing_leakWhere', 'plumbing_waterLeaks', 'yes'],
    ['gas_leakLocation', 'gas_detectableLeaks', 'yes'],
  ];
  for (const [key, opener, value] of cases) assert.ok(opensOn(find(internal, key), opener, value), `${key} opens on ${opener}=${value}`);
  const notes = form('residential_house', 'notes');
  assert.ok(opensOn(find(notes, 'structural_describe'), 'structural_structurallySound', 'no'));
  assert.ok(opensOn(find(notes, 'major_defects_describe'), 'major_defects_freeOfMajorDefects', 'no'));
  assert.ok(gateOf(find(form('residential_house', 'retaining_walls'), 'treesDescribe')));
  assert.ok(!find(notes, 'major_defects_definitionAck').required, 'the definition is read, not answered');
});

test('Commercial: the source questions are asked', () => {
  const roof = form('commercial_properties', 'roof_chimneys');
  const access = find(roof, 'roofcov_applicability');
  assert.deepEqual(access.options!.map((o) => o.value), ['applicable', 'no_safe_access_flat', 'limited_observations']);
  assert.ok(opensOn(find(roof, 'roofcov_condition'), 'roofcov_applicability', 'limited_observations'), 'limited access still asks the covering');
  assert.ok(!opensOn(find(roof, 'roofcov_condition'), 'roofcov_applicability', 'no_safe_access_flat'), 'no access asks nothing more');
  assert.ok(opensOn(find(roof, 'roofcov_recoatWithin'), 'roofcov_checks0', 'item3'));
  assert.ok(opensOn(find(roof, 'guttersvalleys_valleyIrons'), 'guttersvalleys_checks0', 'item4'));
  find(roof, 'guttersvalleys_gutterCleaning');
  const description = form('commercial_properties', 'description');
  for (const key of ['commercialType', 'design', 'builtAround']) find(description, key);
  for (const f of description) if (f.type === 'photos' && f.key !== 'front_elevation') assert.ok(!f.required, `${f.key} optional`);
  find(form('commercial_properties', 'driveway'), 'pp_driveway_damages');
  find(form('commercial_properties', 'paving_paths'), 'pp_paving_damages');
  const walls = form('commercial_properties', 'retaining_walls');
  assert.ok(opensOn(find(walls, 'trees_describe'), 'trees_affectFoundations', 'yes'));
  const internal = form('commercial_properties', 'internal_areas');
  assert.ok(opensOn(find(internal, 'plumbing_whichFailed'), 'plumbing_tapsNormal', 'no'));
  assert.ok(opensOn(find(internal, 'electrical_whichFailed'), 'electrical_appliancesOperated', 'no'));
  assert.ok(opensOn(find(form('commercial_properties', 'pool_spa'), 'pool_areasOfConcern'), 'pool_checks0', 'item1'), 'the pool areas of concern, where the pool is asked');
  find(form('commercial_properties', 'garage_carport_sheds'), 'carport_hardstand');
  const notes = form('commercial_properties', 'notes');
  assert.ok(opensOn(find(notes, 'structural_describe'), 'structural_structurallySound', 'no'));
  assert.ok(!notes.some((f) => f.key === 'postProject'), 'no Post Project question');
  find(notes, 'notes_clientList');
});

test('Apartment: Common Areas asks the source items, External asks the car space', () => {
  const common = form('apartment', 'paving_paths');
  assert.ok(!common.some((f) => f.type === 'repeating-group'), 'no list of areas');
  for (const key of ['driveway_present', 'paving_present', 'pool_present', 'fences_present']) {
    const f = find(common, key);
    assert.deepEqual(f.options!.map((o) => o.value), ['yes', 'no', 'not_applicable'], `${key}: Yes / No / Not applicable (not the section-wide N/A)`);
  }
  assert.ok(opensOn(find(common, 'pool_areasOfConcern'), 'pool_checks0', 'item0'));
  for (const f of common) if (f.type === 'photos') assert.ok(!f.required, `${f.key}: photo optional`);
  const external = form('apartment', 'elevations');
  assert.ok(opensOn(find(external, 'carspace_condition'), 'carspace_type', 'item0'));
  assert.ok(!opensOn(find(external, 'carspace_condition'), 'carspace_type', 'item2'), 'no car space: nothing more asked');
  const description = form('apartment', 'description');
  for (const key of ['design', 'builtAround', 'renovations']) find(description, key);
  const job = form('apartment', 'job-info');
  assert.ok(!find(job, 'unitNumber').required && !find(job, 'buildingName').required);
});
