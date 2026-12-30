// The post-dilapidation section screen: the same photo, remove and Next behaviour as the ordinary sections. The same file in both apps.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './load.mjs';

const NOW = 'Photos of this section now';
const paragraph = (id) => ({ id, text: id, kind: 'item', photoRefs: [], photos: [] });
const section = (id, title) => ({ id, group: 'EXTERNAL', title, obscuredBy: 'Plants', notInspected: false, photos: [], pages: [], paragraphs: [paragraph('p1'), paragraph('p2')] });

async function openJob() {
  const ui = await startApp((native) => {
    native.server['/inspections/job1/baseline-report'] = { original: { id: 'o1', meta: {}, sections: [section('s1', 'Fences'), section('s2', 'Driveway'), section('s3', 'Roof')] } };
  });
  ui.draft.setTop({ assignmentId: 'job1', baselineReportId: 'o1', inspectionTypeId: 'dilapidation', propertyTypeId: 'residential_house' });
  ui.went = [];
  const navigation = { navigate: (to, p) => ui.went.push(to.name ?? p?.baselineSectionId ?? to), push: (to) => ui.went.push(to), goBack: () => ui.went.push('back'), popToTop() {} };
  ui.openSection = (id = 's1') => ui.show(ui.React.createElement(ui.PostDilapSectionScreen, { key: id, route: { params: { baselineSectionId: id, title: id, order: 3 } }, navigation }));
  ui.openHub = () => ui.show(ui.React.createElement(ui.InspectionSectionsScreen, { route: { params: {} }, navigation }));
  ui.answers = (id = 's1') => ui.draft.getAnswers(`pd_${id}`) ?? {};
  ui.sent = () => JSON.stringify(ui.draft.buildPayload((u) => u).sections);
  ui.saved = async () => JSON.stringify(await ui.loadDraft(ui.draft.getTop().draftId));
  return ui;
}

test('photos arriving late keep each other and everything filled in meanwhile', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('Changed');
  const late = await ui.pick('New photos');
  const general = await ui.pick(NOW);
  await ui.type('e.g. Furniture and stored items', 'Cars');
  await late.give('a');
  await general.give('b');
  const a = ui.answers();
  assert.equal(a.obscuredBy, 'Cars');
  assert.equal(a.sectionPhotos.length, 1);
  const p = Object.values(a.paragraphs).find((x) => x.photos);
  assert.equal(p.status, 'changed');
  assert.equal(p.photos.length, 1);
  await ui.stop();
});

test('a photo for a new observation goes to that one, even when the one before it is removed meanwhile', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('New observation (not in the original)');
  await ui.type('e.g. North wall, near the window', 'first');
  const gone = ui.answers().newObservations[0].id;
  await ui.tap('New observation (not in the original)');
  const kept = ui.answers().newObservations[1].id;
  // The last photos field on the screen is the second observation's.
  const field = ui.allPhotos('Photos').at(-1);
  const photo = await ui.pick(field);
  await ui.tap('Remove new observation'); // the last button: the second observation ...
  await ui.answer('Keep'); // ... which stays
  await ui.press(ui.buttons('Remove new observation')[0]);
  await ui.answer('Remove');
  await photo.give('a');
  const left = ui.answers().newObservations;
  assert.deepEqual(left.map((o) => o.id), [kept]);
  assert.notEqual(gone, kept);
  assert.equal(left[0].photos.length, 1);
  await ui.stop();
});

test('a photo arriving after the screen was closed is still added', async () => {
  const ui = await openJob();
  await ui.openSection();
  const photo = await ui.pick(NOW);
  await ui.show(null);
  await photo.give('a');
  assert.equal(ui.answers().sectionPhotos.length, 1);
  assert.ok(ui.sent().includes(ui.answers().sectionPhotos[0]));
  await ui.stop();
});

for (const [name, label, before, read] of [
  ['section', NOW, async () => {}, (a) => a.sectionPhotos],
  ['paragraph', 'New photos', (ui) => ui.tap('Changed'), (a) => Object.values(a.paragraphs).find((p) => p.photos).photos],
  ['new observation', 'Photos', (ui) => ui.tap('New observation (not in the original)'), (a) => a.newObservations[0].photos],
]) {
  test(`removing a ${name} photo asks first, then takes it out of the form, the draft, the upload and the phone; numbers carry on`, async () => {
    const ui = await openJob();
    await ui.openSection();
    await before(ui);
    await ui.addPhoto(label, 'a');
    await ui.addPhoto(label, 'b');
    const [gone, stays] = read(ui.answers());
    assert.ok(ui.sent().includes(gone));
    await ui.press(ui.buttons('Remove photo', ui.photos(label))[0]);
    assert.match(ui.native.lastAlert().title, /Remove photo 1\?/);
    assert.deepEqual(read(ui.answers()), [gone, stays]);
    await ui.answer('Remove');
    assert.deepEqual(read(ui.answers()), [stays]);
    assert.ok(!ui.sent().includes(gone), 'still in what is submitted');
    assert.ok(!ui.draft.collectPhotoUris().includes(gone), 'still in the list to upload');
    assert.ok(!ui.native.files.has(gone) && ui.native.files.has(stays));
    assert.ok(!(await ui.saved()).includes(gone), 'still in the saved draft');
    await ui.addPhoto(label, 'c');
    assert.deepEqual(read(ui.answers()).map(ui.getPhotoNumber), [2, 3]);
    await ui.stop();
  });
}

