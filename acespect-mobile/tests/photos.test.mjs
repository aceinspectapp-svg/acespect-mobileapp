import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openElevations } from './load.mjs';

const count = (v) => (v ?? []).length;

// ───── A photo that arrives late keeps everything filled in meanwhile (the table in the pull request) ─────

test('a photo arriving late keeps: a photo added to another field', async () => {
  const ui = await openElevations();
  const first = await ui.pick('Side photos');
  const second = await ui.pick('Roof edge photos');
  await first.give('a');
  await second.give('b');
  const { front } = ui.answers().sides;
  assert.deepEqual([count(front.photos), count(front.roofPhotos)], [1, 1]);
  await ui.stop();
});

test('a photo arriving late keeps: a note typed on the same side', async () => {
  const ui = await openElevations();
  const photo = await ui.pick('Side photos');
  await ui.type('side note', 'cracked render');
  await ui.type('section note', 'wet day');
  await photo.give('a');
  const { sides, note } = ui.answers();
  assert.equal(count(sides.front.photos), 1);
  assert.equal(sides.front.sideNote, 'cracked render');
  assert.equal(note, 'wet day');
  await ui.stop();
});

test('a photo arriving late keeps: a note typed on another side, and goes to the side it was taken on', async () => {
  const ui = await openElevations();
  const photo = await ui.pick('Side photos');
  await ui.tap('left');
  await ui.type('side note', 'left is fine');
  await photo.give('a');
  const { sides } = ui.answers();
  assert.equal(sides.left.sideNote, 'left is fine');
  assert.equal(count(sides.front.photos), 1);
  assert.equal(count(sides.left.photos), 0);
  await ui.stop();
});

test('a photo arriving late keeps: a note typed in the same defect', async () => {
  const ui = await openElevations();
  await ui.tap('Add damage');
  const photo = await ui.pick('Damage photos');
  await ui.type('damage note', '2 mm crack');
  await photo.give('a');
  const [damage] = ui.answers().sides.front.damages;
  assert.equal(damage.notes, '2 mm crack');
  assert.equal(count(damage.photos), 1);
  await ui.stop();
});

test('a photo arriving after the section was closed is still added', async () => {
  const ui = await openElevations();
  await ui.type('section note', 'first');
  const photo = await ui.pick('Section photos');
  await ui.show(null);
  await photo.give('a');
  assert.equal(count(ui.answers().photos), 1);
  assert.equal(ui.answers().note, 'first');
  await ui.stop();
});

test('photos one after the other, and several from the gallery, are all kept in order', async () => {
  const ui = await openElevations();
  await ui.addPhoto('Section photos', 'a');
  await (await ui.pick('Section photos')).give('b', 'c');
  assert.deepEqual(ui.answers().photos.map(ui.getPhotoNumber), [1, 2, 3]);
  await ui.stop();
});

test('the camera stays open: every shot goes in at once, in order, and Done closes it', async () => {
  const ui = await openElevations();
  await ui.addPhoto('Section photos', 'a');
  await (await ui.pick('Section photos', 'camera')).give('b');
  assert.ok(ui.button('Take photo'), 'still open after a shot');
  assert.equal(ui.answers().photos.length, 2, 'the shot is in the question before Done');
  for (const name of ['c', 'd']) {
    ui.act(() => { void ui.button('Take photo').props.onPress(); });
    await ui.sleep(10);
    await ui.act(async () => ui.native.picks.at(-1).give([`file:///cache/${name}.jpg`]));
    await ui.sleep();
  }
  assert.deepEqual(ui.answers().photos.map(ui.getPhotoNumber), [1, 2, 3, 4]);
  assert.ok(ui.answers().photos.every((u) => u.startsWith('file:///docs/')), 'saved with the inspection, not left in the cache');
  assert.ok(ui.answers().photos.every((u) => ui.draft.collectPhotoUris().includes(u)), 'all in the list to upload');
  await ui.tap('Done');
  assert.throws(() => ui.button('Take photo'), 'closed');
  await ui.stop();
});

test('a photo already in the inspection can be added to another question as its own copy', async () => {
  const ui = await openElevations();
  await ui.addPhoto('Section photos', 'a');
  const [first] = ui.answers().photos;
  await ui.tap('Photos from this inspection', ui.photos('Side photos'));
  await ui.tap('Photo 1');
  await ui.tap('Add 1 photo');
  const [copy] = ui.answers().sides.front.photos;
  assert.ok(copy && copy !== first, 'a new file');
  assert.equal(ui.getPhotoNumber(copy), 2, 'with a number of its own');
  assert.deepEqual(ui.answers().photos, [first], 'the first stays where it was');
  await ui.stop();
});

// ───── Removing a photo ─────

test('removing a photo asks first; Keep changes nothing', async () => {
  const ui = await openElevations();
  await ui.addPhoto('Section photos', 'a');
  await ui.tap('Remove photo', ui.photos('Section photos'));
  assert.match(ui.native.lastAlert().title, /Remove photo 1\?/);
  await ui.answer('Keep');
  assert.equal(count(ui.answers().photos), 1);
  await ui.stop();
});

