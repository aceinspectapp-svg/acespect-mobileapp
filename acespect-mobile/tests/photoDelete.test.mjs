import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './load.mjs';

// Item 11: a photo deleted on the phone after it was uploaded (#113's delete) is deleted on the server too. Its server link goes with
// every section save and the submit (`deletedPhotos`), so the server takes it out of the report, the downloads and the counts. A photo
// not uploaded yet is only forgotten on the phone. The stand-in server is native.js (`puts`: section saves; `uploads`: photo files).

async function signedIn(before) {
  const ui = await startApp((native) => {
    native.puts.length = 0;
    native.posts.length = 0;
    native.uploads.length = 0;
    native.putFails = null;
    native.uploadFails.clear();
    native.online = true;
    before?.(native);
  });
  await ui.act(async () => { ui.setCurrentUserId('insp-1'); });
  return ui;
}
const saved = (ui, key) => ui.native.puts.filter((p) => p.body.section.key === key);
const until = async (ui, ok, ms = 6000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await ui.sleep(50);
  }
};
function saveSection(ui, key, photos) {
  for (const p of photos) ui.native.files.set(p, 100);
  ui.draft.setAnswers('job-info', { jobNumber: 'V-1' });
  ui.draft.setAnswers(key, { note: 'cracked', photos });
  ui.draft.setSection({ key, name: key, order: 2, status: 'complete', fields: { note: 'cracked' }, photos });
}

test('a photo deleted after it was uploaded: the next saves and the submit tell the server; one not uploaded is not sent at all', async () => {
  const ui = await signedIn((n) => { n.uploadFails.add('file:///p/3.jpg'); });
  saveSection(ui, 'driveway', ['file:///p/1.jpg', 'file:///p/2.jpg', 'file:///p/3.jpg']);
  await until(ui, () => saved(ui, 'driveway').some((p) => p.body.section.pendingPhotos === 1));
  const sent = saved(ui, 'driveway').at(-1).body.section.answers.photos;
  assert.equal(sent.length, 2);
  assert.ok(!saved(ui, 'driveway').some((p) => p.body.section.deletedPhotos), 'nothing deleted yet');

  // The inspector deletes photo 1 (uploaded) and photo 3 (never uploaded).
  await ui.act(async () => { ui.draft.removePhotos(['file:///p/1.jpg', 'file:///p/3.jpg']); });
  assert.deepEqual(ui.draft.getTop().deletedPhotos, [sent[0]], 'only the uploaded one has a server link to delete');
  ui.native.uploadFails.clear();
  ui.draft.setAnswers('driveway', { note: 'cracked, and stained', photos: ['file:///p/2.jpg'] });
  ui.sendNow();
  await until(ui, () => saved(ui, 'driveway').some((p) => p.body.section.deletedPhotos));
  const after = saved(ui, 'driveway').at(-1).body.section;
  assert.deepEqual(after.deletedPhotos, [sent[0]]);
  assert.ok(after.deletedPhotos.every((u) => u.startsWith('/api/v1/media/')), 'never a phone path');
  assert.ok(!ui.native.uploads.includes('file:///p/3.jpg'), 'the photo deleted before it went up is never sent');

  // The submit carries it too (the server deletes it before the inspection goes to review).
  const payload = ui.draft.buildPayload((u) => u);
  assert.ok(payload.sections.every((s) => JSON.stringify(s.deletedPhotos) === JSON.stringify([sent[0]])));
  await ui.stop();
});
