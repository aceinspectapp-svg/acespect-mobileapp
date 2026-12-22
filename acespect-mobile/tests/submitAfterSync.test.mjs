import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './load.mjs';

// Submit only after everything is on the server (services/submitAfterSync.ts), driven through the real Report Summary screen. The server is
// the stand-in in native.js: `puts` are the background saves it received, `uploads` the photo files, `posts` the submits and audit batches.

const WAITING_KEY = 'offline:submitaftersync:v1';
const PENDING_KEY = 'offline:livesync:pending:v1';

/** A fresh app with an inspector signed in. `log` lists what reached the server, in order. */
async function signedIn(before) {
  const ui = await startApp((native) => {
    native.puts.length = 0;
    native.posts.length = 0;
    native.uploads.length = 0;
    native.alerts.length = 0;
    native.putFails = null;
    native.uploadFails.clear();
    native.online = true;
    native.log = [];
    native.handle = (method, url, body) => {
      if (method === 'put') native.log.push(`save ${body.section.key} (${body.section.pendingPhotos} photos to come)`);
      if (method === 'post' && url === '/inspections/submit') {
        native.log.push('submit');
        return { inspectionId: body.id, receipt: body.expected };
      }
      return undefined;
    };
    before?.(native);
  });
  await ui.act(async () => { ui.setCurrentUserId('insp-1'); });
  return ui;
}

/** One section of the open inspection saved on the phone, with these photo files. */
function saveSection(ui, key, photos = []) {
  for (const p of photos) ui.native.files.set(p, 100);
  ui.draft.setTop({ inspectionTypeId: 'dilapidation', propertyTypeId: 'residential_house' });
  ui.draft.setAnswers('job-info', { jobNumber: 'V-7', inspectionAddress: '1 Test St', clientName: 'Client' });
  ui.draft.setAnswers(key, { note: 'cracked', photos });
  ui.draft.setSection({ key, name: key, order: 2, status: 'complete', fields: { note: 'cracked' } });
}

const until = async (ui, ok, ms = 6000) => {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error('timed out');
    await ui.sleep(50);
  }
};

/** The Report Summary screen, declaration confirmed and signed. */
async function summary(ui) {
  ui.went = [];
  const navigation = { goBack: () => ui.went.push('back'), popToTop: () => ui.went.push('home'), navigate: () => undefined };
  await ui.show(ui.React.createElement(ui.ReportSummaryScreen, { navigation, route: { params: { completed: {} } } }));
  await ui.tap('I Confirm');
  const pad = ui.find((n) => n.type === 'View' && n.props.pan);
  await ui.act(async () => pad.props.pan.onPanResponderGrant({ nativeEvent: { locationX: 1, locationY: 1 } }));
  await ui.sleep();
}
const submit = (ui) => ui.act(async () => { void ui.button('Save to Dashboard').props.onPress(); });
const alertTitled = (ui, title) => ui.native.alerts.find((a) => a.title === title);
/** Presses a button of the alert with this title (alerts may stack). */
async function answer(ui, title, text) {
  await until(ui, () => !!alertTitled(ui, title));
  const a = alertTitled(ui, title);
  ui.native.alerts.splice(ui.native.alerts.indexOf(a), 1);
  await ui.act(async () => a.buttons.find((b) => b.text === text).onPress?.());
  await ui.sleep();
}
/** The phone's audit events, as they reach the server. */
async function events(ui) {
  await ui.act(async () => { await ui.flushEvents(); });
  return ui.native.posts.filter((p) => p.url === '/audit/client-events').flatMap((p) => p.body.events).map((e) => e.action);
}
const submits = (ui) => ui.native.log.filter((l) => l === 'submit').length;