for (const [name, field, read] of [
  ['section', 'Section photos', (a) => a.photos],
  ['element', 'Side photos', (a) => a.sides.front.photos],
  ['damage', 'Damage photos', (a) => a.sides.front.damages[0].photos],
]) {
  test(`removing ${name === 'element' ? 'an' : 'a'} ${name} photo takes it out of the form, the draft, the upload and the phone; numbers carry on`, async () => {
    const ui = await openElevations();
    if (name === 'damage') await ui.tap('Add damage');
    await ui.addPhoto(field, 'a');
    await ui.addPhoto(field, 'b');
    await ui.tap('Save draft'); // the saved section holds the photos too
    const [gone, stays] = read(ui.answers());
    assert.ok(ui.sent().includes(gone));
    await ui.press(ui.buttons('Remove photo', ui.photos(field))[0]);
    await ui.answer('Remove');
    assert.deepEqual(read(ui.answers()), [stays]);
    assert.ok(!ui.sent().includes(gone), 'still in what is submitted');
    assert.ok(!ui.draft.collectPhotoUris().includes(gone), 'still in the list to upload');
    assert.ok(ui.sent().includes(stays));
    assert.ok(!ui.native.files.has(gone), 'its file is still on the phone');
    assert.ok(ui.native.files.has(stays));
    const { draftId } = ui.draft.getTop();
    assert.ok(!JSON.stringify(await ui.loadDraft(draftId)).includes(gone), 'still in the saved draft');
    // The other photo keeps its number, and the removed number is not given out again.
    await ui.addPhoto(field, 'c');
    assert.deepEqual(read(ui.answers()).map(ui.getPhotoNumber), [2, 3]);
    await ui.stop();
  });
}

test('deleting a defect takes its photos off the upload too', async () => {
  const ui = await openElevations();
  await ui.addPhoto('Side photos', 'side');
  await ui.tap('Add damage');
  await ui.addPhoto('Damage photos', 'a');
  const [uri] = ui.answers().sides.front.damages[0].photos;
  await ui.press(ui.iconButton('trash-outline'));
  await ui.tap('Save draft');
  assert.equal(count(ui.answers().sides.front.damages), 0);
  assert.ok(!ui.sent().includes(uri));
  assert.ok(ui.sent().includes(ui.answers().sides.front.photos[0]));
  await ui.stop();
});

// ───── The copy into the app's own storage is waited for ─────

test('the photo is in the form only once its file is saved', async () => {
  const ui = await openElevations();
  let missing = 0;
  const { setAnswers } = ui.draft;
  ui.draft.setAnswers = (key, a) => { for (const u of a.photos ?? []) if (!ui.native.files.has(u)) missing += 1; return setAnswers(key, a); };
  await ui.addPhoto('Section photos', 'a');
  assert.equal(count(ui.answers().photos), 1);
  assert.equal(missing, 0);
  await ui.stop();
});

test('a photo that cannot be saved shows an error and is not added', async () => {
  const ui = await openElevations();
  ui.native.copyFails = true;
  await ui.addPhoto('Section photos', 'a');
  assert.equal(ui.native.lastAlert()?.title, 'Photo not saved');
  assert.equal(count(ui.answers().photos), 0);
  assert.equal(ui.draft.collectPhotoUris().length, 0);
  ui.native.copyFails = false;
  await ui.addPhoto('Section photos', 'b'); // and the field still works
  assert.equal(count(ui.answers().photos), 1);
  await ui.stop();
});

async function markUp(ui) {
  await ui.press(ui.photos('Section photos').findAll((n) => n.type === 'Pressable')[0]);
  const { pan } = ui.photos('Section photos').findAll((n) => n.props.pan)[0].props;
  const e = { nativeEvent: { locationX: 1, locationY: 1 } };
  await ui.act(async () => { pan.onPanResponderGrant(e); });
  await ui.act(async () => { pan.onPanResponderRelease(e); });
  await ui.tap('Save', ui.photos('Section photos'));
  await ui.sleep();
}

test('marking up a photo keeps its number and place, and the original is not uploaded', async () => {
  const ui = await openElevations();
  await ui.addPhoto('Section photos', 'a');
  await ui.addPhoto('Section photos', 'b');
  const [original, other] = ui.answers().photos;
  await markUp(ui);
  const [marked, same] = ui.answers().photos;
  assert.notEqual(marked, original);
  assert.equal(same, other);
  assert.equal(ui.getPhotoNumber(marked), 1);
  assert.ok(ui.native.files.has(marked) && !ui.native.files.has(original));
  assert.ok(!ui.draft.collectPhotoUris().includes(original));
  assert.ok(ui.draft.collectPhotoUris().includes(marked));
  await ui.stop();
});

test('markings that cannot be saved show an error and leave the photo as it was', async () => {
  const ui = await openElevations();
  await ui.addPhoto('Section photos', 'a');
  const before = ui.answers().photos;
  ui.native.copyFails = true;
  await markUp(ui);
  assert.equal(ui.native.lastAlert()?.title, 'Markings not saved');
  assert.deepEqual(ui.answers().photos, before);
  assert.ok(ui.native.files.has(before[0]));
  await ui.stop();
});
