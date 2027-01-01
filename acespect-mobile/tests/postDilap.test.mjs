// The post-dilapidation section screen: the original's words and photos, the new photos beside them, the status, new defects and comments.
// The same file in both apps.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startApp } from './load.mjs';

const TEMPLATES = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../../acespect-backend/prisma/templates-snapshot.json'), 'utf8'));
const OWN = 'Other new photos of this section';
const photo = (id) => ({ id, url: `/api/v1/media/${id}`, page: 1 });
const paragraph = (id, extra) => ({ id, text: id, kind: 'item', photoRefs: [], photos: [], ...extra });
const section = (id, title, extra) => ({ id, group: 'EXTERNAL', title, notInspected: false, photos: [], pages: [], paragraphs: [paragraph('p1'), paragraph('p2')], ...extra });

/** `first`: what the first section has besides its two paragraphs. */
async function openJob(first, { property = 'residential_house', jobPropertyType, meta = {}, saved } = {}) {
  const ui = await startApp((native) => {
    native.server['/inspections/job1/baseline-report'] = { original: { id: 'o1', meta, jobPropertyType, sections: [section('s1', 'Fences', first), section('s2', 'Driveway'), section('s3', 'Roof')] } };
  });
  ui.draft.setTop({ assignmentId: 'job1', baselineReportId: 'o1', inspectionTypeId: 'dilapidation', propertyTypeId: property });
  for (const [key, answers] of Object.entries(saved ?? {})) ui.draft.setAnswers(key, answers);
  ui.went = [];
  const navigation = { navigate: (to, p) => ui.went.push(to.name ?? p?.baselineSectionId ?? to), push: (to, p) => { ui.went.push(to); ui.pushed = p; }, goBack: () => ui.went.push('back'), popToTop() {} };
  ui.openSection = (id = 's1') => ui.show(ui.React.createElement(ui.PostDilapSectionScreen, { key: id, route: { params: { baselineSectionId: id, title: id === 's1' ? 'Fences' : id, order: 3 } }, navigation }));
  ui.openHub = () => ui.show(ui.React.createElement(ui.InspectionSectionsScreen, { route: { params: {} }, navigation }));
  ui.answers = (id = 's1') => ui.draft.getAnswers(`pd_${id}`) ?? {};
  ui.status = (id = 's1') => ui.draft.getSection(`pd_${id}`)?.status;
  ui.sent = () => JSON.stringify(ui.draft.buildPayload((u) => u).sections);
  ui.saved = async () => JSON.stringify(await ui.loadDraft(ui.draft.getTop().draftId));
  /** The rows of original photos, and the cards of the paragraphs and of the new items, in the order of the page. */
  const page = () => ui.find((n) => n.type?.name === 'PostDilapSectionScreen');
  const named = (name) => page().findAll((n) => typeof n.type === 'function' && n.type.name === name);
  ui.rows = () => page().findAll((n) => typeof n.type !== 'string' && n.props.photo && n.props.uris, { deep: false });
  ui.paragraphs = () => named('ParagraphCard');
  ui.items = () => named('ObservationCard');
  /** "Done with this section": what it says is missing. */
  ui.missing = async () => {
    await ui.tap('Done with this section');
    const alert = ui.native.lastAlert();
    if (!alert) return [];
    const lines = alert.message.split('\n').filter((l) => l.startsWith('• ')).map((l) => l.slice(2));
    await ui.answer('Leave for now');
    return lines;
  };
  return ui;
}

test('photos arriving late keep each other and everything filled in meanwhile', async () => {
  const ui = await openJob({ photos: [photo('own')] });
  await ui.openSection();
  await ui.tap('Changed');
  const late = await ui.pick('New photos');
  const general = await ui.pick(OWN);
  await ui.tap('Vegetation');
  await late.give('a');
  await general.give('b');
  const a = ui.answers();
  assert.deepEqual(a.obscuredNow, ['Vegetation']);
  assert.equal(a.sectionPhotos.length, 1);
  assert.equal(a.paragraphs.p1.photos.length, 1);
  assert.equal(a.paragraphs.p2.status, 'changed');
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
  const late = await ui.pick(field);
  await ui.tap('Remove new observation'); // the last button: the second observation ...
  await ui.answer('Keep'); // ... which stays
  await ui.press(ui.buttons('Remove new observation')[0]);
  await ui.answer('Remove');
  await late.give('a');
  const left = ui.answers().newObservations;
  assert.deepEqual(left.map((o) => o.id), [kept]);
  assert.notEqual(gone, kept);
  assert.equal(left[0].photos.length, 1);
  await ui.stop();
});

test('a photo arriving after the screen was closed is still added', async () => {
  const ui = await openJob({ paragraphs: [paragraph('p1', { photos: [photo('x')] })] });
  await ui.openSection();
  const late = await ui.pick(ui.rows()[0]);
  await ui.show(null);
  await late.give('a');
  const [uri] = ui.answers().paragraphs.p1.after.x;
  assert.ok(ui.sent().includes(uri));
  await ui.stop();
});

