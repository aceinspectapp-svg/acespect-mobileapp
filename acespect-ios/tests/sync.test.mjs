import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openElevations, startApp } from './load.mjs';

// Sync reliability (Stage A) and owner tagging / sign-out (Stage B). The server is the stand-in in native.js: `puts` are the background
// saves it received, `uploads` the photo files, `putFails` / `uploadFails` / `network()` make it unreachable.

const PENDING_KEY = 'offline:livesync:pending:v1';

/** A fresh app with inspector `user` signed in and the stand-in server reachable. */
async function signedIn(user = 'insp-1', before) {
  const ui = await startApp((native) => {
    native.puts.length = 0;
    native.posts.length = 0;
    native.uploads.length = 0;
    native.putFails = null;
    native.uploadFails.clear();
    native.online = true;
    before?.(native);
  });
  await ui.act(async () => { ui.setCurrentUserId(user); });
  return ui;
}

const saved = (ui, key) => ui.native.puts.filter((p) => p.body.section.key === key);
/** Saves one section of the open draft, with these photo files in its answers. */
function saveSection(ui, key, photos = [], extra = {}) {
  for (const p of photos) ui.native.files.set(p, 100);
  ui.draft.setAnswers('job-info', { jobNumber: 'V-1' });
  ui.draft.setAnswers(key, { note: extra.note ?? 'cracked', photos });
  ui.draft.setSection({ key, name: key, order: 2, status: 'complete', fields: { note: extra.note ?? 'cracked' } });
}
const until = async (ui, ok, ms = 4000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error('timed out');
    await ui.sleep(50);
  }
};

test('a section not yet sent when the app is closed is sent at the next start', async () => {
  const first = await signedIn('insp-1', (n) => { n.putFails = () => ({}); }); // no connection
  saveSection(first, 'driveway');
  await first.draft.flush();
  await first.sleep(1700);
  const { draftId } = first.draft.getTop();
  assert.deepEqual(JSON.parse(first.native.storage.get(PENDING_KEY)), { [draftId]: ['driveway'] });
  await first.stop();

  // The app is started again (nothing in memory; the phone's storage and files as they were) with the connection back.
  const again = await signedIn('insp-1', (n) => { n.storage = new Map(first.native.storage); n.files = new Map(first.native.files); });
  await until(again, () => saved(again, 'driveway').length > 0);
  assert.equal(saved(again, 'driveway')[0].url, `/inspections/${draftId}/sync`);
  assert.equal(saved(again, 'driveway')[0].body.ownerId, 'insp-1');
  await until(again, () => !again.native.storage.get(PENDING_KEY)?.includes(draftId));
  await again.stop();
});

test('text goes before photos: a photo that keeps failing never holds up the text', async () => {
  const ui = await signedIn('insp-1', (n) => { n.uploadFails.add('file:///p/1.jpg'); n.uploadFails.add('file:///p/2.jpg'); });
  saveSection(ui, 'driveway', ['file:///p/1.jpg', 'file:///p/2.jpg']);
  saveSection(ui, 'fences', [], { note: 'leaning' });
  await until(ui, () => saved(ui, 'fences').length > 0 && saved(ui, 'driveway').length > 0);
  const first = saved(ui, 'driveway')[0].body.section;
  assert.equal(first.pendingPhotos, 2, 'says how many photos are still to come');
  assert.ok(!JSON.stringify(first).includes('file:'), 'never sends a phone path');
  assert.equal(first.fields.note, 'cracked');
  // Photo 1 goes up, photo 2 still fails: the section stays waiting, with its text and photo 1 on the server.
  ui.native.uploadFails.delete('file:///p/1.jpg');
  ui.sendNow();
  await until(ui, () => saved(ui, 'driveway').some((p) => p.body.section.pendingPhotos === 1));
  assert.equal(saved(ui, 'driveway').at(-1).body.section.answers.photos.length, 1);
  assert.ok(saved(ui, 'driveway').every((p) => p.body.section.pendingPhotos > 0));
  assert.equal(ui.getLiveSyncStatus().state, 'waiting');

  // It works again: the photos go up, then the section once more with all of them.
  ui.native.uploadFails.clear();
  ui.sendNow();
  await until(ui, () => saved(ui, 'driveway').some((p) => p.body.section.pendingPhotos === 0));
  const last = saved(ui, 'driveway').at(-1).body.section;
  assert.equal(last.answers.photos.length, 2);
  assert.ok(last.answers.photos.every((u) => u.startsWith('/api/v1/media/')));
  await ui.stop();
});

test('every unfinished inspection is sent, not only the open one', async () => {
  const ui = await signedIn('insp-1', (n) => { n.putFails = () => ({}); });
  saveSection(ui, 'driveway');
  const first = ui.draft.getTop().draftId;
  await ui.draft.flush();
  await ui.act(async () => ui.draft.startNew()); // a second inspection: the first stays on the list, still unsent
  await ui.sleep(50);
  assert.deepEqual(await ui.unsentSections(), { [first]: 1 });
  ui.native.putFails = null;
  ui.sendNow();
  await until(ui, () => ui.native.puts.some((p) => p.url === `/inspections/${first}/sync`));
  await ui.stop();
});

