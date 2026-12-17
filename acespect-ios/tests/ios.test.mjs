import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openElevations, startApp } from './load.mjs';

test('the Android-only photo recovery does nothing here: no note is kept, and a start recovers nothing', async () => {
  const ui = await openElevations();
  await ui.type('side note', 'typed');
  const photo = await ui.pick('Side photos', 'library');
  const { draftId } = ui.draft.getTop();
  assert.ok(![...ui.native.storage.keys()].some((k) => k.includes('photo-capture')));
  // The inspection is saved before the gallery opens, so nothing typed is lost if the app is closed meanwhile.
  assert.match(JSON.stringify(await ui.loadDraft(draftId)), /typed/);
  await photo.give('a');
  assert.equal(ui.answers().sides.front.photos.length, 1);
  await ui.stop();
  const again = await startApp((native) => { native.pending = native.result(['file:///cache/x.jpg']); });
  await again.sleep(60);
  assert.equal(again.native.alerts.length, 0);
  assert.ok(again.native.pending, 'it was asked for');
  await again.stop();
});
