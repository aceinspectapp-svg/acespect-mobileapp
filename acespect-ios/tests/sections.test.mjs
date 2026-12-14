import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ELEVATIONS, openElevations, startApp } from './load.mjs';

const done = { material: 'Brick' };

test('a side never opened does not hold the section open; a side begun must be finished', async () => {
  const { meetsAllRequiredFields, stop } = await startApp();
  const ok = (sides) => meetsAllRequiredFields(ELEVATIONS.fields, { sides });
  assert.equal(ok({ front: done }), true);
  assert.equal(ok({ front: done, left: { sideNote: 'begun' } }), false);
  assert.equal(ok({ front: done, left: done }), true);
  assert.equal(ok({}), false); // at least one side
  await stop();
});

test('the unfinished-section alert says Keep Editing, and stays on the screen', async () => {
  const ui = await openElevations();
  await ui.type('side note', 'begun');
  await ui.tap('Back');
  assert.deepEqual(ui.native.lastAlert().buttons.map((b) => b.text), ['Keep Editing', 'Save as Draft']);
  await ui.answer('Keep Editing');
  assert.deepEqual(ui.went, []);
  await ui.stop();
});

test('going to the background saves the draft and the section at once', async () => {
  const ui = await openElevations();
  await ui.type('section note', 'just typed');
  const { draftId } = ui.draft.getTop();
  assert.ok(!JSON.stringify(await ui.loadDraft(draftId)).includes('just typed'));
  await ui.act(async () => ui.native.appState('background'));
  await ui.sleep(20);
  const saved = await ui.loadDraft(draftId);
  assert.equal(saved.answers.elevations.note, 'just typed');
  assert.equal(saved.sections.elevations.status, 'partial');
  await ui.stop();
});

test('after Save as Draft, Next goes to the next unfinished section after it, not back to it', async () => {
  const ui = await startApp();
  ui.draft.setTop({ inspectionTypeId: 'dilapidation', propertyTypeId: 'residential_house' });
  const save = (key, status) => ui.draft.setSection({ key, name: key, order: 1, status });
  save('job-info', 'complete');
  save('description', 'complete');
  const opened = [];
  const to = (name) => opened.push(name);
  const hub = ui.React.createElement(ui.InspectionSectionsScreen, { route: { params: {} }, navigation: { navigate: to, push: to, goBack() {}, popToTop() {} } });
  await ui.show(hub);
  const next = async () => { await ui.tap('Next'); return opened[opened.length - 1]; };
  const first = await next();
  const key = { DrivewaySection: 'driveway' }[first];
  assert.ok(key, first);
  save(key, 'partial'); // Save as Draft, back on the list
  const second = await next();
  assert.notEqual(second, first);
  const third = await next();
  assert.ok(third !== second && third !== first);
  // A section opened by hand counts as the current one too, and Next comes round to the drafts after the last section.
  for (let i = 0; opened[opened.length - 1] !== 'ReportSummary'; i++) { assert.ok(i < 20); await next(); }
  assert.equal(await next(), first);
  await ui.stop();
});

test('an edit changes only the answer edited: answers the form has no question for are kept', async () => {
  const ui = await openElevations();
  const before = { oldTop: 'kept', sides: { front: { oldAnswer: 'kept too', material: 'Brick' }, rear: { oldAnswer: 'and this' } } };
  ui.draft.setAnswers('elevations', before);
  await ui.type('side note', 'new');
  assert.deepEqual(ui.answers(), { ...before, sides: { ...before.sides, front: { ...before.sides.front, sideNote: 'new' } } });
  await ui.stop();
});
