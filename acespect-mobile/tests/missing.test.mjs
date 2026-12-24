// A section that cannot be completed shows where: red marks on every tab / room / item down to the missing answer, the alert names it, and
// "Keep Editing" goes there. Run on the real report templates. Same file in both apps.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { openSection, startApp } from './load.mjs';

const TEMPLATES = JSON.parse(readFileSync(new URL('../../acespect-backend/prisma/templates-snapshot.json', import.meta.url)));
const template = (property, key) => ({ version: 1, ...TEMPLATES.find((t) => t.inspectionType === 'dilapidation' && t.propertyType === property && t.sectionKey === key) });
/** The Dilapidation forms from before "Any damage / defects?" (align-dilap-defects-dec2026.ts): what a draft started on them still holds. */
const EARLIER = JSON.parse(readFileSync(new URL('../../acespect-web/tests/fixtures/dilap-forms-pre-defect-question.json', import.meta.url))).sections;
const { missingAnswers, withAutoAnswers, stop } = await startApp();
await stop();

/** The question at `steps`. Defect details (`x__defect`) have their own form, kept in the app. */
function fieldAt(fields, steps) {
  const [key, instance, ...rest] = steps;
  if (key.endsWith('__defect')) return { type: instance === 'photos' ? 'photos' : instance === 'location' ? 'text' : 'chip-multiselect', options: instance === 'location' || instance === 'photos' ? undefined : [{ value: 'major' }] };
  const f = fields.find((x) => x.key === key);
  return rest.length ? fieldAt(f.itemFields, rest) : f;
}
function put(tree, [step, ...rest], value) {
  const next = Array.isArray(tree) ? [...tree] : { ...tree };
  next[step] = rest.length ? put(next[step] ?? {}, rest, value) : value;
  return next;
}
/** `answers` with everything still missing filled in, except the questions with these keys. */
function finish(fields, answers, ...except) {
  for (let i = 0; i < 400; i++) {
    const m = missingAnswers(fields, answers).find((x) => !except.includes(x.steps.at(-1)));
    if (!m) return answers;
    assert.equal(m.kind, 'answer', m.label);
    const f = fieldAt(fields, m.steps);
    const option = f.options?.find((o) => !['average', 'poor', 'other', 'yes'].includes(o.value))?.value;
    const value = f.type === 'photos' ? ['file:///docs/p.jpg'] : /multi/.test(f.type) ? [option] : f.type === 'yesno' ? 'no' : option ?? '5';
    answers = put(answers, m.steps, value);
  }
  throw new Error(`never complete: ${JSON.stringify(missingAnswers(fields, answers).slice(0, 2))}`);
}
/** Lets the jump finish, in steps: what one timer changes is only drawn when a step ends. */
const settle = async (ui) => { for (let i = 0; i < 8; i++) await ui.sleep(90); };
const lines = (ui) => ui.native.lastAlert().message.split('\n').filter((l) => l.startsWith('•') || l.startsWith('and '));

test('House Elevations, one side incomplete: its tab is marked, the alert names it, Keep Editing opens it', async () => {
  const form = template('residential_house', 'elevations');
  const front = finish(form.fields, { sides: { front: { inScope: 'yes' } } });
  const answers = finish(form.fields, put(front, ['sides', 'left'], { inScope: 'yes' }), 'orientation');
  const ui = await openSection(form, { answers });
  const tabs = ['Front', 'Left', 'Rear', 'Right'];
  assert.deepEqual(tabs.filter(ui.marked), [], 'nothing is marked before trying to leave');

  await ui.tap('Complete Section');
  assert.equal(ui.native.lastAlert().title, 'Section incomplete');
  assert.deepEqual(lines(ui), ['• Left: Orientation']);
  assert.deepEqual(tabs.filter(ui.marked), ['Left'], 'the sides never opened are not marked');
  assert.ok(ui.titleMarked(form.fields[0].label), 'and the group itself is');
  assert.deepEqual(ui.outlined(), [], 'Front is open and has nothing missing');

  await ui.answer('Keep Editing');
  await settle(ui);
  assert.deepEqual(ui.outlined(), ['Orientation']);
  assert.ok(ui.scrolls > 0);
  assert.deepEqual(ui.went, []);

  // Another tab can be opened freely afterwards, and filling the answer in clears every mark.
  await ui.tab('Front');
  await settle(ui);
  assert.deepEqual(ui.outlined(), []);
  await ui.tab('Left');
  const { options } = fieldAt(form.fields, ['sides', 'left', 'orientation']);
  await ui.tap(options.find((o) => !tabs.includes(o.label)).label);
  assert.deepEqual(tabs.filter(ui.marked), []);
  await ui.tap('Complete Section');
  assert.deepEqual(ui.went, ['complete']);
  await ui.stop();
});