test('nothing unsent: Submit sends at once, without asking', async () => {
  const ui = await signedIn();
  saveSection(ui, 'driveway', ['file:///p/a.jpg']);
  await ui.draft.flush();
  ui.sendNow();
  await until(ui, async () => (await ui.unsentOf(ui.draft.getTop().draftId)).sections === 0);
  await summary(ui);
  await submit(ui);
  await until(ui, () => submits(ui) === 1);
  assert.equal(alertTitled(ui, 'Not everything has been sent yet'), undefined);
  assert.ok(!(await events(ui)).includes('submit.blocked_unsynced'));
  await ui.stop();
});

test('unsent and online: asks, sends every section and photo first, and submits only after the server has confirmed them', async () => {
  // The photos could not be sent while the inspector worked: the section is on the server with 2 photos still to come.
  const ui = await signedIn((n) => { n.uploadFails.add('file:///p/1.jpg'); n.uploadFails.add('file:///p/2.jpg'); });
  saveSection(ui, 'driveway', ['file:///p/1.jpg', 'file:///p/2.jpg']);
  await ui.draft.flush();
  await until(ui, () => ui.native.log.includes('save driveway (2 photos to come)'));
  ui.native.uploadFails.clear();

  await summary(ui);
  await submit(ui);
  await until(ui, () => !!alertTitled(ui, 'Not everything has been sent yet'));
  assert.equal(alertTitled(ui, 'Not everything has been sent yet').message, "Not everything has been sent yet: 1 section, 2 photos. Submit will happen automatically once they're sent.");
  assert.deepEqual(alertTitled(ui, 'Not everything has been sent yet').buttons.map((b) => b.text), ['Cancel', 'Sync and submit']);
  assert.equal(submits(ui), 0, 'nothing submitted while the question is open');

  await answer(ui, 'Not everything has been sent yet', 'Sync and submit');
  await until(ui, () => submits(ui) === 1);
  // The photos went up, then the section with both, and only then the submit.
  assert.deepEqual(ui.native.uploads.sort(), ['file:///p/1.jpg', 'file:///p/2.jpg']);
  const log = ui.native.log;
  assert.ok(log.indexOf('save driveway (0 photos to come)') >= 0 && log.indexOf('save driveway (0 photos to come)') < log.indexOf('submit'), log.join(' | '));
  const sent = ui.native.posts.find((p) => p.url === '/inspections/submit').body;
  assert.ok(!JSON.stringify(sent.sections).includes('file:'), 'the submit points at the server copies of the photos');
  await until(ui, () => !!alertTitled(ui, 'Sent ✓'));
  assert.ok((await events(ui)).includes('submit.blocked_unsynced'));
  assert.ok((await events(ui)).includes('submit.after_sync_done'));
  await ui.stop();
});

test('unsent and offline: the submit waits on the phone, survives a restart, and goes once the sync has finished', async () => {
  const first = await signedIn((n) => { n.online = false; });
  saveSection(first, 'driveway', ['file:///p/9.jpg']);
  await first.draft.flush();
  const { draftId } = first.draft.getTop();
  await summary(first);
  await submit(first);
  await answer(first, 'Not everything has been sent yet', 'Sync and submit');
  await until(first, () => !!alertTitled(first, 'Waiting for connection – will submit after sync'));
  assert.match(alertTitled(first, 'Waiting for connection – will submit after sync').message, /1 section, 1 photo of this inspection are not on the server yet/);
  assert.equal(submits(first), 0);
  const kept = JSON.parse(first.native.storage.get(WAITING_KEY));
  assert.equal(kept.length, 1);
  assert.equal(kept[0].draftId, draftId);
  assert.ok((await first.listDrafts()).some((d) => d.draftId === draftId), 'still on the phone, so its sections can be sent');
  assert.ok((await events(first)).includes('submit.queued_after_sync'));
  // The list says what will happen.
  await first.show(first.React.createElement(first.UnfinishedInspections, { onResume: () => undefined }));
  await first.sleep(100);
  assert.match(first.text(), /Waiting for connection – will submit after sync/);
  await first.stop();

  // The app is closed and opened again later, back online: the sync runs, then the submit, by themselves.
  const again = await signedIn((n) => { n.storage = new Map(first.native.storage); n.files = new Map(first.native.files); });
  await until(again, () => submits(again) === 1, 10000);
  const log = again.native.log;
  assert.ok(log.indexOf('save driveway (0 photos to come)') < log.indexOf('submit'), log.join(' | '));
  assert.deepEqual(again.native.uploads, ['file:///p/9.jpg']);
  await until(again, async () => !(await again.listDrafts()).some((d) => d.draftId === draftId));
  assert.equal(JSON.parse(again.native.storage.get(WAITING_KEY)).length, 0);
  assert.ok(!again.native.storage.get(PENDING_KEY)?.includes(draftId));
  assert.ok((await events(again)).includes('submit.after_sync_done'));
  await again.stop();
});