for (const [name, label, before, read] of [
  ['section', OWN, async () => {}, (a) => a.sectionPhotos],
  ['paragraph', 'New photos', async () => {}, (a) => a.paragraphs.p1.photos],
  ['new observation', 'Photos', (ui) => ui.tap('New observation (not in the original)'), (a) => a.newObservations[0].photos],
]) {
  test(`removing a ${name} photo asks first, then takes it out of the form, the draft, the upload and the phone; numbers carry on`, async () => {
    const ui = await openJob({ photos: [photo('own')] });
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
  await ui.addPhoto('New photos', 'keep');
  await ui.tap('New observation (not in the original)');
  await ui.addPhoto('Photos', 'a');
  const [uri] = ui.answers().newObservations[0].photos;
  await ui.tap('Remove new observation');
  await ui.answer('Remove');
  assert.equal(ui.answers().newObservations.length, 0);
  assert.ok(!ui.sent().includes(uri) && !ui.draft.collectPhotoUris().includes(uri) && !ui.native.files.has(uri));
  assert.ok(ui.sent().includes(ui.answers().paragraphs.p1.photos[0]));
  await ui.stop();
});

test('a photo that cannot be saved shows an error and is not added', async () => {
  const ui = await openJob({ paragraphs: [paragraph('p1', { photos: [photo('x')] })] });
  await ui.openSection();
  ui.native.copyFails = true;
  await ui.addPhoto('Other new photos', 'a');
  assert.equal(ui.native.lastAlert()?.title, 'Photo not saved');
  await (await ui.pick(ui.rows()[0])).give('b');
  assert.equal(ui.native.alerts.length, 2);
  assert.deepEqual(ui.answers(), {});
  await ui.stop();
});

// ---------------------------------------------------------------- Before and after ----------------------------------------

test('the original photos stand one under the other, each with its own new ones beside it, above the status', async () => {
  const ui = await openJob({ paragraphs: [paragraph('p1', { text: 'The fence leans.', photos: [photo('x'), photo('y')] }), paragraph('p2', { photos: [photo('z')] })] });
  await ui.openSection();
  assert.deepEqual(ui.rows().map((r) => r.props.photo.id), ['x', 'y', 'z']);
  // The camera stays open: both shots belong to the row it was opened from.
  const shot = await ui.pick(ui.rows()[1], 'camera');
  assert.match(ui.text(), /After · Paragraph 1, photo 2/);
  await shot.give('a');
  ui.act(() => { void ui.button('Take photo').props.onPress(); });
  await ui.sleep(10);
  await ui.act(async () => ui.native.picks.at(-1).give(['file:///cache/b.jpg']));
  await ui.sleep();
  await ui.tap('Done');
  await (await ui.pick(ui.rows()[2])).give('c', 'd');
  const { p1, p2 } = ui.answers().paragraphs;
  assert.deepEqual([Object.keys(p1.after), p1.after.y.length, p2.after.z.length], [['y'], 2, 2]);
  assert.deepEqual([...p1.after.y, ...p2.after.z].map(ui.getPhotoNumber), [1, 2, 3, 4]);
  for (const uri of [...p1.after.y, ...p2.after.z]) assert.ok(ui.sent().includes(uri) && ui.draft.collectPhotoUris().includes(uri));
  // On the page: the words, the photos, then the status.
  const words = ui.text();
  const at = (t) => words.indexOf(t);
  assert.ok(at('The fence leans.') < at('BEFORE') && at('BEFORE') < at('Other new photos') && at('Other new photos') < at('Status now'));
  assert.equal(p1.status, undefined); // photos first, the answer later
  assert.equal(ui.status(), 'partial');
  await ui.stop();
});

test('a new photo beside an original one can be marked up, removed, or be one this inspection has already', async () => {
  const ui = await openJob({ paragraphs: [paragraph('p1', { photos: [photo('x'), photo('y')] })] });
  await ui.openSection();
  await (await ui.pick(ui.rows()[0])).give('a', 'b');
  const [first, second] = ui.answers().paragraphs.p1.after.x;
  // "Edit" opens the editor; the marked-up photo takes the same place and number.
  await ui.press(ui.buttons('Edit photo', ui.rows()[0])[0]);
  const editor = ui.find((n) => n.type?.name === 'PhotoAnnotator' && n.props.visible);
  assert.equal(editor.props.uri, first);
  await ui.act(async () => editor.props.onSave('file:///docs/marked.jpg'));
  assert.deepEqual(ui.answers().paragraphs.p1.after.x, ['file:///docs/marked.jpg', second]);
  assert.equal(ui.getPhotoNumber('file:///docs/marked.jpg'), 1);
  await ui.press(ui.buttons('Remove photo', ui.rows()[0])[1]);
  assert.equal(ui.native.lastAlert().title, 'Remove photo 2?');
  await ui.answer('Remove');
  assert.deepEqual(ui.answers().paragraphs.p1.after.x, ['file:///docs/marked.jpg']);
  assert.ok(!ui.sent().includes(second) && !ui.native.files.has(second));
  // One taken elsewhere in this inspection: filed as a copy of its own.
  ui.native.files.set('file:///docs/marked.jpg', 50);
  await ui.press(ui.buttons('Use a photo of this inspection as the after photo')[1]);
  await ui.act(async () => ui.find((n) => n.type?.name === 'InspectionPhotoPicker' && n.props.visible).props.onPick(['file:///docs/marked.jpg']));
  await ui.sleep();
  const copy = ui.answers().paragraphs.p1.after.y;
  assert.equal(copy.length, 1);
  assert.notEqual(copy[0], 'file:///docs/marked.jpg');
  await ui.stop();
});

test('a tap opens the photo full screen, and from there every photo of the section can be gone through', async () => {
  const ui = await openJob({ photos: [photo('own')], paragraphs: [paragraph('p1', { photos: [photo('x')] }), paragraph('p2')] });
  await ui.openSection();
  await (await ui.pick(ui.rows()[1])).give('a');
  await ui.press(ui.paragraphs()[1].findAll((n) => n.type === 'Pressable').find((n) => n.children.some((c) => c.children?.[0] === 'New defect') || n.findAll((x) => x.type === 'Text' && x.children[0] === 'New defect').length));
  await ui.addPhoto('Photos of this defect', 'b');
  const title = () => { const t = ui.find((n) => n.props?.testID === 'photo-viewer').findAll((n) => n.type === 'Text').map((n) => n.children.join('')); return t.slice(0, 2).join(' | '); };
  await ui.tap('Open photo', ui.rows()[1]);
  assert.equal(title(), 'After · Photo 1 · Fences | 3 of 4 · Not sent yet');
  await ui.tap('Previous photo');
  assert.equal(title(), 'Before · Fences | 2 of 4');
  await ui.tap('Previous photo');
  await ui.tap('Previous photo'); // the first: it stays
  assert.equal(title(), 'Before · Fences | 1 of 4');
  for (let i = 0; i < 3; i++) await ui.tap('Next photo');
  assert.equal(title(), 'New defect · Photo 2 · Fences | 4 of 4 · Not sent yet');
  assert.equal(ui.buttons('Delete photo').length, 0); // photos are only looked at here
  await ui.tap('Close photo');
  assert.throws(title);
  // Also from the photos without an original, whose "Edit" still opens the editor.
  await ui.tap('Open photo', ui.photos('Photos of this defect'));
  assert.match(title(), /^New defect · Photo 2/);
  await ui.tap('Close photo');
  await ui.tap('Edit photo', ui.photos('Photos of this defect'));
  assert.throws(title);
  await ui.stop();
});

test('new photos taken for an original one that the office has taken out since stay in sight', async () => {
  const uri = 'file:///docs/a.jpg';
  const ui = await openJob({ paragraphs: [paragraph('p1', { photos: [photo('x')] })] }, { saved: { pd_s1: { baselineSectionId: 's1', form: 2, paragraphs: { p1: { after: { old: [uri], x: [] } } } } } });
  await ui.openSection();
  assert.deepEqual(ui.rows().map((r) => r.props.photo.id), ['x', 'old']);
  assert.match(ui.text(), /No longer in the original/);
  await ui.press(ui.buttons('Remove photo', ui.rows()[1])[0]);
  await ui.answer('Remove');
  assert.deepEqual(ui.rows().map((r) => r.props.photo.id), ['x']);
  await ui.stop();
});

// ---------------------------------------------------------------- New defects and comments ----------------------------------------

const newDefect = (ui, at) => ui.press(ui.paragraphs()[at].findAll((n) => n.type === 'Pressable' && n.findAll((x) => x.type === 'Text' && x.children[0] === 'New defect').length)[0]);
const fillIn = async (ui, item, where = 'Gate') => {
  const boxes = item.findAll((n) => n.type === 'TextInput');
  await ui.act(async () => boxes[0].props.onChangeText(where));
  await ui.tap('Crack', item);
  await ui.tap('No', item);
};

test('a new defect is recorded beside the status of its paragraph, and says what has changed', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('Not obscured');
  await ui.tap('No visible significant change', ui.paragraphs()[1]);
  await ui.tap('Changed', ui.paragraphs()[0]);
  assert.deepEqual(await ui.missing(), ['Paragraph 1: a comment or a new defect']);
  await newDefect(ui, 0);
  await ui.tap('Add a new defect', ui.paragraphs()[0]); // "Changed" offers it a second time, beside the comment
  await newDefect(ui, 1);
  const items = ui.answers().newObservations;
  assert.deepEqual(items.map((o) => o.paragraphId), ['p1', 'p1', 'p2']);
  assert.deepEqual(ui.items().map((c) => c.props.title), ['NEW DEFECT 1', 'NEW DEFECT 2', 'NEW DEFECT 1']);
  const all = 'where it is, what it is, whether it shows in the original photos, a photo';
  assert.deepEqual(await ui.missing(), [`Paragraph 1, new defect 1: ${all}`, `Paragraph 1, new defect 2: ${all}`, `Paragraph 2, new defect 1: ${all}`]);
  // The new photos of the paragraph show its defects too.
  await ui.addPhoto('New photos', 'a');
  for (const item of [0, 1, 2]) await fillIn(ui, ui.items()[item]);
  assert.deepEqual(await ui.missing(), ['Paragraph 2, new defect 1: a photo']);
  await ui.press(ui.buttons('Remove new defect').at(-1));
  assert.equal(ui.native.lastAlert().title, 'Remove this new defect?');
  await ui.answer('Remove');
  assert.deepEqual(await ui.missing(), []);
  assert.equal(ui.status(), 'complete');
  assert.deepEqual(ui.answers().newObservations.map((o) => o.id), items.slice(0, 2).map((o) => o.id));
  // One at the end of the section is counted on its own, and needs a photo of its own.
  await ui.tap('New observation (not in the original)');
  assert.deepEqual(await ui.missing(), [`New observation 1: ${all}`]);
  await ui.stop();
});