test('House Internal Areas, one room incomplete: its row is marked and its window opens', async () => {
  const form = template('residential_house', 'internal_areas');
  const rooms = form.fields.find((f) => f.key === 'rooms');
  const [first, second] = rooms.repeat.fixedInstances;
  const begun = finish(form.fields, { rooms: { [first.key]: { present: 'yes' } } });
  const start = put(begun, ['rooms', second.key], { present: 'yes' });
  const gap = missingAnswers(form.fields, start)[0].steps.at(-1);
  const answers = finish(form.fields, start, gap);
  const ui = await openSection(form, { key: 'internal_areas', answers });
  const row = (inst) => `${rooms.repeat.fixedInstances.indexOf(inst) + 1}. ${inst.label}`;
  const marked = () => rooms.repeat.fixedInstances.filter((inst) => ui.text().includes(`${row(inst)}Incomplete`)).map((i) => i.key);
  assert.deepEqual(marked(), []);

  await ui.tap('Back');
  const label = fieldAt(form.fields, ['rooms', second.key, gap]).label;
  assert.equal(lines(ui).length, 1);
  assert.ok(lines(ui)[0].startsWith(`• ${second.label}: ${label.slice(0, 10)}`), lines(ui)[0]);
  assert.deepEqual(marked(), [second.key]);
  assert.deepEqual(ui.outlined(), []);

  await ui.answer('Keep Editing');
  await settle(ui);
  assert.deepEqual(ui.outlined(), [label], 'the room window is open at the question');
  assert.ok(ui.scrolls > 0);
  await ui.stop();
});

test('a draft on the earlier form keeps its rules: an Average / Poor side with no defect blocks leaving, and OK goes to it', async () => {
  const form = { ...template('residential_house', 'elevations'), ...EARLIER['dilapidation|residential_house|elevations'] };
  const damages = form.fields[0].itemFields.find((f) => f.type === 'damage-list');
  const trigger = damages.repeat.requireWhen;
  let answers = finish(form.fields, { sides: { front: { inScope: 'yes' } } });
  answers = finish(form.fields, put(answers, ['sides', 'left'], { inScope: 'yes' }));
  answers = put(answers, ['sides', 'left', trigger.fieldKey], 'poor');

  // No defect at all: the blocking alert says on which side.
  let ui = await openSection(form, { answers });
  await ui.tap('Complete Section');
  assert.equal(ui.native.lastAlert().title, 'Defect details required');
  assert.deepEqual(lines(ui), [`• Left: ${damages.label} — record at least one defect`]);
  assert.ok(ui.marked('Left') && !ui.marked('Front'));
  await ui.answer('OK');
  await settle(ui);
  assert.ok(ui.text().includes('Add at least one defect'), 'Left is open');
  assert.ok(ui.scrolls > 0);
  await ui.stop();

  // Once a defect is recorded the section is complete, even with the defect's own details left blank: nothing is marked or listed.
  answers = put(answers, ['sides', 'left', damages.key], [{}]);
  assert.deepEqual(missingAnswers(form.fields, answers), []);
  ui = await openSection(form, { answers });
  await ui.tap('Left');
  await ui.tap('Complete Section');
  assert.equal(ui.native.lastAlert(), undefined);
  assert.deepEqual(ui.went, ['complete']);
  assert.equal(ui.marks(), 0);
  assert.deepEqual(ui.outlined(), []);
  await ui.stop();
});

