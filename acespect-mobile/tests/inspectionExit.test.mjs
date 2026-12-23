import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openElevations, startApp } from './load.mjs';

// Where the inspector leaves an inspection (services/inspectionExit.ts). The section screen and its tabs are the real ones; the phone's
// clock is the test's, so "2 minutes away" takes no time. Audit events are read as they reach the stand-in server (native.js).

const SESSION_KEY = 'offline:inspectionsession:v1';
const MIN = 60_000;

/** The Elevations section open, inspector signed in, the clock at `clock.t`. */
async function inSection(before) {
  // An hour ago, so a restarted app (on the real clock) finds anything left from this one long past.
  const clock = { t: Date.now() - 60 * MIN };
  const ui = await openElevations((native) => {
    native.posts.length = 0;
    native.alerts.length = 0;
    native.online = true;
    native.putFails = null;
    native.uploadFails.clear();
    native.handle = (method, url) => {
      if (url === '/audit/client-events' && !native.online) throw new Error('Network Error');
      return undefined;
    };
    before?.(native);
  });
  ui.setClockForTests(() => clock.t);
  await ui.act(async () => { ui.setCurrentUserId('insp-1'); });
  ui.draft.setAnswers('job-info', { jobNumber: 'V-9', inspectionAddress: '12 Private Rd', clientName: 'Ms Client' });
  ui.clock = clock;
  // The section screen opened a stay before the clock was the test's: start it again on the test's clock.
  await ui.act(async () => { await ui.recordExit('back'); await ui.flushEvents(); });
  ui.native.posts.length = 0;
  await ui.act(async () => { await ui.notePosition({ sectionKey: 'elevations', sectionName: 'Elevations', screen: 'front' }); });
  return ui;
}

/** The phone's exit events, as they reach the server. */
async function exits(ui) {
  await ui.act(async () => { await ui.flushEvents(); });
  return ui.native.posts.filter((p) => p.url === '/audit/client-events').flatMap((p) => p.body.events).filter((e) => e.action.startsWith('inspection.exit'));
}
const away = async (ui, minutes) => {
  await ui.act(async () => ui.native.appState('background'));
  await ui.sleep(20);
  ui.clock.t += minutes * MIN;
  await ui.act(async () => ui.native.appState('active'));
  await ui.sleep(50);
};
const settled = (ui) => ui.act(async () => { await ui.currentSessionForTests(); });

test('back: leaving to the start screens records where they were, the unsent counts and the time spent', async () => {
  const ui = await inSection();
  await ui.tab('rear');
  ui.clock.t += 12 * MIN;
  await ui.act(async () => { await ui.noteRoute('SelectInspectionType'); });
  const [e] = await exits(ui);
  assert.equal(e.action, 'inspection.exit');
  assert.equal(e.jobNo, 'V-9');
  assert.equal(e.inspectionId, ui.draft.getTop().draftId);
  assert.deepEqual(
    { sectionKey: e.metadata.sectionKey, sectionName: e.metadata.sectionName, screen: e.metadata.screen, how: e.metadata.how, minutes: e.metadata.minutesInInspection },
    { sectionKey: 'elevations', sectionName: 'Elevations', screen: 'rear', how: 'back', minutes: 12 },
  );
  assert.equal(typeof e.metadata.unsentSections, 'number');
  assert.equal(typeof e.metadata.unsentPhotos, 'number');
  assert.ok(!/12 Private Rd|Ms Client|cracked/.test(JSON.stringify(e)), 'no answers or personal details');
  assert.equal(ui.native.storage.get(SESSION_KEY), undefined, 'the session flag is cleared');
  await ui.stop();
});

test('home or another app: nothing within 2 minutes; after longer, home_or_other_app, and a new stay starts', async () => {
  const ui = await inSection();
  await away(ui, 1.5);
  assert.equal((await exits(ui)).length, 0, 'back within 2 minutes: not an exit');
  assert.ok((await ui.currentSessionForTests())?.open);
  await away(ui, 5);
  const [e] = await exits(ui);
  assert.equal(e.metadata.how, 'home_or_other_app');
  assert.equal(e.metadata.awayMinutes, 5);
  assert.equal(e.metadata.sectionKey, 'elevations');
  const again = await ui.currentSessionForTests();
  assert.ok(again?.open && again.sectionKey === 'elevations', 'back in the same section: a new stay');
  await ui.stop();
});

test('the gallery: back under 2 minutes is no exit; over 2 minutes it is "camera", from the gallery', async () => {
  const ui = await inSection();
  const quick = await ui.pick('Section photos', 'library');
  await away(ui, 1);
  await quick.give('g1');
  assert.equal((await exits(ui)).length, 0);

  const slow = await ui.pick('Section photos', 'library');
  await away(ui, 3);
  await slow.give('g2');
  const [e] = await exits(ui);
  assert.equal(e.metadata.how, 'camera');
  assert.equal(e.metadata.via, 'gallery');
  await ui.stop();
});

test('the in-app camera: away for longer from the camera is "camera", from the camera', async () => {
  const ui = await inSection();
  await ui.pick('Section photos', 'camera');
  await away(ui, 1);
  assert.equal((await exits(ui)).length, 0);
  await away(ui, 4);
  const [e] = await exits(ui);
  assert.equal(e.metadata.how, 'camera');
  assert.equal(e.metadata.via, 'camera');
  await ui.tap('Done');
  await ui.stop();
});

test('screen locked, when the phone can tell', async () => {
  const ui = await inSection();
  ui.noteScreenLocked();
  await away(ui, 10);
  const [e] = await exits(ui);
  assert.equal(e.metadata.how, 'screen_locked');
  await ui.stop();
});