test('several comments, with the photos already taken kept', async () => {
  const ui = await openJob({ paragraphs: [paragraph('p1', { photos: [photo('x')] })] });
  await ui.openSection();
  await (await ui.pick(ui.rows()[0])).give('a');
  await ui.addPhoto('Other new photos', 'b');
  const { after, photos } = ui.answers().paragraphs.p1;
  const p1 = () => ui.answers().paragraphs.p1;
  await ui.tap('Changed');
  assert.throws(() => ui.button('Another comment')); // not before the first says something
  await ui.type(undefined, 'Wider now');
  await ui.tap('Another comment');
  assert.throws(() => ui.button('Another comment'));
  await ui.type('Another comment', 'The gate is new');
  await ui.tap('Another comment');
  assert.deepEqual([p1().note, p1().moreNotes], ['Wider now', ['The gate is new', '']]);
  await ui.tap('Remove comment 3');
  // Another answer: all the comments are asked about at once.
  await ui.tap('Repaired');
  assert.equal(ui.native.lastAlert().title, 'Keep the comments?');
  assert.match(ui.native.lastAlert().message, /^"Wider now"\n"The gate is new"\n\nThe answer is now "Repaired", and the report prints the comments with it\.$/);
  await ui.answer('Keep');
  assert.deepEqual([p1().status, p1().note, p1().moreNotes], ['repaired', 'Wider now', ['The gate is new']]);
  await ui.tap('Removed');
  await ui.answer('Clear');
  assert.deepEqual([p1().status, p1().note, p1().moreNotes], ['removed', '', undefined]);
  assert.deepEqual([p1().after, p1().photos], [after, photos]);
  await newDefect(ui, 0);
  assert.deepEqual([p1().after, p1().photos], [after, photos]);
  await ui.stop();
});