test('"Any damage / defects?": Poor sets it to Yes and locks it, the defect needs a description and a photo (Dec 22 2026), and nothing recorded is lost', async () => {
  const form = template('residential_house', 'driveway');
  const start = finish(form.fields, { present: 'yes', condition: 'fair' });
  assert.equal(start.hasDefects, 'no');
  const ui = await openSection(form, { key: 'driveway', answers: start });
  const saved = () => ui.draft.getAnswers('driveway');
  const condition = form.fields.find((f) => f.key === 'condition').options;
  const choose = (value) => ui.tap(condition.find((o) => o.value === value).label);
  const add = form.fields.find((f) => f.key === 'damages').repeat.addButtonLabel;
  const shows = (label) => ui.text().includes(label);
  assert.ok(shows('Any damage / defects?') && !shows(add) && !shows('Cracking overview'), 'No: no defects, no overview');

  await choose('poor');
  assert.equal(saved().hasDefects, 'yes');
  assert.ok(shows(add) && shows('Cracking overview') && shows('Set to Yes because the condition is Average or Poor.'));
  await ui.tap('Complete Section');
  assert.equal(ui.native.lastAlert().title, 'Defect details required');
  assert.match(ui.native.lastAlert().message, /"Any damage \/ defects\?" is Yes/);
  await ui.answer('OK');

  await ui.tap(add);
  await ui.tap('Complete Section');
  assert.equal(ui.native.lastAlert().title, 'Section incomplete');
  assert.equal(lines(ui)[0], '• Defect 1: Description');
  assert.ok(lines(ui).includes('• Defect 1: Photographs'), 'a photo is needed');
  await ui.answer('Keep Editing');
  await settle(ui);

  // Back to Fair: unlocked, still Yes, the defect still there. No hides it without deleting it, and the section needs nothing more of it.
  await choose('fair');
  assert.ok(!shows('Set to Yes because'));
  assert.equal(saved().hasDefects, 'yes');
  assert.equal(saved().damages.length, 1);
  assert.deepEqual(missingAnswers(form.fields, { ...saved(), hasDefects: 'no' }), []);
  // Poor again brings it back.
  const again = missingAnswers(form.fields, { ...saved(), hasDefects: 'no', condition: 'poor' }).map((m) => m.label);
  assert.ok(again.includes('Description') && again.includes('Photographs'));
  await ui.stop();
});

test('"Any damage / defects?" in all four Dilapidation forms: what it asks for, at every list', () => {
  let lists = 0;
  for (const property of ['residential_house', 'commercial_properties', 'apartment', 'public_assets']) {
    for (const t of TEMPLATES.filter((x) => x.inspectionType === 'dilapidation' && x.propertyType === property)) {
      const levels = [t.fields, ...t.fields.filter((f) => f.type === 'repeating-group').map((f) => f.itemFields)];
      for (const level of levels) {
        // (Lists of their own question: the Public Assets street lists need a photo in each defect too since Dec 24 2026, with no question.)
        for (const list of level.filter((f) => f.type === 'damage-list' && f.repeat.requiredInEach && f.repeat.requireWhen?.fieldKey === f.gate?.fieldKey)) {
          lists += 1;
          const q = level.find((f) => f.key === list.gate.fieldKey);
          const open = { ...q, gate: undefined };
          const ask = (answers) => missingAnswers([open, list], { ...answers }).map((m) => (m.kind === 'defect' ? 'a defect' : m.label));
          const name = `${property} ${t.sectionKey} ${list.key}`;
          assert.deepEqual(ask({}), ['Any damage / defects?'], name);
          assert.deepEqual(ask({ [q.key]: 'no' }), [], name);
          assert.deepEqual(ask({ [q.key]: 'yes' }), ['a defect'], name);
          const defects = (...d) => ({ [q.key]: 'yes', [list.key]: d });
          assert.deepEqual(ask(defects({ notes: 'x', photos: ['p'] }, { notes: 'y' })), ['Photographs'], name); // every defect needs a photo (Dec 22 2026)
          assert.deepEqual(ask(defects({ photos: ['p'] })), ['Description'], name);
          assert.deepEqual(ask(defects({ notes: 'x', photos: ['p'] })), [], name);
          // Defects from before the question: it counts as Yes.
          assert.deepEqual(ask({ [list.key]: [{ notes: 'x', photos: ['p'] }] }), [], name);
        }
      }
    }
  }
  assert.equal(lists, 51);
});