test('the connection coming back sends at once, without waiting for the next retry', async () => {
  const ui = await signedIn();
  await ui.act(async () => { await ui.initSyncManager(); });
  ui.native.network(false);
  saveSection(ui, 'driveway');
  await ui.sleep(1700); // tried, failed: the next retry would be in 10 s
  assert.equal(saved(ui, 'driveway').length, 0);
  ui.native.network(true);
  await until(ui, () => saved(ui, 'driveway').length > 0, 2000);
  await ui.stop();
});

test('going to the background sends at once', async () => {
  const ui = await signedIn();
  saveSection(ui, 'driveway');
  await ui.act(async () => ui.native.appState('background'));
  await until(ui, () => saved(ui, 'driveway').length > 0, 1000); // well before the usual 1.5 s wait
  await ui.stop();
});

test("another inspector's drafts are neither listed nor sent, and the server is told whose a save is", async () => {
  const ui = await signedIn('insp-1', (n) => { n.putFails = () => ({}); });
  saveSection(ui, 'driveway');
  const a = ui.draft.getTop().draftId;
  await ui.draft.flush();
  assert.deepEqual((await ui.listDrafts()).map((d) => d.draftId), [a]);

  // insp-1 signs out and insp-2 signs in: the form starts empty, and insp-1's draft is not theirs to see or send.
  await ui.act(async () => { ui.setCurrentUserId(null); });
  await ui.act(async () => { ui.setCurrentUserId('insp-2'); });
  assert.notEqual(ui.draft.getTop().draftId, a);
  assert.equal(ui.draft.getTop().ownerId, 'insp-2');
  assert.deepEqual(await ui.listDrafts(), []);
  ui.native.putFails = null;
  ui.sendNow();
  await ui.sleep(300);
  assert.equal(ui.native.puts.length, 0);

  // insp-1 again: theirs is listed and sent.
  await ui.act(async () => { ui.setCurrentUserId('insp-1'); });
  assert.deepEqual((await ui.listDrafts()).map((d) => d.draftId), [a]);
  await until(ui, () => saved(ui, 'driveway').length > 0);
  assert.equal(saved(ui, 'driveway')[0].body.ownerId, 'insp-1');
  await ui.stop();
});

test('queued inspections and discards are sent only for their own inspector', async () => {
  const ui = await signedIn('insp-1', (n) => { n.storage.delete('offline:sync:queue'); n.storage.delete('offline:drafts:discards:v1'); });
  await ui.act(async () => { await ui.initSyncManager(); });
  await ui.queueServerDiscard('11111111-1111-4111-8111-111111111111');
  await ui.act(async () => { ui.setCurrentUserId('insp-2'); });
  assert.deepEqual(await ui.pendingServerDiscards(), []);
  await ui.processServerDiscards();
  assert.equal(ui.native.posts.filter((p) => p.url.endsWith('/discard')).length, 0);
  await ui.act(async () => { ui.setCurrentUserId('insp-1'); });
  await ui.processServerDiscards();
  const sent = ui.native.posts.filter((p) => p.url.endsWith('/discard'));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.ownerId, 'insp-1');
  await ui.stop();
});

test('drafts from before tagging belong to the first inspector signed in', async () => {
  const ui = await startApp();
  const id = '22222222-2222-4222-8222-222222222222';
  await ui.saveDraft({ top: { draftId: id, inspectionType: 'Dilapidation', propertyType: 'Residential House' }, sections: { driveway: { key: 'driveway', name: 'Driveway', order: 1 } }, photos: {}, answers: {}, templates: {} });
  assert.equal((await ui.loadDraft(id)).top.ownerId, undefined);
  assert.equal(await ui.claimUntaggedDrafts('insp-9'), 1);
  assert.equal((await ui.loadDraft(id)).top.ownerId, 'insp-9');
  assert.equal(await ui.claimUntaggedDrafts('insp-8'), 0); // already someone's
  await ui.act(async () => { ui.setCurrentUserId('insp-9'); });
  assert.ok((await ui.listDrafts()).some((d) => d.draftId === id));
  await ui.stop();
});

test('before signing out: what is not sent is counted, and with no connection that is said at once', async () => {
  const ui = await signedIn('insp-1', (n) => { n.putFails = () => ({}); n.uploadFails.add('file:///q/1.jpg'); n.uploadFails.add('file:///q/2.jpg'); });
  saveSection(ui, 'driveway', ['file:///q/1.jpg', 'file:///q/2.jpg']);
  await ui.draft.flush();
  await ui.sleep(1700);
  ui.native.network(false);
  const start = Date.now();
  const left = await ui.sendEverything(30_000);
  assert.ok(Date.now() - start < 1000);
  assert.equal(left.offline, true);
  assert.equal(left.sections, 1);
  assert.equal(left.photos, 2);
  assert.equal(ui.describeUnsent(left), '1 section and 2 photos');

  // Online: it is all sent, and nothing is left.
  ui.native.network(true);
  ui.native.putFails = null;
  ui.native.uploadFails.clear();
  const after = await ui.sendEverything(10_000);
  assert.deepEqual({ ...after }, { sections: 0, photos: 0, submissions: 0, discards: 0 });
  assert.ok(saved(ui, 'driveway').some((p) => p.body.section.pendingPhotos === 0));
  await ui.stop();
});