/** A size box of the only new observation on the screen; `key` types into it one character at a time, as a person does. */
const sizeBox = (ui, label) => ui.find((n) => n.type?.name === 'SizeInput' && n.props.label === label).findByType('TextInput');
const key = async (ui, label, typed) => { for (const c of typed) await ui.act(async () => sizeBox(ui, label).props.onChangeText(sizeBox(ui, label).props.value + c)); };

test('a size keeps its decimals while it is typed: "0.5" is a half, not five', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('New observation (not in the original)');
  const now = () => ui.answers().newObservations[0];
  for (const [typed, width] of [['0.5', 0.5], ['12.5', 12.5], ['0,5', 0.5], ['.5', 0.5], ['1.50', 1.5], ['3', 3], ['1,200', 1200], ['2 mm', 2]]) {
    await ui.act(async () => sizeBox(ui, 'Width (mm)').props.onChangeText(''));
    assert.equal(now().widthMm, undefined);
    await key(ui, 'Width (mm)', typed);
    assert.equal(now().widthMm, width, typed);
    assert.equal(sizeBox(ui, 'Width (mm)').props.value, typed);
    assert.doesNotMatch(ui.text(), /One number only/);
  }
  await key(ui, 'Length (mm)', '1.25');
  assert.deepEqual([now().widthMm, now().lengthMm], [2, 1.25]);
  // Not one number: it is never made into another one, and the box says so.
  await ui.act(async () => sizeBox(ui, 'Width (mm)').props.onChangeText(''));
  await key(ui, 'Width (mm)', '2-3');
  assert.equal(now().widthMm, undefined);
  assert.equal(sizeBox(ui, 'Width (mm)').props.value, '2-3');
  assert.match(ui.text(), /One number only, e\.g\. 2\.5/);
  // Opened again: the saved number.
  await ui.show(null);
  await ui.openSection();
  assert.equal(sizeBox(ui, 'Length (mm)').props.value, '1.25');
  await ui.stop();
});

test('"Other" is there once, opens the box to type what it is, and is not finished without it', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('New observation (not in the original)');
  const others = () => ui.items()[0].findAll((n) => n.type === 'Pressable' && n.findAll((x) => x.type === 'Text' && x.children[0] === 'Other').length);
  assert.equal(others().length, 1);
  await ui.press(others()[0]);
  const needs = async () => (await ui.missing()).find((l) => l.startsWith('New observation 1: ')).slice(19);
  assert.equal(await needs(), 'where it is, what it is, whether it shows in the original photos, a photo');
  await ui.type('Please specify', 'broken pipe');
  assert.equal(ui.answers().newObservations[0].defectType, '__other__:broken pipe');
  assert.equal(await needs(), 'where it is, whether it shows in the original photos, a photo');
  // Saved by the app before, whose first "Other" had no box.
  ui.draft.setAnswers('pd_s2', { baselineSectionId: 's2', newObservations: [{ id: 'o', location: 'Gate', defectType: 'Other', preExisting: 'no', photos: ['file:///docs/a.jpg'] }] });
  await ui.openSection('s2');
  assert.equal(ui.inputs('Please specify').length, 1);
  assert.equal(await needs(), 'what it is');
  await ui.stop();
});

test('"Not accessible now" leaves the photos taken before in sight, and they can be removed', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('Changed', ui.paragraphs()[0]);
  await ui.addPhoto('New photos', 'a');
  await ui.tap('Not accessible now', ui.paragraphs()[0]);
  const answer = () => ui.answers().paragraphs.p1;
  const [uri] = answer().photos;
  assert.equal(answer().showOriginal, false);
  await ui.press(ui.buttons('Remove photo', ui.photos('New photos'))[0]);
  await ui.answer('Remove');
  assert.deepEqual(answer().photos, []);
  assert.ok(!ui.sent().includes(uri));
  await ui.stop();
});

test('a comment written for another answer is asked about when the answer changes', async () => {
  const ui = await openJob();
  await ui.openSection();
  const answer = () => Object.values(ui.answers().paragraphs)[0];
  await ui.tap('Changed');
  await ui.tap('Repaired'); // no comment yet: nothing to ask
  assert.equal(ui.native.alerts.length, 0);
  await ui.type(undefined, 'Sunk 20mm');
  await ui.tap('No visible significant change');
  assert.equal(ui.native.lastAlert().title, 'Keep the comment?');
  assert.equal(ui.native.lastAlert().message, '"Sunk 20mm"\n\nThe answer is now "No visible significant change", and the report prints the comment with it.');
  assert.deepEqual([answer().status, answer().note], ['no_change', 'Sunk 20mm']); // closing the question keeps it
  await ui.answer('Keep');
  assert.equal(answer().note, 'Sunk 20mm');
  await ui.tap('No visible significant change'); // the same answer again
  assert.equal(ui.native.alerts.length, 0);
  await ui.tap('Removed');
  await ui.answer('Clear');
  assert.deepEqual([answer().status, answer().note], ['removed', '']);
  assert.equal(ui.inputs('e.g. The garage has been removed').length, 1);
  await ui.stop();
});