test('removing a new observation takes its photos off the upload and the phone', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.addPhoto(NOW, 'keep');
  await ui.tap('New observation (not in the original)');
  await ui.addPhoto('Photos', 'a');
  const [uri] = ui.answers().newObservations[0].photos;
  await ui.tap('Remove new observation');
  await ui.answer('Remove');
  assert.equal(ui.answers().newObservations.length, 0);
  assert.ok(!ui.sent().includes(uri) && !ui.draft.collectPhotoUris().includes(uri) && !ui.native.files.has(uri));
  assert.ok(ui.sent().includes(ui.answers().sectionPhotos[0]));
  await ui.stop();
});

test('a photo that cannot be saved shows an error and is not added', async () => {
  const ui = await openJob();
  await ui.openSection();
  ui.native.copyFails = true;
  await ui.addPhoto(NOW, 'a');
  assert.equal(ui.native.lastAlert()?.title, 'Photo not saved');
  assert.equal((ui.answers().sectionPhotos ?? []).length, 0);
  await ui.stop();
});

test('leaving part-way keeps everything: Back, the phone\'s own back, and going to the background', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('Changed');
  // Every answer is stored as it is given, so there is nothing to ask: the system's own back (it is not caught here) does what Back does.
  assert.equal(ui.native.hardwareBack(), false);
  await ui.act(async () => ui.native.appState('background'));
  await ui.sleep(20);
  assert.match(await ui.saved(), /"status":"changed"/);
  assert.equal(ui.draft.getSection('pd_s1').status, 'partial');
  await ui.press(ui.iconButton('chevron-back') ?? ui.iconButton('arrow-back'));
  assert.deepEqual(ui.went, ['back']);
  await ui.show(null);
  await ui.openSection();
  assert.equal(Object.values(ui.answers().paragraphs)[0].status, 'changed');
  await ui.stop();
});

test('after a section is left unfinished, Next goes to the one after it, not back to it', async () => {
  const ui = await openJob();
  for (const key of ['job-info', 'pd_description']) ui.draft.setSection({ key, name: key, order: 1, status: 'complete' });
  await ui.openHub();
  const next = async () => { await ui.tap('Next'); return ui.went.at(-1); };
  assert.equal(await next(), 's1');
  ui.draft.setSection({ key: 'pd_s1', name: 'Fences', order: 3, status: 'partial' });
  assert.equal(await next(), 's2');
  assert.equal(await next(), 's3');
  for (let i = 0; ui.went.at(-1) !== 'ReportSummary'; i++) { assert.ok(i < 5); await next(); }
  assert.equal(await next(), 's1');
  await ui.stop();
});

test('a line that is only printed again is shown, without buttons, and does not keep the section open', async () => {
  const ui = await startApp((native) => {
    const start = { ...paragraph('w'), kind: 'info', text: 'The following observations commenced from the south end.' };
    native.server['/inspections/job1/baseline-report'] = { original: { id: 'o1', meta: {}, sections: [{ ...section('s1', 'Footpaths'), paragraphs: [start, paragraph('p1')] }] } };
  });
  ui.draft.setTop({ assignmentId: 'job1', baselineReportId: 'o1', inspectionTypeId: 'dilapidation', propertyTypeId: 'public_assets' });
  await ui.show(ui.React.createElement(ui.PostDilapSectionScreen, { route: { params: { baselineSectionId: 's1', title: 'Footpaths', order: 3 } }, navigation: { navigate() {}, push() {}, goBack() {}, popToTop() {} } }));
  assert.match(ui.text(), /FROM THE ORIGINAL REPORT · NOTHING TO ANSWERThe following observations commenced from the south end\./);
  assert.equal(ui.text().split('No visible significant change').length - 1, 1); // paragraph 2's
  await ui.tap('No visible significant change');
  assert.equal(ui.draft.getSection('pd_s1').status, 'complete');
  await ui.stop();
});

test('a section that is not finished marks its unfinished paragraphs, and Keep going goes to the first', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('No visible significant change'); // the last button: paragraph 2
  const marks = () => ui.marks();
  assert.equal(marks(), 0);
  await ui.tap('Done with this section');
  assert.match(ui.native.lastAlert().message, /^• Paragraph 1: an answer\n/);
  assert.equal(marks(), 1);
  await ui.answer('Keep going');
  for (let i = 0; i < 6; i++) await ui.sleep(90);
  assert.ok(ui.scrolls > 0);
  assert.deepEqual(ui.went, []);
  await ui.stop();
});
