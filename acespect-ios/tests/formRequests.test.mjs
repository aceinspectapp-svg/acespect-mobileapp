// Dilapidation inspector requests, Dec 16 2026, on the real forms (the saved copy in templates-snapshot.json). Same file in both apps.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openSection, startApp } from './load.mjs';

const TEMPLATES = JSON.parse(readFileSync(new URL('../../acespect-backend/prisma/templates-snapshot.json', import.meta.url)));
const template = (property, key) => ({ version: 1, ...TEMPLATES.find((t) => t.inspectionType === 'dilapidation' && t.propertyType === property && t.sectionKey === key) });
const { missingAnswers, stop } = await startApp();
await stop();
const all = (fields) => fields.flatMap((f) => [f, ...all(f.itemFields ?? [])]);

test('"Other" shows one "please specify" box, the one with Write with AI, on single and multiple choice questions', async () => {
  const form = template('commercial_properties', 'description');
  const ui = await openSection(form, { key: 'description', property: 'commercial_properties', answers: { foundations: 'other', constructionIs: ['hospital', 'other'] } });
  assert.equal(ui.inputs('Please specify').length, 0, 'no built-in box');
  const boxes = ui.text().split('If Other — please specify').length - 1;
  assert.equal(boxes, 2, 'one box each for Foundations and Construction is');
  await ui.stop();
});

test('Public Assets: "If so, please describe" and "If so, where and why" only on Yes', async () => {
  const form = template('public_assets', 'description');
  const shows = async (answers) => {
    const ui = await openSection(form, { key: 'description', property: 'public_assets', answers });
    const t = ui.text();
    await ui.stop();
    return [t.includes('If so, please describe'), t.includes('If so, where and why')];
  };
  assert.deepEqual(await shows({}), [false, false]);
  assert.deepEqual(await shows({ safetyAssessed: 'no', scopeLimitations: 'no' }), [false, false]);
  assert.deepEqual(await shows({ safetyAssessed: 'yes', scopeLimitations: 'yes' }), [true, true]);
});

test('no photo question holds a Dilapidation section open; a defect needs its description and, since Dec 22 2026, a photo', () => {
  for (const t of TEMPLATES.filter((x) => x.inspectionType === 'dilapidation')) {
    const photoLabels = new Set(all(t.fields).filter((f) => f.type === 'photos').map((f) => f.label));
    for (const m of missingAnswers(t.fields, {})) assert.ok(!photoLabels.has(m.label), `${t.propertyType} ${t.sectionKey}: ${m.label}`);
  }
  const form = template('residential_house', 'driveway');
  const list = form.fields.find((f) => f.key === 'damages');
  const photos = list.itemFields.find((f) => f.key === 'photos').label;
  const asked = (damage) => missingAnswers(form.fields, { present: 'yes', condition: 'fair', hasDefects: 'yes', damages: [damage] }).map((m) => m.label);
  assert.ok(asked({ notes: 'crack near the gate' }).includes(photos), asked({ notes: 'crack near the gate' }).join(', '));
  assert.ok(!asked({ notes: 'crack near the gate', photos: ['file:///docs/p.jpg'] }).includes(photos));
});

test('cladding, windows / doors, eaves and downpipes / gutters: optional wherever they are asked', () => {
  let n = 0;
  for (const t of TEMPLATES.filter((x) => x.inspectionType === 'dilapidation' && ['elevations', 'garage_carport_sheds'].includes(x.sectionKey))) {
    for (const f of all(t.fields).filter((x) => ['cladding', 'windowsDoors', 'eaves', 'downpipesGutters'].includes(x.key))) {
      n += 1;
      assert.ok(!f.required, `${t.propertyType} ${t.sectionKey} ${f.key}`);
    }
  }
  assert.equal(n, 14);
});