// ---------------------------------------------------------------- What is in the way, and the property type ----------------------------------------

/** The buttons under "Is the area obscured now?". */
const obscured = (ui) => ui.find((n) => n.type?.name === 'ChipMultiSelectFieldRenderer').findAll((n) => n.type === 'Pressable').map((n) => n.findAll((x) => x.type === 'Text')[0].children[0]);

test('what is in the way now: the buttons of the ordinary form, "Not obscured" alone, or typed', async () => {
  const ui = await openJob({ app: { key: 'driveway' } });
  await ui.openSection();
  assert.deepEqual(obscured(ui), ['Not obscured', 'Vegetation', 'Leaf litter', 'Parked car', 'Trailer', 'Caravan', 'Stored goods', 'Other']);
  for (const p of ui.paragraphs()) await ui.tap('No visible significant change', p);
  assert.deepEqual(await ui.missing(), ['Is the area obscured now?']);
  await ui.tap('Parked car');
  await ui.tap('Vegetation');
  assert.deepEqual(ui.answers().obscuredNow, ['Parked car', 'Vegetation']);
  await ui.tap('Not obscured');
  assert.deepEqual(ui.answers().obscuredNow, ['Not obscured']);
  assert.deepEqual(await ui.missing(), []);
  await ui.tap('Other', ui.find((n) => n.type?.name === 'ChipMultiSelectFieldRenderer'));
  assert.deepEqual(await ui.missing(), ['Is the area obscured now?']); // "Other" says nothing until it is typed
  await ui.type('Please specify', 'a skip');
  assert.deepEqual(ui.answers().obscuredNow, ['other', '__other__:a skip']);
  await ui.tap('Close WHAT IS IN THE WAY NOW');
  assert.match(ui.text(), /WHAT IS IN THE WAY NOWa skip/);
  assert.deepEqual(await ui.missing(), []);
  await ui.stop();
});

for (const [property, first, buttons, where, example] of [
  ['residential_house', { group: 'INTERNAL' }, ['Furniture', 'Stored goods', 'Appliances'], 'Where (room or side of the house)', 'e.g. North wall, near the window'],
  ['apartment', { app: { key: 'paving_paths' } }, ['Parked vehicles', 'Vegetation', 'Stored goods'], 'Where (room, or side of the building)', 'e.g. North wall, near the window'],
  ['commercial_properties', { group: 'INTERNAL', app: { key: 'internal_areas', instance: 'Warehouse' } }, ['Shelving', 'Bench', 'Equipment / machinery', 'Pallets', 'Stored goods', 'Appliances'], 'Where (area or side of the building)', 'e.g. Warehouse, north wall'],
  ['public_assets', { group: 'PART A: FRONTAGE' }, ['Overgrown grass', 'Parked vehicles', 'Stored goods', 'Vegetation'], 'Where (street number or side of the road)', 'e.g. Outside no. 7'],
]) {
  test(`${property}: its own "obscured by" buttons, and "Where" in its own words`, async () => {
    const ui = await openJob(first, { property });
    await ui.openSection();
    assert.deepEqual(obscured(ui), ['Not obscured', ...buttons, 'Other']);
    // The buttons are the ones of the ordinary Dilapidation form of this property type.
    const known = JSON.stringify(TEMPLATES.filter((t) => t.inspectionType === 'dilapidation' && t.propertyType === property));
    for (const b of buttons) assert.ok(known.includes(`"label":"${b}"`), b);
    await newDefect(ui, 0);
    assert.ok(ui.text().includes(where) && !/room \/ side, element/.test(ui.text()));
    assert.equal(ui.inputs(example).length, 1);
    await ui.stop();
  });
}