test('an item that cannot be sent: nothing is submitted, and Retry sends it once it works', async () => {
  const ui = await signedIn((n) => { n.uploadFails.add('file:///p/bad.jpg'); });
  saveSection(ui, 'driveway', ['file:///p/bad.jpg']);
  await ui.draft.flush();
  await until(ui, () => ui.native.log.includes('save driveway (1 photos to come)'));
  await summary(ui);
  await submit(ui);
  await answer(ui, 'Not everything has been sent yet', 'Sync and submit');
  await until(ui, () => ui.native.alerts.some((a) => /^Not submitted – \d+ items? could not be sent$/.test(a.title)));
  const failed = ui.native.alerts.find((a) => /^Not submitted/.test(a.title));
  assert.equal(failed.title, 'Not submitted – 2 items could not be sent');
  assert.deepEqual(failed.buttons.map((b) => b.text), ['Cancel', 'Retry']);
  assert.equal(submits(ui), 0, 'not submitted');
  assert.equal((await events(ui)).filter((e) => e === 'submit.blocked_unsynced').length, 2, 'held, then failed');

  ui.native.uploadFails.clear();
  await answer(ui, failed.title, 'Retry');
  await until(ui, () => submits(ui) === 1);
  assert.ok(ui.native.log.indexOf('save driveway (0 photos to come)') < ui.native.log.indexOf('submit'));
  await ui.stop();
});

test('already sent for review (409 NOT_A_DRAFT): the copy is kept read-only with what it never sent, and Discard warns first', async () => {
  const ui = await signedIn((n) => { n.putFails = () => ({ status: 409, code: 'NOT_A_DRAFT', message: 'This inspection has already been sent for review' }); });
  saveSection(ui, 'driveway');
  await ui.draft.flush();
  const { draftId } = ui.draft.getTop();
  await until(ui, async () => (await ui.heldCopy(draftId))?.reason === 'sent-for-review');
  assert.deepEqual(JSON.parse(ui.native.storage.get(PENDING_KEY)), { [draftId]: ['driveway'] }, 'the unsent section is not dropped');
  assert.deepEqual((await ui.heldCopy(draftId)).unsent.sections.map((s) => s.key), ['driveway']);
  assert.ok((await events(ui)).includes('sync.not_a_draft'));

  await ui.act(async () => ui.draft.startNew());
  await ui.show(ui.React.createElement(ui.UnfinishedInspections, { onResume: () => undefined }));
  await ui.sleep(100);
  assert.match(ui.text(), /already sent for review/);
  await ui.press(ui.find((n) => n.props.testID === `discard-${draftId}`));
  await until(ui, () => !!alertTitled(ui, 'Discard this inspection?'));
  assert.match(alertTitled(ui, 'Discard this inspection?').message, /Never sent to the server, and lost if you discard: driveway/);
  await answer(ui, 'Discard this inspection?', 'Cancel');
  assert.ok((await ui.listDrafts()).some((d) => d.draftId === draftId), 'kept until the inspector decides');
  await ui.stop();
});