test('switched to another inspection', async () => {
  const ui = await inSection();
  const first = ui.draft.getTop().draftId;
  await ui.draft.flush();
  const other = { top: { draftId: 'b3b0a3a5-6f7f-4a59-9f3c-0e7d1a2b3c4d', inspectionTypeId: 'dilapidation', propertyTypeId: 'residential_house' }, sections: {}, answers: {}, photos: {} };
  await ui.act(async () => ui.draft.hydrateFromSnapshot(other));
  await settled(ui);
  const [e] = await exits(ui);
  assert.equal(e.inspectionId, first);
  assert.equal(e.metadata.how, 'switched_inspection');
  await ui.stop();
});

test('logged out', async () => {
  const ui = await inSection();
  await ui.act(async () => { await ui.recordExit('logout'); });
  const [e] = await exits(ui);
  assert.equal(e.metadata.how, 'logout');
  assert.equal(ui.native.storage.get(SESSION_KEY), undefined);
  await ui.stop();
});

test('submit: pressing Submit leaves the inspection as "submit" (not "back" when the screen then goes home)', async () => {
  const ui = await inSection((n) => {
    const audit = n.handle;
    n.handle = (method, url, body) => (url === '/inspections/submit' ? { inspectionId: body.id, receipt: body.expected } : audit(method, url, body));
  });
  ui.draft.setSection({ key: 'elevations', name: 'Elevations', order: 2, status: 'complete', fields: {} });
  await ui.draft.flush();
  ui.sendNow();
  await ui.sleep(1700);
  const navigation = { goBack: () => undefined, popToTop: () => void ui.noteRoute('SelectPurpose'), navigate: () => undefined };
  await ui.show(ui.React.createElement(ui.ReportSummaryScreen, { navigation, route: { params: { completed: {} } } }));
  await ui.act(async () => { await ui.noteRoute('ReportSummary'); });
  await ui.tap('I Confirm');
  const pad = ui.find((n) => n.type === 'View' && n.props.pan);
  await ui.act(async () => pad.props.pan.onPanResponderGrant({ nativeEvent: { locationX: 1, locationY: 1 } }));
  await ui.act(async () => { void ui.button('Save to Dashboard').props.onPress(); });
  const end = Date.now() + 6000;
  while (!ui.native.alerts.some((a) => a.title === 'Sent ✓')) { if (Date.now() > end) throw new Error('not sent'); await ui.sleep(50); }
  await ui.answer('OK');
  await settled(ui);
  const all = await exits(ui);
  assert.deepEqual(all.map((e) => e.metadata.how), ['submit']);
  assert.equal(all[0].metadata.screen, 'Report summary');
  await ui.stop();
});

test('the app crashed or was forced closed: recorded at the next start with the last position and its time', async () => {
  const first = await inSection();
  await first.tab('left');
  await settled(first);
  const lastSeen = (await first.currentSessionForTests()).at;
  await first.stop(); // gone, with the session still open and the app in front

  const again = await startApp((n) => { n.storage = new Map(first.native.storage); n.files = new Map(first.native.files); n.posts.length = 0; n.online = true; n.handle = null; });
  await again.act(async () => { again.setCurrentUserId('insp-1'); });
  await settled(again);
  const [e] = await exits(again);
  assert.equal(e.action, 'inspection.exit_unexpected');
  assert.equal(e.metadata.sectionKey, 'elevations');
  assert.equal(e.metadata.screen, 'left');
  assert.equal(e.metadata.lastSeenAt, lastSeen);
  assert.equal(again.native.storage.get(SESSION_KEY), undefined, 'cleared');
  await again.stop();
});

test('left for another app and the phone then stopped the app: an exit, not a crash', async () => {
  const first = await inSection();
  await first.act(async () => first.native.appState('background'));
  await settled(first);
  await first.stop();
  const again = await startApp((n) => { n.storage = new Map(first.native.storage); n.posts.length = 0; n.online = true; n.handle = null; });
  await settled(again);
  const [e] = await exits(again);
  assert.equal(e.action, 'inspection.exit');
  assert.equal(e.metadata.how, 'home_or_other_app');
  assert.equal(e.metadata.appStoppedWhileAway, true);
  await again.stop();
});

test('offline: the exit waits on the phone (also across a restart) and is uploaded once there is a connection', async () => {
  const first = await inSection();
  first.native.online = false;
  await first.act(async () => { await first.noteRoute('SelectPurpose'); });
  await first.act(async () => { await first.flushEvents(); });
  assert.equal((await exits(first)).length, 0, 'not sent while offline');
  await first.sleep(1200); // the audit queue is saved on the phone
  assert.match(first.native.storage.get('audit-events:v1') ?? '', /inspection\.exit/);
  await first.stop();

  const again = await startApp((n) => { n.storage = new Map(first.native.storage); n.posts.length = 0; n.online = true; n.handle = null; });
  const [e] = await exits(again);
  assert.equal(e.action, 'inspection.exit');
  assert.equal(e.metadata.how, 'back');
  await again.stop();
});

test('the screen in front is found however deep the navigators are nested', async () => {
  const ui = await startApp();
  assert.equal(ui.focusedRoute({ index: 1, routes: [{ name: 'SelectPurpose' }, { name: 'InspectionSections' }] }), 'InspectionSections');
  assert.equal(ui.focusedRoute({ index: 0, routes: [{ name: 'Outer', state: { index: 2, routes: [{ name: 'A' }, { name: 'B' }, { name: 'Elevations' }] } }] }), 'Elevations');
  assert.equal(ui.focusedRoute(undefined), undefined);
  await ui.stop();
});