test('each kind of area has what its template names in the way of it, and every button of the ordinary form', async () => {
  const ui = await startApp();
  const of = (property, extra) => ui.obscuredOptions(property, section('x', 'Area', extra));
  for (const [property, title, named, extra] of [
    ['residential_house', 'Driveway', ['Parked car', 'Vegetation', 'Leaf litter', 'Stored goods'], { app: { key: 'driveway' } }],
    ['residential_house', 'Paving', ['Parked car', 'Vegetation', 'Leaf litter', 'Stored goods'], { app: { key: 'paving_paths' } }],
    ['residential_house', 'Pool / Spa', ['Water'], { app: { key: 'pool_spa' } }],
    ['residential_house', 'Decking', ['Pot plants', 'Outdoor furniture', 'Stored goods'], {}],
    ['residential_house', 'Balcony', ['Furniture', 'Pot plants', 'Stored goods'], { group: 'INTERNAL', level: 'First Floor' }],
    ['apartment', 'Unit 3', ['Shelving', 'Work benches', 'Equipment', 'Machinery', 'Stored goods', 'Pallets'], { group: 'INTERNAL' }],
    ['commercial_properties', 'Paving / Parking areas / Basement car parks', ['Parked cars', 'Vegetation', 'Stored goods'], { app: { key: 'paving_paths' } }],
    ['commercial_properties', 'Warehouse', ['Shelving', 'Bench', 'Equipment / machinery', 'Stored goods', 'Pallets'], { group: 'WAREHOUSE AND PRODUCTION AREAS - FLOORS', band: 'INTERNAL' }],
    ['commercial_properties', 'WAREHOUSE ROOF UNDERSIDE AND FRAME', ['Sarking'], { group: 'WAREHOUSE ROOF UNDERSIDE AND FRAME', band: 'INTERNAL' }],
    ['commercial_properties', 'Reception', ['Furniture', 'Shelving'], { group: 'OFFICES AND STAFF FACILITIES', band: 'INTERNAL' }],
    ['commercial_properties', 'Lunch room', ['Furniture', 'Shelving', 'Bench'], { group: 'OFFICES AND STAFF FACILITIES', app: { key: 'pool_spa' } }], // the form's key for them
    ['public_assets', 'Footpaths and Crossovers', ['Leaf litter', 'Overgrown grass'], { app: { key: 'paving_paths' } }],
    ['public_assets', 'Kerbs and Channel', ['Overgrown grass', 'Parked vehicles'], { group: 'PART A: FRONTAGE' }],
  ]) {
    const buttons = of(property, { title, ...extra });
    assert.deepEqual(named.filter((b) => !buttons.includes(b)), [], `${property}, ${title}`);
    assert.equal(new Set(buttons).size, buttons.length);
  }
  assert.ok(!of('residential_house', { title: 'Fences' }).includes('Water') && !of('commercial_properties', { title: 'Office wall' }).includes('Sarking'));
  // (The one combined answer of old, "Parked cars / trailer / caravan", is three buttons.)
  const obstructions = (fields) => (fields ?? []).flatMap((f) => [...(/obscured|obstruct/i.test(`${f.key} ${f.label}`) ? (f.options ?? []).map((o) => o.label) : []), ...obstructions(f.itemFields)]);
  const surveyed = { residential_house: 8, apartment: 3, commercial_properties: 7 };
  for (const [property, areas] of Object.entries(surveyed)) {
    const forms = new Map();
    for (const t of TEMPLATES.filter((x) => x.inspectionType === 'dilapidation' && x.propertyType === property)) if ((forms.get(t.sectionKey)?.version ?? -1) < t.version) forms.set(t.sectionKey, t);
    const asked = ['driveway', 'paving_paths', 'fences', 'retaining_walls', 'garage_carport_sheds', 'elevations', 'internal_areas', ...(property === 'apartment' ? [] : ['pool_spa'])];
    const lists = asked.map((key) => [key, [...new Set(obstructions(forms.get(key)?.fields))].filter((b) => !/^(?:Not obscured|Other)$| \/ trailer \/ /.test(b))]).filter(([, list]) => list.length);
    assert.ok(lists.length >= areas, `${property}: ${lists.length} areas`);
    for (const [key, list] of lists) {
      const inside = key === 'internal_areas';
      assert.deepEqual(list.filter((b) => !of(property, inside ? { group: 'INTERNAL' } : { app: { key } }).includes(b)), [], `${property}, ${key}`);
    }
  }
  await ui.stop();
});

test('a Commercial report: its parts are the headings of the list, each area named with its floor', async () => {
  const ui = await startApp();
  const inside = (id, group, title, level) => section(id, title, { group, band: 'INTERNAL', ...(level ? { level, levelBelow: true } : {}) });
  const FLOORS = 'WAREHOUSE AND PRODUCTION AREAS - FLOORS';
  const original = { id: 'o1', meta: {}, sections: [
    section('d', 'Driveway'), section('k', 'Kitchen', { group: 'INTERNAL', level: 'Ground Floor' }), inside('w0', FLOORS, 'Warehouse', 'Ground Floor'), inside('w1', FLOORS, 'Warehouse', 'First Floor'),
    inside('r', 'WAREHOUSE ROOF UNDERSIDE AND FRAME', 'WAREHOUSE ROOF UNDERSIDE AND FRAME'), inside('o', 'OFFICES AND STAFF FACILITIES', 'Office', 'Ground Floor'),
  ] };
  const groups = ui.postDilapGroups(original).slice(2, -2);
  assert.deepEqual(groups.map((g) => [g.title, ...g.sections.map((s) => s.title)]), [
    ['EXTERNAL', 'Driveway'], ['INTERNAL · Ground Floor', 'Kitchen'], [FLOORS, 'Warehouse (Ground Floor)', 'Warehouse (First Floor)'],
    ['WAREHOUSE ROOF UNDERSIDE AND FRAME', 'WAREHOUSE ROOF UNDERSIDE AND FRAME'], ['OFFICES AND STAFF FACILITIES', 'Office (Ground Floor)'],
  ]);
  // The screen and the office get the same name.
  assert.equal(groups[2].sections[1].routeParams.title, 'Warehouse (First Floor)');
  await ui.stop();
});

test('Job Information: only a post-dilapidation of public assets has no business name or signage', async () => {
  const ui = await startApp();
  const fields = (property) => TEMPLATES.find((t) => t.inspectionType === 'dilapidation' && t.propertyType === property && t.sectionKey === 'job-info').fields;
  const business = (list) => list.filter((f) => /business/i.test(f.key)).map((f) => f.key);
  assert.deepEqual(business(fields('public_assets')), ['businessName', 'businessSignage']);
  const left = ui.postDilapJobFields(fields('public_assets'), 'public_assets');
  assert.deepEqual([business(left), left.length], [[], fields('public_assets').length - 2]);
  for (const property of ['residential_house', 'apartment', 'commercial_properties']) assert.deepEqual(ui.postDilapJobFields(fields(property), property), fields(property));
  await ui.stop();
});

// ---------------------------------------------------------------- Description and Overview ----------------------------------------

const META = { descriptionOverview: 'A brick house.', scope: 'The scope for inspection is external.', extras: { scopeChanges: 'The rear garage is added\nThe pool is left out', clientConcerns: 'Cracks near the gate' } };