test('"Party wall abutting next property?" never holds a section open, so it is not marked or listed', async () => {
  const form = template('residential_house', 'elevations');
  const answers = finish(form.fields, { sides: { left: { inScope: 'yes' } } }, 'orientation');
  const { label } = form.fields[0].itemFields.find((f) => f.key === 'partyWall');
  const ui = await openSection(form, { answers });
  await ui.tap('Left');
  assert.ok(ui.text().includes(label), 'it is asked on this side');
  assert.equal(ui.answers().sides.left.partyWall, undefined);
  await ui.tap('Complete Section');
  assert.deepEqual(lines(ui), ['• Left: Orientation']);
  assert.deepEqual(ui.outlined(), ['Orientation']);
  await ui.stop();
});

test('Public Assets: the Part, its category tab and the question', async () => {
  const form = template('public_assets', 'elevations');
  const parts = form.fields[0];
  const selector = parts.itemFields.find((f) => f.key === parts.repeat.categoryNav.selectorFieldKey);
  const [one, two] = selector.options;
  const groupOf = (o) => parts.itemFields.filter((f) => f.gate?.equals === o.value);
  const missingKey = groupOf(two).find((f) => f.required).key;
  let answers = finish(form.fields, { parts: [{ [selector.key]: [one.value] }] });
  answers = finish(form.fields, put(answers, ['parts', '1'], { partName: 'Smith Lane', [selector.key]: [one.value, two.value] }), missingKey);
  const ui = await openSection(form, { property: 'public_assets', answers });
  await ui.tap('Complete Section');
  assert.equal(lines(ui).length, 1);
  assert.ok(lines(ui)[0].startsWith(`• Smith Lane › ${two.label}: `), lines(ui)[0]);
  assert.deepEqual(['Part A', 'Smith Lane'].filter(ui.marked), ['Smith Lane']);
  assert.ok(ui.titleMarked(parts.label));
  await ui.answer('Keep Editing');
  await settle(ui);
  assert.ok(ui.marked(two.label) && !ui.marked(one.label), 'the category tab is marked and open');
  assert.deepEqual(ui.outlined(), [fieldAt(form.fields, ['parts', '1', missingKey]).label]);
  assert.ok(ui.scrolls > 0);
  await ui.stop();
});

test('a long list is cut short: six lines, then how many more', async () => {
  const form = template('residential_house', 'elevations');
  const answers = { sides: Object.fromEntries(['front', 'left', 'rear'].map((k) => [k, { inScope: 'yes' }])) };
  const total = missingAnswers(form.fields, answers).length;
  assert.ok(total > 7);
  const ui = await openSection(form, { answers });
  await ui.tap('Complete Section');
  assert.equal(lines(ui).length, 7);
  assert.equal(lines(ui)[6], `and ${total - 6} more`);
  await ui.answer('Save as Draft');
  assert.deepEqual(ui.went, ['complete']);
  await ui.stop();
});

