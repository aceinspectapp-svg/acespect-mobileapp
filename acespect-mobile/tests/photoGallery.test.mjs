import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openElevations, startApp } from './load.mjs';

// Item 12: the Photos screen. Every photo of the open inspection by section; tap for full screen (swipe, pinch zoom); delete with a
// confirm. Offline: the photos are the files on this phone; one not sent yet is marked. The stand-in phone is native.js.

const SIZE = { width: 400, height: 600 };

test('zoom maths: pinch zooms about the fingers, never past the photo\'s edges; double-tap in and out; swipe needs a sideways move', async () => {
  const ui = await startApp();
  const { pinchZoom, panZoom, clampZoom, doubleTapZoom, swipeOf, NOT_ZOOMED } = ui;
  // Fingers 100 apart, then 200: twice the size, the point under them stays under them.
  const z = pinchZoom(NOT_ZOOMED, 100, 200, { x: 50, y: 0 }, { x: 50, y: 0 }, SIZE);
  assert.deepEqual(z, { scale: 2, x: -50, y: 0 });
  assert.equal(pinchZoom(NOT_ZOOMED, 100, 50, { x: 0, y: 0 }, { x: 0, y: 0 }, SIZE).scale, 1, 'not smaller than the whole photo');
  assert.equal(pinchZoom(NOT_ZOOMED, 10, 1000, { x: 0, y: 0 }, { x: 0, y: 0 }, SIZE).scale, 5, 'at most 5 times');
  assert.deepEqual(panZoom(z, 1000, 1000, SIZE), { scale: 2, x: 200, y: 300 }, 'dragged no further than its edges');
  assert.deepEqual(clampZoom({ scale: 1, x: 30, y: 30 }, SIZE), { scale: 1, x: 0, y: 0 });
  const tapped = doubleTapZoom(NOT_ZOOMED, { x: 40, y: -20 }, SIZE);
  assert.equal(tapped.scale, 2.5);
  assert.deepEqual(doubleTapZoom(tapped, { x: 0, y: 0 }, SIZE), NOT_ZOOMED);
  assert.equal(swipeOf(-80, 10, 0), 1, 'left: the next photo');
  assert.equal(swipeOf(80, 10, 0), -1, 'right: the previous one');
  assert.equal(swipeOf(-30, 5, 0), 0, 'too short');
  assert.equal(swipeOf(-30, 5, 0.9), 1, 'a quick flick');
  assert.equal(swipeOf(-80, 120, 0), 0, 'more up and down than sideways');
  await ui.stop();
});

/** The Elevations section with photos, another section with one, the phone offline (nothing sent), then the Photos screen. */
async function gallery() {
  const ui = await openElevations((n) => { n.online = false; });
  await ui.addPhoto('Section photos', 'a');
  await ui.addPhoto('Section photos', 'b');
  await ui.addPhoto('Side photos', 'c');
  ui.native.files.set('file:///docs/drive-1.jpg', 100);
  ui.draft.setAnswers('driveway', { photos: ['file:///docs/drive-1.jpg'] });
  ui.went = [];
  await ui.show(ui.React.createElement(ui.PhotoGalleryScreen, { route: { params: {} }, navigation: { goBack: () => ui.went.push('back'), navigate() {} } }));
  ui.tiles = () => ui.find((n) => n.props.testID === 'gallery-section-elevations').findAll((n) => n.type === 'Pressable' && n.props.accessibilityRole === 'imagebutton');
  return ui;
}

test('every photo, by section in the sections list order, numbered; none sent yet, so each is marked', async () => {
  const ui = await gallery();
  const elevations = ui.draft.getAnswers('elevations');
  const uris = [...elevations.photos, ...elevations.sides.front.photos];
  assert.equal(uris.length, 3);
  const text = ui.text();
  assert.ok(text.indexOf('DRIVEWAY') < text.indexOf('ELEVATIONS'), 'in the order of the sections list');
  assert.match(text, /ELEVATIONS \(FRONT\/LEFT\/REAR\/RIGHT\) · 3/);
  assert.match(text, /4 photos · 4 not sent yet/);
  assert.equal(ui.tiles().length, 3);
  assert.deepEqual(ui.tiles().map((t) => t.props.accessibilityLabel.split(',')[0]), ['Photo 1', 'Photo 2', 'Photo 3']);
  assert.equal(ui.find((n) => n.props.testID === 'gallery-section-elevations').findAll((n) => n.props.testID === 'not-sent' && typeof n.type === 'string').length, 3);
  await ui.stop();
});