test('a property type the office has put right reaches a job this phone has already', async () => {
  const where = 'Where (street number or side of the road)';
  for (const [jobPropertyType, id] of [['Public Assets', 'public_assets'], ['Residential House', 'residential_house'], [undefined, 'residential_house'], ['Something new', 'residential_house']]) {
    const ui = await openJob(undefined, { jobPropertyType, saved: { 'job-info': { jobNumber: 'V1' } } });
    await ui.openHub();
    assert.equal(ui.draft.getTop().propertyTypeId, id, `${jobPropertyType}`);
    await ui.tap('Job Information');
    assert.equal(ui.pushed.selection.propertyTypeId, id, 'its questions are those of that type');
    await ui.openSection();
    await ui.tap('New observation (not in the original)');
    assert.equal(ui.text().includes(where), id === 'public_assets', 'and so are the words');
    await ui.act(async () => ui.native.appState('background'));
    await ui.sleep(20);
    assert.match(await ui.saved(), new RegExp(`"propertyTypeId":"${id}"`), 'kept on the phone');
    await ui.stop();
  }
});

test('the Description shows the original, then what the office added, and asks about the scope and the limitations', async () => {
  const ui = await openJob({}, { meta: META });
  await ui.openSection('description');
  const words = ui.text();
  const order = ['A brick house.', 'The scope for inspection is external.', '• The rear garage is added', '• The pool is left out', '• Cracks near the gate', 'Is the scope of this inspection the same?', 'Are there any limitations?'].map((t) => words.indexOf(t));
  assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), JSON.stringify(order));
  for (const gone of ['No visible significant change', 'Changed', 'obscured', 'New observation', 'New photos']) assert.ok(!words.includes(gone), gone);
  assert.deepEqual(await ui.missing(), ['Is the scope of this inspection the same?', 'Are there any limitations?']);
  await ui.tap('Different');
  await ui.tap('Yes');
  assert.deepEqual(await ui.missing(), ['What is different about the scope', 'What the limitations are']);
  await ui.type('e.g. The rear garage was added to the inspection', 'No access to unit 4');
  await ui.type('e.g. There was no access to the locked shed', 'Locked shed');
  assert.deepEqual(await ui.missing(), []);
  const { scope, scopeNote, limitations, limitationsNote } = ui.answers('description');
  assert.deepEqual([scope, scopeNote, limitations, limitationsNote], ['different', 'No access to unit 4', 'yes', 'Locked shed']);
  assert.equal(ui.status('description'), 'complete');
  // Changed again: the boxes go, and nothing is missing.
  await ui.tap('Same');
  await ui.tap('No');
  assert.equal(ui.inputs('e.g. There was no access to the locked shed').length, 0);
  assert.equal(ui.status('description'), 'complete');
  await ui.stop();
});

// ---------------------------------------------------------------- Answered on app 1.4.0 ----------------------------------------

test('a section answered on app 1.4.0 stays finished, and is asked the new questions once it is changed here', async () => {
  const old = { baselineSectionId: 's1', obscuredBy: 'Plants', sectionPhotos: ['file:///docs/a.jpg'], paragraphs: { p1: { status: 'no_change' }, p2: { status: 'changed', note: 'Wider' } } };
  const ui = await openJob({}, { meta: META, saved: {
    pd_s1: old, pd_s2: { baselineSectionId: 's2', paragraphs: { p1: { status: 'no_change' }, p2: { status: 'no_change' } } },
    pd_description: { baselineSectionId: 'description', paragraphs: { description: { status: 'changed', note: 'The carport is new' } } },
  } });
  await ui.openSection();
  assert.equal(ui.allPhotos('Photos of this section now').length, 1); // its photos are still in sight
  assert.equal(ui.inputs('Please specify')[0].props.value, 'Plants'); // what was typed stands under "Other"
  assert.deepEqual(await ui.missing(), []);
  assert.deepEqual([ui.status(), ui.answers()], ['complete', old]);
  await ui.tap('Vegetation');
  assert.deepEqual([ui.answers().form, ui.answers().obscuredNow, ui.answers().obscuredBy], [2, ['Vegetation', 'other', '__other__:Plants'], undefined]);
  await ui.openSection('s2');
  assert.deepEqual(await ui.missing(), []);
  await ui.tap('Repaired', ui.paragraphs()[0]);
  assert.deepEqual(await ui.missing(), ['Is the area obscured now?']);
  // The description's own answer is no longer asked for; the comment, which prints, can still be changed.
  await ui.openSection('description');
  assert.deepEqual(await ui.missing(), []);
  await ui.type(undefined, 'The carport is newer');
  assert.deepEqual(await ui.missing(), ['Is the scope of this inspection the same?', 'Are there any limitations?']);
  assert.equal(ui.answers('description').paragraphs.description.note, 'The carport is newer');
  await ui.stop();
});

// ---------------------------------------------------------------- The page ----------------------------------------

test('leaving part-way keeps everything: Back, the phone\'s own back, and going to the background', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('Changed');
  // Every answer is stored as it is given, so there is nothing to ask: the system's own back (it is not caught here) does what Back does.
  assert.equal(ui.native.hardwareBack(), false);
  await ui.act(async () => ui.native.appState('background'));
  await ui.sleep(20);
  assert.match(await ui.saved(), /"status":"changed"/);
  assert.equal(ui.status(), 'partial');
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
  const ui = await openJob({ paragraphs: [paragraph('w', { kind: 'info', text: 'The following observations commenced from the south end.' }), paragraph('p1')] }, { property: 'public_assets' });
  await ui.openSection();
  assert.match(ui.text(), /FROM THE ORIGINAL REPORT · NOTHING TO ANSWERThe following observations commenced from the south end\./);
  assert.equal(ui.text().split('No visible significant change').length - 1, 1); // paragraph 2's
  await ui.tap('No visible significant change');
  await ui.tap('Not obscured');
  assert.equal(ui.status(), 'complete');
  await ui.stop();
});