test('a checklist row answered "Defect" needs its defect details, in a group that opens', async () => {
  const fields = [
    { key: 'a', label: 'Roof tiles', type: 'pill-select', order: 0, sectionLetter: 'Roof', required: true, options: [{ value: 'ok', label: 'OK' }, { value: 'defect', label: 'Defect' }], defectOn: ['defect'] },
    { key: 'b', label: 'Wall paint', type: 'text', order: 1, sectionLetter: 'Walls', required: true },
    { key: 'obstructions', label: 'Obstructions', type: 'chip-multiselect', order: 2, sectionLetter: 'Walls', required: true, options: [] },
  ];
  const ui = await openSection({ version: 1, layout: { mode: 'section-nav' }, fields }, { answers: { a: 'defect', b: 'x', a__defect: { location: 'Ridge', category: ['x'], photos: ['file:///docs/p.jpg'] } } });
  await ui.tap('Complete Section');
  assert.deepEqual(lines(ui), ['• Roof › Roof tiles (defect details): Defect severity']);
  assert.deepEqual(['Roof', 'Walls'].map((r) => ui.titleMarked(r) || ui.buttons(r).length > 0), [true, false]);
  await ui.answer('Keep Editing');
  await settle(ui);
  assert.ok(ui.titleMarked('Defect details'));
  assert.deepEqual(ui.outlined(), ['Defect severity (tick all that apply)']);
  await ui.stop();
});

test('every template: complete exactly when nothing is listed, and every listed answer can be filled in', async () => {
  const ui = await startApp();
  for (const t of TEMPLATES) {
    const start = Object.fromEntries(t.fields.filter((f) => f.type === 'repeating-group').map((f) => [f.key, f.repeat?.fixedInstances ? { [f.repeat.fixedInstances[0].key]: { begun: 'yes' } } : [{}]]));
    const name = `${t.inspectionType} / ${t.propertyType} / ${t.sectionKey}`;
    const done = finish(t.fields, start);
    assert.ok(ui.meetsAllRequiredFields(t.fields, done) && ui.meetsAllRequireWhen(t.fields, done), name);
    assert.equal(ui.meetsAllRequiredFields(t.fields, start), ui.missingAnswers(t.fields, start).length === 0, name);
  }
  await ui.stop();
});

test('the "Compared to the previous inspection" questions are listed, outlined and gone to as well', async () => {
  const form = { version: 1, fields: [{ key: 'note', label: 'Note', type: 'text', order: 5, required: true }] };
  const ui = await openSection(form, { answers: { note: 'x' }, top: { baselineInspectionId: 'old' } });
  await ui.tap('Complete Section');
  assert.deepEqual(lines(ui), ['• Compared to the previous inspection']);
  await ui.answer('Keep Editing');
  await settle(ui);
  assert.deepEqual(ui.outlined(), ['Compared to the previous inspection']);
  assert.ok(ui.scrolls > 0);
  await ui.stop();
});

// ───── Construction Stage: "Any defects identified at this stage?" (align-construction-defects-dec2026.ts) ─────

const construction = (property, key) => ({ version: 1, ...TEMPLATES.find((t) => t.inspectionType === 'construction_stage' && t.propertyType === property && t.sectionKey === key) });
const ASK_STAGE = 'Any defects identified at this stage?';