test('full screen: tap a photo; next and previous by button and by swipe; pinch zooms, and a zoomed photo does not swipe away', async () => {
  const ui = await gallery();
  await ui.press(ui.tiles()[0]);
  assert.match(ui.text(), /Photo 1 · Elevations \(Front/);
  assert.match(ui.text(), /2 of 4 · Not sent yet/);
  await ui.tap('Next photo');
  assert.match(ui.text(), /3 of 4/);
  const stage = () => ui.find((n) => n.type === 'View' && n.props.pan).props.pan;
  const touch = (...pts) => ({ nativeEvent: { touches: pts.map(([x, y]) => ({ pageX: x, pageY: y })), pageX: pts[0]?.[0], pageY: pts[0]?.[1] } });
  const swipe = async (dx) => ui.act(async () => {
    stage().onPanResponderGrant(touch([200, 400]), { dx: 0, dy: 0 });
    stage().onPanResponderMove(touch([200 + dx, 400]), { dx, dy: 0, vx: 0 });
    stage().onPanResponderRelease(touch(), { dx, dy: 0, vx: 0 });
  });
  await swipe(-100);
  assert.match(ui.text(), /4 of 4/, 'swiped left: the next photo');
  await swipe(100);
  await swipe(100);
  assert.match(ui.text(), /2 of 4/, 'swiped right twice: back two');
  // Pinch out: zoomed. Then a one-finger drag moves the photo, it does not change it.
  await ui.act(async () => {
    stage().onPanResponderGrant(touch([150, 400], [250, 400]), { dx: 0, dy: 0 });
    stage().onPanResponderMove(touch([100, 400], [300, 400]), { dx: 0, dy: 0 });
    stage().onPanResponderRelease(touch(), { dx: 0, dy: 0, vx: 0 });
  });
  assert.match(ui.text(), /Double-tap to see the whole photo/);
  await swipe(-100);
  assert.match(ui.text(), /2 of 4/, 'a zoomed photo is dragged, not swiped away');
  await ui.tap('Close photo');
  assert.ok(!ui.text().includes('of 4'));
  await ui.stop();
});

test('delete asks first; then the photo is gone from the answers, the draft, the phone and the screen, and the next one is shown', async () => {
  const ui = await gallery();
  const [first, second] = ui.draft.getAnswers('elevations').photos;
  await ui.press(ui.tiles()[0]);
  await ui.tap('Delete photo');
  assert.match(ui.native.lastAlert().title, /^Delete photo 1\?$/);
  assert.match(ui.native.lastAlert().message, /never sent/);
  await ui.answer('Keep');
  assert.equal(ui.draft.getAnswers('elevations').photos.length, 2, 'kept');

  await ui.tap('Delete photo');
  await ui.answer('Delete');
  assert.deepEqual(ui.draft.getAnswers('elevations').photos, [second]);
  assert.ok(!ui.draft.buildPayload((u) => u).sections.some((s) => JSON.stringify(s).includes(first)), 'not sent with the inspection');
  assert.match(ui.text(), /Photo 2 · Elevations \(Front/, 'the next photo is shown');
  assert.match(ui.text(), /2 of 3/);
  await ui.sleep(50);
  assert.ok(!ui.native.files.has(first), 'its file is deleted from the phone');
  await ui.tap('Close photo');
  assert.equal(ui.tiles().length, 2);
  assert.match(ui.text(), /3 photos/);
  await ui.stop();
});

test('an uploaded photo deleted here is deleted on the server too (item 11): its link goes with the next save', async () => {
  const ui = await openElevations((n) => { n.online = true; n.puts.length = 0; n.uploads.length = 0; n.uploadFails.clear(); n.putFails = null; });
  ui.native.files.set('file:///docs/drive-1.jpg', 100);
  ui.native.files.set('file:///docs/drive-2.jpg', 100);
  await ui.act(async () => { ui.setCurrentUserId('insp-1'); }); // signed in: saves go to the server
  ui.draft.setAnswers('job-info', { jobNumber: 'V-1' });
  ui.draft.setAnswers('driveway', { note: 'cracked', photos: ['file:///docs/drive-1.jpg', 'file:///docs/drive-2.jpg'] });
  ui.draft.setSection({ key: 'driveway', name: 'Driveway', order: 2, status: 'complete', fields: { note: 'cracked' }, photos: ['file:///docs/drive-1.jpg', 'file:///docs/drive-2.jpg'] });
  const saves = () => ui.native.puts.filter((p) => p.body.section.key === 'driveway');
  const until = async (ok) => { const end = Date.now() + 6000; while (!ok()) { if (Date.now() > end) throw new Error('timed out'); await ui.sleep(50); } };
  await until(() => saves().some((p) => p.body.section.answers?.photos?.length === 2 && p.body.section.answers.photos.every((u) => u.startsWith('/api/v1/media/'))));
  const [first, second] = saves().at(-1).body.section.answers.photos;

  await ui.show(ui.React.createElement(ui.PhotoGalleryScreen, { route: { params: {} }, navigation: { goBack() {}, navigate() {} } }));
  const tiles = () => ui.find((n) => n.props.testID === 'gallery-section-driveway').findAll((n) => n.type === 'Pressable' && n.props.accessibilityRole === 'imagebutton');
  assert.equal(tiles().length, 2);
  assert.equal(ui.find((n) => n.props.testID === 'gallery-section-driveway').findAll((n) => n.props.testID === 'not-sent' && typeof n.type === 'string').length, 0, 'both sent: not marked');
  await ui.press(tiles()[0]);
  await ui.tap('Delete photo');
  assert.match(ui.native.lastAlert().message, /office copy is deleted too/);
  await ui.answer('Delete');
  assert.deepEqual(ui.draft.getTop().deletedPhotos, [first], 'recorded for the server');
  ui.sendNow();
  await until(() => saves().some((p) => p.body.section.deletedPhotos));
  const after = saves().at(-1).body.section;
  assert.deepEqual(after.deletedPhotos, [first], 'the server is told to delete it');
  assert.deepEqual(after.answers.photos, [second]);
  assert.ok(ui.draft.buildPayload((u) => u).sections.every((s) => JSON.stringify(s.deletedPhotos) === JSON.stringify([first])), 'and with the submit');
  await ui.stop();
});

test('the sections list opens the Photos screen', async () => {
  const ui = await startApp();
  const went = [];
  await ui.show(ui.React.createElement(ui.InspectionSectionsScreen, { route: { params: {} }, navigation: { navigate: (to) => went.push(to), push() {}, goBack() {}, popToTop() {} } }));
  await ui.tap('Photos');
  assert.deepEqual(went, ['PhotoGallery']);
  await ui.stop();
});

test('withoutPhotoFiles and gallerySections', async () => {
  const ui = await startApp();
  const tree = { photos: ['file:///a', 'file:///b'], sides: { front: { photos: ['file:///a'] } }, note: 'file:///a' };
  assert.deepEqual(ui.withoutPhotoFiles(tree, new Set(['file:///a'])), { photos: ['file:///b'], sides: { front: { photos: [] } }, note: 'file:///a' });
  assert.equal(ui.withoutPhotoFiles(tree, new Set(['file:///z'])), tree);
  const s = ui.gallerySections([{ key: 'z', uris: ['file:///1'] }, { key: 'roof', uris: ['file:///2', 'file:///1'] }, { key: 'empty', uris: [] }], ['roof', 'z'], (k) => k.toUpperCase());
  assert.deepEqual(s, [{ key: 'roof', name: 'ROOF', photos: ['file:///2'] }, { key: 'z', name: 'Z', photos: ['file:///1'] }]);
  await ui.stop();
});