test("the previous report's notes are not an area: nothing can be in the way of them", async () => {
  const ui = await openJob({ group: 'NOTES', paragraphs: [paragraph('p1')] });
  await ui.openSection();
  assert.ok(!ui.text().includes('obscured'));
  await ui.tap('No visible significant change');
  assert.equal(ui.status(), 'complete');
  await ui.stop();
});

test('a section that is not finished marks its unfinished paragraphs, and Keep going goes to the first', async () => {
  const ui = await openJob();
  await ui.openSection();
  await ui.tap('No visible significant change'); // the last button: paragraph 2
  assert.equal(ui.marks(), 0);
  await ui.tap('Done with this section');
  assert.match(ui.native.lastAlert().message, /^• Paragraph 1: an answer\n• Is the area obscured now\?\n/);
  assert.equal(ui.marks(), 2);
  await ui.answer('Keep going');
  for (let i = 0; i < 6; i++) await ui.sleep(90);
  assert.ok(ui.scrolls > 0);
  assert.deepEqual(ui.went, []);
  await ui.stop();
});

test('a tap on the header folds a card away and opens it again; "Keep going" opens the one it goes to', async () => {
  const ui = await openJob({ paragraphs: [paragraph('p1', { text: 'The fence leans.', photos: [photo('x')] }), paragraph('p2')] });
  await ui.openSection();
  await (await ui.pick(ui.rows()[0])).give('a');
  await ui.tap('Changed', ui.paragraphs()[0]);
  await newDefect(ui, 0);
  await ui.tap('Close PARAGRAPH 1');
  assert.equal(ui.rows().length, 0);
  assert.match(ui.text(), /PARAGRAPH 1Changed · 1 new photo · 1 new defect · The fence leans\./);
  assert.equal(ui.answers().paragraphs.p1.after.x.length, 1);
  await ui.tap('Open PARAGRAPH 1');
  assert.equal(ui.rows().length, 1);
  // Folded away, the defect inside too: the message opens both.
  await ui.tap('Close NEW DEFECT 1');
  await ui.tap('Close PARAGRAPH 1');
  await ui.tap('Done with this section');
  assert.match(ui.native.lastAlert().message, /^• Paragraph 2: an answer\n• Paragraph 1, new defect 1: /);
  ui.native.alerts.pop();
  await ui.tap('No visible significant change', ui.paragraphs()[1]);
  await ui.tap('Done with this section');
  await ui.answer('Keep going');
  for (let i = 0; i < 6; i++) await ui.sleep(90);
  assert.equal(ui.items().length, 1);
  assert.ok(ui.text().includes('Where (room or side of the house)'));
  assert.ok(ui.scrolls > 0);
  await ui.stop();
});

test('many original photos: a link goes past them to the status', async () => {
  const ui = await openJob({ paragraphs: [paragraph('p1', { photos: Array.from({ length: 30 }, (_, i) => photo(`x${i}`)) }), paragraph('p2', { photos: [photo('y')] })] });
  await ui.openSection();
  assert.equal(ui.rows().length, 31);
  await ui.tap('30 original photos · go to the status below them');
  assert.equal(ui.scrolls, 1);
  assert.equal(ui.text().split('go to the status below them').length - 1, 1);
  await ui.stop();
});

// ---------------------------------------------------------------- On the way to the server ----------------------------------------

test('every new photo reaches the server, filed with its own paragraph, and the answers point at it there', async () => {
  const ui = await openJob({ photos: [photo('own')], paragraphs: [paragraph('p1', { photos: [photo('x')] }), paragraph('p2')] });
  ui.native.uploads.length = 0;
  ui.native.puts.length = 0;
  ui.native.online = true;
  const folders = new Map();
  ui.native.handle = (method, url, body) => {
    if (method === 'post' && url === '/inspections/photos') folders.set(body.parts.find((p) => p[0] === 'photo')[1].uri, body.parts.find((p) => p[0] === 'sectionKey')?.[1]);
    return undefined;
  };
  await ui.act(async () => { ui.setCurrentUserId('insp-1'); });
  await ui.openSection();
  await (await ui.pick(ui.rows()[0])).give('general');
  await (await ui.pick(ui.rows()[1])).give('a');
  await ui.addPhoto('Other new photos', 'b');
  await newDefect(ui, 1);
  await ui.addPhoto('Photos of this defect', 'c');
  const local = { general: ui.answers().after.own[0], a: ui.answers().paragraphs.p1.after.x[0], b: ui.answers().paragraphs.p1.photos[0], c: ui.answers().newObservations[0].photos[0] };
  for (let i = 0; i < 100 && !(ui.native.uploads.length === 4 && ui.native.puts.at(-1)?.body.section.pendingPhotos === 0); i++) await ui.sleep(50);
  assert.deepEqual([...ui.native.uploads].sort(), Object.values(local).sort());
  assert.deepEqual(Object.fromEntries(Object.entries(local).map(([name, uri]) => [name, folders.get(uri)])), {
    general: 'pd_s1', a: 'pd_s1:paragraphs:p1', b: 'pd_s1:paragraphs:p1', c: 'pd_s1:newObservations',
  });
  const saved = ui.native.puts.at(-1).body.section.answers;
  for (const [uri] of [saved.after.own, saved.paragraphs.p1.after.x, saved.paragraphs.p1.photos, saved.newObservations[0].photos]) assert.match(uri, /^\/api\/v1\/media\/|^https:\/\/api\.test\/api\/v1\/media\//);
  assert.equal(saved.form, 2);
  await ui.stop();
});