test('Construction Stage defects: required; Yes needs a defect with its location, description and photos; No hides the list and needs nothing', async () => {
  const form = construction('residential_house', 'fr_defects');
  const ui = await openSection(form, { key: 'fr_defects', inspection: 'construction_stage', answers: {} });
  const saved = () => ui.draft.getAnswers('fr_defects') ?? {};
  const add = form.fields.find((f) => f.key === 'defects').repeat.addButtonLabel;
  const shows = (label) => ui.text().includes(label);
  assert.ok(shows(ASK_STAGE) && !shows(add), 'unanswered: the list is hidden');
  assert.deepEqual(missingAnswers(form.fields, {}).map((m) => m.label), [ASK_STAGE]);

  await ui.tap('Yes');
  assert.equal(saved().hasDefects, 'yes');
  assert.ok(shows(add) && shows('Add at least one defect, with its location, a description and a photo.'));
  await ui.tap('Complete Section');
  assert.equal(ui.native.lastAlert().title, 'Defect details required');
  assert.match(ui.native.lastAlert().message, /^"Any defects identified at this stage\?" is Yes, so at least one defect must be recorded/);
  await ui.answer('OK');

  const oneDefect = { ...saved(), defects: [{ location: 'Kitchen' }] };
  assert.deepEqual(missingAnswers(form.fields, oneDefect).map((m) => m.label).sort(), ['Defect description and measurements', 'Photos']);
  assert.deepEqual(missingAnswers(form.fields, { hasDefects: 'yes', defects: [{ location: 'Kitchen', description: 'crack', photos: ['file:///docs/p.jpg'] }] }), []);

  // No: hidden and not required; a defect recorded before stays saved.
  assert.deepEqual(missingAnswers(form.fields, { ...oneDefect, hasDefects: 'no' }), []);
  await ui.tap('No');
  assert.equal(saved().hasDefects, 'no');
  assert.ok(!shows(add));
  await ui.stop();
});

test('Construction Stage defects: all 16 forms; a draft from before the question keeps its defects and reads as Yes', () => {
  for (const property of ['residential_house', 'apartment']) for (const stage of ['pp', 'sd', 'fr', 'lu', 'fx', 'pci', 'sf', 'lf']) {
    const form = construction(property, `${stage}_defects`);
    const name = `${property} ${stage}`;
    assert.deepEqual(missingAnswers(form.fields, {}).map((m) => m.label), [ASK_STAGE], name);
    assert.deepEqual(missingAnswers(form.fields, { hasDefects: 'no' }), [], name);
    assert.equal(missingAnswers(form.fields, { hasDefects: 'yes' })[0]?.kind, 'defect', name);
    const old = { defects: [{ location: 'Kitchen', description: 'crack', photos: ['file:///docs/p.jpg'] }] };
    assert.deepEqual(missingAnswers(form.fields, old), [], `${name}: an older draft with a full defect is complete`);
    assert.deepEqual(missingAnswers(form.fields, { defects: [{ location: 'Kitchen' }] }).map((m) => m.label).sort(), ['Defect description and measurements', 'Photos'], name);
  }
});

test('"Any damage / defects?": an answer that means a defect sets it to Yes and locks it, as Poor does (Dec 22 2026)', async () => {
  // The House pool: its fence in Poor condition.
  const pool = template('residential_house', 'pool_spa');
  const start = { ...finish(pool.fields, { present: 'yes', condition: 'fair', hasDefects: 'no' }), hasDefects: 'no' };
  assert.deepEqual(missingAnswers(pool.fields, start), []);
  const poor = missingAnswers(pool.fields, { ...start, fenceCondition: 'poor' });
  assert.equal(poor.length, 1, 'Yes, so a defect is needed');
  assert.equal(poor[0].kind, 'defect');
  const ui = await openSection(pool, { key: 'pool_spa', answers: { ...start, fenceCondition: 'poor' } });
  assert.ok(ui.text().includes('Set to Yes because of the answer “Poor” (Pool / spa fence condition).'), ui.text().slice(0, 300));
  await ui.stop();

  // A fence noted as leaning; "typical weathering and some gaps" is not a defect (for now).
  const fences = template('residential_house', 'fences');
  const side = (conditionDetails) => ({ items: { front: { ...finish(fences.fields.find((f) => f.key === 'items').itemFields, { present: 'yes', condition: 'fair', hasDefects: 'no' }), hasDefects: 'no', conditionDetails } } });
  const kinds = (answers) => missingAnswers(fences.fields, answers).map((m) => m.kind);
  assert.deepEqual(kinds(side(['typical_weathering_and_some_gaps'])), []);
  assert.deepEqual(kinds(side(['leaning'])), ['defect']);
  assert.deepEqual(kinds(side(['decayed', 'typical_weathering_and_some_gaps'])), ['defect']);

  // Public Assets: a damaged street asset in a part; one counted as Nil does not print, so it is not.
  const street = template('public_assets', 'elevations');
  const q = street.fields.find((f) => f.key === 'parts').itemFields.find((f) => f.key === 'footpaths_hasDefects');
  assert.equal(q.autoYesWhenAny[0].reason, 'a street asset is damaged or in Average or Poor condition');
});