test('the unfinished list says what is not sent yet', async () => {
  const ui = await signedIn('insp-1', (n) => { n.putFails = () => ({}); n.uploadFails.add('file:///r/1.jpg'); });
  saveSection(ui, 'driveway', ['file:///r/1.jpg']);
  await ui.draft.flush();
  await ui.sleep(1700);
  await ui.act(async () => ui.draft.startNew());
  await ui.show(ui.React.createElement(ui.UnfinishedInspections, { onResume() {} }));
  await ui.sleep(100);
  assert.match(ui.text(), /Not sent yet: 1 section, 1 photo/);
  await ui.stop();
});

test('an inspection downloaded onto the phone (returned, assigned) is the signed-in inspector\'s, and is sent while open', async () => {
  const ui = await signedIn('insp-1');
  const id = '44444444-4444-4444-8444-444444444444';
  await ui.act(async () => ui.draft.hydrateFromSnapshot({ top: { draftId: id, inspectionType: 'Dilapidation', propertyType: 'Residential House', returned: { reason: 'fix', returnedAt: '2026-12-15', returnedBy: null, revisions: [] } }, sections: {}, photos: {}, answers: {}, templates: {} }));
  assert.equal(ui.draft.getTop().ownerId, 'insp-1');
  saveSection(ui, 'driveway');
  await until(ui, () => saved(ui, 'driveway').some((p) => p.url === `/inspections/${id}/sync`));
  await ui.stop();
});

test('photos from the in-app camera and reused from this inspection go through the same saved queue, tagged with their inspector', async () => {
  // No connection while they are taken, and the app is closed before it comes back.
  const first = await openElevations((n) => { n.puts.length = 0; n.uploads.length = 0; n.online = false; });
  await first.act(async () => { first.setCurrentUserId('insp-1'); });
  first.draft.setAnswers('job-info', { jobNumber: 'V-1' });
  await (await first.pick('Section photos', 'camera')).give('shot');
  await first.tap('Done');
  await first.tap('Photos from this inspection', first.photos('Side photos'));
  await first.tap('Photo 1');
  await first.tap('Add 1 photo');
  const [shot] = first.answers().photos;
  const [copy] = first.answers().sides.front.photos;
  assert.ok(shot && copy && shot !== copy);
  first.draft.setSection({ key: 'elevations', name: 'Elevations', order: 2, status: 'complete', fields: {} });
  await first.draft.flush();
  await first.sleep(1700);
  const { draftId } = first.draft.getTop();
  assert.equal(first.draft.getTop().ownerId, 'insp-1');
  assert.deepEqual(JSON.parse(first.native.storage.get(PENDING_KEY)), { [draftId]: ['elevations'] }, 'waiting in the saved queue');
  assert.equal(first.native.uploads.length, 0);
  await first.stop();

  // Started again with the connection back: both photos go up, then the section, under its inspector.
  const again = await signedIn('insp-1', (n) => { n.storage = new Map(first.native.storage); n.files = new Map(first.native.files); });
  await until(again, () => saved(again, 'elevations').some((p) => p.body.pendingPhotos === 0 || p.body.pendingPhotos === undefined) && again.native.uploads.length === 2, 8000);
  assert.deepEqual(new Set(again.native.uploads), new Set([shot, copy]));
  const last = saved(again, 'elevations').at(-1).body;
  assert.equal(last.ownerId, 'insp-1');
  assert.ok(!JSON.stringify(last.section).includes('file:'), 'sent with the server addresses of both photos');
  await again.stop();
});

test("a camera photo in another inspector's draft is not sent while someone else is signed in", async () => {
  const ui = await openElevations((n) => { n.puts.length = 0; n.uploads.length = 0; n.online = true; });
  await ui.act(async () => { ui.setCurrentUserId('insp-1'); });
  ui.draft.setAnswers('job-info', { jobNumber: 'V-1' });
  await ui.act(async () => { ui.setCurrentUserId('insp-2'); });
  ui.draft.setTop({ ownerId: 'insp-1' });
  await (await ui.pick('Section photos', 'camera')).give('shot');
  await ui.tap('Done');
  ui.draft.setSection({ key: 'elevations', name: 'Elevations', order: 2, status: 'complete', fields: {} });
  await ui.sleep(1800);
  assert.equal(saved(ui, 'elevations').length, 0);
  assert.equal(ui.native.uploads.length, 0);
  await ui.stop();
});
