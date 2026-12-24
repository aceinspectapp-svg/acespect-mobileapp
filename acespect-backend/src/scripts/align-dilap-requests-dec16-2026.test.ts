import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { alignSection, COLORBOND_AT, ON_YES, PROPERTY_TYPES, SECTIONS } from './align-dilap-requests-dec16-2026';
import { PUBLIC_ASSET_LISTS } from './align-crack-photos-dec24-2026';
import type { Field } from './lib/align-helpers';

type Row = { inspectionType: string; propertyType: string; sectionKey: string; fields: Field[] };
const rows: Row[] = JSON.parse(readFileSync(join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json'), 'utf-8'));
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const form = (pt: string, s: string): Field[] => copy(rows.find((r) => r.inspectionType === 'dilapidation' && r.propertyType === pt && r.sectionKey === s)!.fields);
const all = (fields: Field[]): Field[] => fields.flatMap((f) => [f, ...all(f.itemFields ?? [])]);
const at = (fields: Field[], path: string): Field => {
  const [head, ...rest] = path.split('.');
  const f = fields.find((x) => x.key === head)!;
  return rest.length ? at(f.itemFields!, rest.join('.')) : f;
};
type Gate = { fieldKey: string; equals?: string; equalsAny?: string[] };
const asksOther = (g: unknown, key: string) => {
  const x = g as Gate | undefined;
  return !!x && x.fieldKey === key && (x.equals === 'other' || !!x.equalsAny?.includes('other'));
};

for (const propertyType of PROPERTY_TYPES) {
  const forms = rows.filter((r) => r.inspectionType === 'dilapidation' && r.propertyType === propertyType);

  test(`dilapidation ${propertyType}: the saved forms are as wanted, and running again changes nothing`, () => {
    assert.ok(forms.length > 0);
    for (const r of forms) {
      assert.ok((SECTIONS as readonly string[]).includes(r.sectionKey), `${r.sectionKey} is in the list`);
      const fields = copy(r.fields);
      assert.equal(alignSection(propertyType, r.sectionKey, fields), false, `${r.sectionKey}: second run`);
      for (const f of all(fields)) {
        const where = `${r.sectionKey} ${f.key}`;
        // 1. no photo required, a defect still needs its description -- and, under "Any damage / defects? Yes", a photo again (Dec 22 2026,
        // align-dilap-feedback-dec22-2026.ts), which this script leaves as it is
        if (f.type === 'photos') assert.ok(!f.required, `${where}: photo optional`);
        const each = f.repeat?.requiredInEach as string[] | undefined;
        const underDefectQuestion = /(^|_)hasDefects$/.test(String((f.repeat?.requireWhen as { fieldKey?: string } | undefined)?.fieldKey ?? ''));
        // The Public Assets street lists need a photo in each defect since Dec 24 2026 (align-crack-photos-dec24-2026.ts), their description optional.
        if (each && PUBLIC_ASSET_LISTS.includes(f.key)) assert.deepEqual(each, ['photos'], `${where}: a defect needs a photo`);
        else if (each) assert.deepEqual(each, underDefectQuestion ? ['notes', 'photos'] : ['notes'], `${where}: a defect needs its description${underDefectQuestion ? ' and a photo' : ' only'}`);
        // 3. every specify box is multi-line (that is where "Write with AI" is)
        if (/specify|define/i.test(f.label) && ['text', 'textarea'].includes(f.type)) assert.equal(f.type, 'textarea', where);
      }
      // 2. a question with its own "If Other" box has a plain "Other" button and no built-in box
      const levels = [fields, ...all(fields).filter((f) => f.itemFields).map((f) => f.itemFields!)];
      for (const level of levels) {
        for (const f of level) {
          // (A condition rating has no Other: House internal_areas' generalConditionCommentsOther never shows, as before.)
          if (f.type === 'color-select' || !level.some((g) => g !== f && asksOther(g.gate, f.key))) continue;
          assert.ok(!f.allowOther, `${r.sectionKey} ${f.key}: one box only`);
          assert.ok(f.options?.some((o) => o.value === 'other' && o.label === 'Other'), `${r.sectionKey} ${f.key}: still has Other`);
        }
      }
    }
  });
}

test('2. run on a question with two boxes: the built-in box goes, "Other" stays as a plain choice, the companion is unchanged', () => {
  const fields: Field[] = [
    { key: 'windows', type: 'pill-select', label: 'Windows are', order: 0, required: true, allowOther: true, options: [{ value: 'timber', label: 'Timber' }] },
    { key: 'windowsOther', type: 'textarea', label: 'If Other — please specify', order: 1, required: true, gate: { fieldKey: 'windows', equalsAny: ['other'] } },
    { key: 'roof', type: 'pill-select', label: 'Roof', order: 2, allowOther: true, options: [{ value: 'tile', label: 'Tile' }] },
    { key: 'side', type: 'text', label: 'If internal only — specify where', order: 3 },
  ];
  const before = copy(fields);
  assert.equal(alignSection('residential_house', 'description', fields), true);
  assert.equal(fields[0]!.allowOther, undefined);
  assert.deepEqual(fields[0]!.options, [{ value: 'timber', label: 'Timber' }, { value: 'other', label: 'Other' }]);
  assert.deepEqual(fields[1], before[1], 'the companion box is unchanged');
  assert.deepEqual(fields[2], before[2], 'a question with only the built-in box keeps it');
  assert.equal(fields[3]!.type, 'textarea');
  assert.equal(alignSection('residential_house', 'description', fields), false);
});

test('4. Colorbond on every fence and roof question that lacked it, after the metal choice; existing answers keep their values', () => {
  for (const [pt, sections] of Object.entries(COLORBOND_AT)) {
    for (const [section, paths] of Object.entries(sections)) {
      for (const path of paths) {
        const opts = at(form(pt, section), path).options!;
        assert.equal(opts.filter((o) => o.value === 'colorbond').length, 1, `${pt} ${section} ${path}`);
        const metal = opts.findIndex((o) => /metal/i.test(o.label));
        if (metal >= 0) assert.equal(opts[metal + 1]!.value, 'colorbond', `${pt} ${section} ${path}: after ${opts[metal]!.label}`);
      }
    }
  }
});

test('5. Public Assets: "If so" boxes only on Yes', () => {
  for (const [pt, sections] of Object.entries(ON_YES)) {
    for (const [section, boxes] of Object.entries(sections)) {
      const fields = form(pt, section);
      for (const [key, question] of Object.entries(boxes)) assert.deepEqual(fields.find((f) => f.key === key)!.gate, { fieldKey: question, equals: 'yes' }, key);
    }
  }
});

test('other inspection types are not touched: the script runs on the four Dilapidation types only', () => {
  assert.deepEqual([...PROPERTY_TYPES].sort(), [...new Set(rows.filter((r) => r.inspectionType === 'dilapidation').map((r) => r.propertyType))].sort());
  assert.ok(rows.some((r) => r.inspectionType === 'pre_purchase' && all(r.fields).some((f) => f.type === 'photos' && f.required)), 'Pre-Purchase still has its required photos');
});