test('a defect\'s Location: chosen from the sections and areas, starting at the one it is logged in; old typed words stay (Dec 22 2026)', async () => {
  // A flat section: the section itself.
  const driveway = template('residential_house', 'driveway');
  const add = driveway.fields.find((f) => f.key === 'damages').repeat.addButtonLabel;
  let ui = await openSection(driveway, { key: 'driveway', answers: { present: 'yes', condition: 'fair', hasDefects: 'yes', damages: [] } });
  await ui.tap(add);
  assert.equal(ui.answers().damages[0].location, 'driveway');
  for (const choice of ['Driveway', 'Paving & Paths', 'Elevations', 'Internal Areas', 'Other (type your own)']) assert.ok(ui.text().includes(choice), choice);
  assert.ok(!ui.text().includes('Job Information') && !ui.text().includes('Report Summary'), 'not places');
  // Another place, then the inspector's own words.
  await ui.tap('Paving & Paths');
  assert.equal(ui.answers().damages[0].location, 'paving & paths');
  await ui.tap('Other (type your own)');
  assert.equal(ui.answers().damages[0].location, '');
  assert.ok(ui.text().includes('(your own words)'));
  await ui.stop();

  // A side of the elevations: that side; an older defect's typed location shows as Other with its words.
  const elevations = template('residential_house', 'elevations');
  const sideAdd = elevations.fields.find((f) => f.key === 'sides').itemFields.find((f) => f.key === 'damages').repeat.addButtonLabel;
  ui = await openSection(elevations, { answers: { sides: { front: { inScope: 'yes', condition: 'fair', hasDefects: 'yes', damages: [{ location: 'near the garden tap', notes: 'x' }] } } } });
  assert.ok(ui.text().includes('Front elevation') && ui.text().includes('Rear elevation'));
  assert.ok(ui.text().includes('(your own words)'), 'the typed location is kept as Other');
  await ui.tap(sideAdd);
  assert.equal(ui.answers().sides.front.damages[1].location, 'front elevation');
  assert.equal(ui.answers().sides.front.damages[0].location, 'near the garden tap');
  await ui.stop();
});

// ───── A crack needs a photo (Dec 24 2026, align-crack-photos-dec24-2026.ts) ─────

const formOf = (inspection, property, key) => TEMPLATES.find((t) => t.inspectionType === inspection && t.propertyType === property && t.sectionKey === key).fields;
/** The level (the section's own questions, or a repeated item's) holding the field `ok` accepts, as a form of its own. */
const levelWith = (fields, ok) => (fields.some(ok) ? fields : fields.map((f) => f.itemFields && levelWith(f.itemFields, ok)).find(Boolean));
const asForm = (fields) => ({ version: 1, fields });

test('Investigations: "Notable Cracking?" Yes needs at least one crack, with a photo, and the alert says so', async () => {
  const fields = levelWith(formOf('investigations', 'residential_house', 'fences'), (f) => f.key === 'cracks');
  const answers = finish(fields, { condition: 'fair', notableCracking: 'yes' }, 'cracks');
  const photo = fields.find((f) => f.key === 'cracks').itemFields.find((f) => f.key === 'photos').label;
  assert.ok(missingAnswers(fields, { ...answers, cracks: [{}] }).some((m) => m.label === photo), 'a crack needs its photo');
  assert.deepEqual(missingAnswers(fields, { ...answers, cracks: [{ photos: ['file:///docs/p.jpg'] }] }), []);
  assert.deepEqual(missingAnswers(fields, { ...answers, notableCracking: 'no', condition: 'poor' }), [], 'Poor alone no longer asks for a crack');
  const ui = await openSection(asForm(fields), { key: 'fences', inspection: 'investigations', answers });
  try {
    assert.ok(ui.text().includes('Add at least one defect, with a photo.'));
    await ui.tap('Complete Section');
    assert.equal(ui.native.lastAlert().title, 'Defect details required');
    assert.match(ui.native.lastAlert().message, /^"Notable Cracking\?" is Yes, so at least one defect must be recorded/);
    await ui.answer('OK');
  } finally {
    await ui.stop();
  }
});

test('Investigations: a condition\'s defect list keeps its reason, needs a photo in each defect, and answers nothing on its own', async () => {
  const isList = (f) => f.type === 'damage-list' && f.repeat?.requireWhen?.fieldKey === 'condition';
  const fields = levelWith(formOf('investigations', 'residential_house', 'driveway'), isList);
  const list = fields.find(isList);
  assert.deepEqual(list.repeat.requiredInEach, ['photos']);
  const answers = finish(fields, { condition: 'poor', [list.gate.fieldKey]: 'yes' }, list.key);
  const photo = list.itemFields.find((f) => f.key === 'photos').label;
  assert.ok(missingAnswers(fields, { ...answers, [list.key]: [{}] }).some((m) => m.label === photo));
  // A defect recorded while its question is unanswered does not answer it (that is "Any damage / defects?" only).
  const recorded = { [list.key]: [{}] };
  assert.equal(withAutoAnswers(fields, recorded), recorded);
  const ui = await openSection(asForm(fields), { key: 'driveway', inspection: 'investigations', answers });
  try {
    assert.match(ui.text(), /Add at least one defect — required because condition is/);
    await ui.tap('Complete Section');
    assert.equal(ui.native.lastAlert().title, 'Defect details required');
    assert.match(ui.native.lastAlert().message, /^The condition here is Average or Poor, so at least one defect must be recorded/);
    await ui.answer('OK');
  } finally {
    await ui.stop();
  }
});

test('Pre-Purchase Apartment: "Render cracking" asks for its own photos; other observations do not', () => {
  const sides = levelWith(formOf('pre_purchase', 'apartment', 'elevations'), (f) => f.key === 'renderCrackingPhotos');
  const asked = (obs) => missingAnswers(sides, finish(sides, { available: 'yes', claddingObs: obs }, 'renderCrackingPhotos')).map((m) => m.label);
  assert.deepEqual(asked(['render_cracking']), ['Render cracking photos']);
  assert.deepEqual(asked(['paint_flaking']), []);
});

test('PPI House: the driveway\'s, fences\' and paving\'s cracking answers ask for "Cracking photos"; a defect needs a photo', () => {
  for (const section of ['driveway', 'fences', 'paving_paths']) {
    const fields = formOf('pre_purchase', 'residential_house', section);
    const crack = fields.find((f) => f.key === 'checks').options.find((o) => /crack/i.test(o.label)).value;
    const asked = (extra) => missingAnswers(fields, finish(fields, { present: 'yes', ...extra }, 'crackingPhotos')).map((m) => m.label);
    assert.deepEqual(asked({ checks: [crack] }), ['Cracking photos'], section);
    assert.ok(!missingAnswers(fields, { present: 'no', checks: [crack] }).some((m) => m.label === 'Cracking photos'), `${section}: none there, not asked`);
    const list = fields.find((f) => f.type === 'damage-list');
    const photo = list.itemFields.find((f) => f.key === 'photos').label;
    assert.ok(missingAnswers(fields, { ...finish(fields, { present: 'yes', checks: [crack], crackingPhotos: ['file:///docs/p.jpg'] }), [list.key]: [{}] }).some((m) => m.label === photo), section);
  }
});
