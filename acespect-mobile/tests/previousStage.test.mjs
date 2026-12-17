// Construction Stage, Previous stage details on the phone: the office's checked previous stage report loads into Previous Defects and
// Client List of Issues (after "is this your job?"), works with no signal, and the section is complete only when every item is answered.
// The same file in both apps.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openSection } from './load.mjs';

const OWN = { version: 1, fields: [
  { key: 'previousDefectsStatus', label: 'Previous defects status', type: 'pill-select', order: 0, required: true, options: [{ value: 'attached', label: 'Attached' }, { value: 'na', label: 'Not applicable' }] },
  { key: 'previousDefectsUpdates', label: 'Updates', type: 'textarea', order: 1, placeholder: 'updates' },
] };
const CLIENT_OWN = { version: 1, fields: [{ key: 'clientListStatus', label: 'Client list status', type: 'pill-select', order: 0, required: true, options: [{ value: 'na', label: 'Not applicable' }] }] };
const item = (id, text, kind = 'defect', extra = {}) => ({ id, kind, from: 'report', text, photoRefs: [], photos: [], ...extra });
const REPORT = (version = 1, defects = [item('d1', 'Slab edge set down not to plan.', 'defect', { photos: [{ id: 'p1', url: '/api/v1/media/p1' }] }), item('d2', 'Termite collar missing.')]) => ({
  id: 'r1', version, target: 'framework',
  source: { ref: 'V2xxxxx', stage: 'Slab Down', dateText: '19 October 2026', address: '1 Test St' },
  defects, notes: [item('n1', 'Set down is to showers only.', 'note')],
  clientIssues: [{ id: 'c1', text: 'Crack in the porch' }, { id: 'c2', text: 'Roof sarking torn' }],
});
const NONE = 'No previous stage details are attached. Please ask the office to upload the previous report.';
const NO_SIGNAL = "Couldn't check for previous stage details: no signal. You can carry on and check again later.";
const URL = '/inspections/insp1/previous-stage';

/** A Frame inspection with Previous Defects (or another section) open; `server(method, url, body)` answers the phone. */
async function open({ server, key = 'fr_previous_defects', template = OWN, answers, offline = false, storage } = {}) {
  return openSection(template, {
    key, inspection: 'construction_stage', answers, top: { assignmentId: 'insp1', stageId: 'framework' },
    before: (native) => {
      if (storage) for (const [k, v] of storage) native.storage.set(k, v);
      native.handle = async (method, url, body) => {
        if (offline) throw new Error('Network Error');
        return server?.(method, url, body);
      };
    },
  });
}
const linked = (r = REPORT()) => (method, url) => (method === 'get' && url === URL ? { state: 'linked', report: r } : undefined);

test('a linked report: the items replace the section\'s own questions, printed like the report, with "Still there?" and a note', async () => {
  const ui = await open({ server: linked() });
  const t = ui.text();
  assert.ok(t.includes('Items identified at previous inspection'));
  assert.ok(t.includes('Houspect Report V2xxxxx Slab Down, dated 19 October 2026. Updates in bold.'));
  assert.ok(t.includes('Slab edge set down not to plan.') && t.includes('Notes from previous inspection') && t.includes('Set down is to showers only.'));
  assert.ok(t.includes('Still there?'));
  assert.ok(!t.includes('Previous defects status'), 'the old fields are hidden');
  assert.equal(ui.answers().previousStage.reportId, 'r1');
  assert.equal(ui.answers().previousStage.defects.length, 2);
  assert.ok(!JSON.stringify(ui.answers()).includes('/api/v1/media/p1'), 'the original photos are not in the answers');
  assert.equal(ui.native.alerts.length, 0);
  await ui.stop();
});

test('complete only when every item is answered; the alert names the items', async () => {
  const ui = await open({ server: linked() });
  await ui.tap('Complete Section');
  const alert = ui.native.lastAlert();
  assert.equal(alert.title, 'Section incomplete');
  assert.ok(alert.message.includes('Item 1: Still there?') && alert.message.includes('Item 2: Still there?') && alert.message.includes('Note 1: Still there?'), alert.message);
  await ui.stop();

  const done = await open({ server: linked(), answers: { prev_d1_still: 'yes', prev_d2_still: 'no', prev_n1_still: 'yes', prev_n1_note: 'Builder to check.' } });
  await done.tap('Complete Section');
  assert.deepEqual(done.went, ['complete']);
  assert.equal(done.draft.getSection('fr_previous_defects').status, 'complete');
  assert.equal(done.answers().prev_n1_note, 'Builder to check.');
  await done.stop();
});

test('an offered report asks "is this your job?" first: Yes links it and loads the items', async () => {
  let accepted;
  const ui = await open({ server: (method, url, body) => {
    if (method === 'get' && url === URL) return accepted ? { state: 'linked', report: REPORT() } : { state: 'offer', reportId: 'r1', address: '1 Test St', source: REPORT().source };
    if (method === 'post' && url === `${URL}/respond`) { accepted = body.accept; return accepted ? { state: 'linked', report: REPORT() } : { state: 'none' }; }
  } });
  const ask = ui.native.lastAlert();
  assert.equal(ask.message, 'Previous stage report for 1 Test St — is this your job?');
  await ui.answer('Yes');
  assert.deepEqual(ui.native.posts.find((p) => p.url === `${URL}/respond`).body, { reportId: 'r1', accept: true });
  assert.ok(ui.text().includes('Items identified at previous inspection'));
  await ui.stop();
});

test('No leaves it for the next inspection; the section stays as it always was', async () => {
  const ui = await open({ server: (method, url, body) => {
    if (method === 'get' && url === URL) return { state: 'offer', reportId: 'r1', address: '1 Test St', source: REPORT().source };
    if (method === 'post' && url === `${URL}/respond`) return body.accept ? undefined : { state: 'none' };
  } });
  await ui.answer('No');
  assert.deepEqual(ui.native.posts.find((p) => p.url === `${URL}/respond`).body, { reportId: 'r1', accept: false });
  assert.equal(ui.native.lastAlert().message, NONE);
  assert.ok(ui.text().includes('Previous defects status'));
  assert.equal(ui.answers().previousStage, undefined);
  await ui.stop();
});

test('nothing uploaded: the popup asks for the office, and the old fields stay', async () => {
  const ui = await open({ server: (method, url) => (method === 'get' && url === URL ? { state: 'none' } : undefined) });
  assert.deepEqual(ui.native.alerts.map((a) => a.message), [NONE]);
  assert.ok(ui.text().includes('Previous defects status'));
  await ui.stop();
});

test('no signal: with nothing on the phone it says so; with the report remembered, the items load anyway', async () => {
  const ui = await open({ offline: true });
  assert.deepEqual(ui.native.alerts.map((a) => a.message), [NO_SIGNAL]);
  assert.ok(ui.text().includes('Previous defects status'));
  await ui.stop();

  // Opened with signal earlier (the sections list fetched it): what the phone remembered loads with no signal.
  const before = await open({ server: linked() });
  const storage = new Map(before.native.storage);
  await before.stop();
  const site = await open({ offline: true, storage });
  assert.ok(site.text().includes('Items identified at previous inspection'));
  assert.equal(site.native.alerts.length, 0);
  await site.stop();

  // Already copied into the section: no signal, no popup, the items are there.
  const copied = (await open({ server: linked() })).answers();
  const again = await open({ offline: true, answers: copied });
  assert.ok(again.text().includes('Slab edge set down not to plan.'));
  assert.equal(again.native.alerts.length, 0);
  await again.stop();
});

test('the office changes the list after the inspector started: "Updated by the office", answers of kept items stay', async () => {
  const first = await open({ server: linked() });
  const answers = { ...first.answers(), prev_d1_still: 'yes', prev_d1_note: 'Still not to plan.', prev_d2_still: 'no' };
  await first.stop();
  const v2 = REPORT(2, [item('d1', 'Slab edge set down not to plan.'), item('d3', 'New carried item.')]);
  const ui = await open({ server: linked(v2), answers });
  assert.ok(ui.text().includes('Updated by the office'));
  assert.ok(ui.text().includes('New carried item.') && !ui.text().includes('Termite collar missing.'));
  assert.equal(ui.answers().prev_d1_note, 'Still not to plan.');
  assert.equal(ui.answers().prev_d2_still, undefined);
  assert.equal(ui.answers().previousStage.version, 2);
  await ui.stop();
});

test('Client List of Issues: each point with its status; Could not inspect needs the reason', async () => {
  const ui = await open({ server: linked(), key: 'fr_client_issues', template: CLIENT_OWN, answers: { client_c1_status: 'not_defect', client_c2_status: 'not_inspected' } });
  const t = ui.text();
  assert.ok(t.includes('Crack in the porch') && t.includes('Roof sarking torn'));
  assert.ok(t.includes('Checked and not a defect') && t.includes('Refer to Defect No'));
  assert.ok(!t.includes('Client list status'));
  await ui.tap('Complete Section');
  assert.ok(ui.native.lastAlert().message.includes('Client point 2: Could not inspect due to'), ui.native.lastAlert().message);
  await ui.stop();
});

test('other inspections and sections are untouched: no lookup, no popup', async () => {
  const ui = await openSection(OWN, { key: 'fr_previous_defects', inspection: 'dilapidation', before: (n) => { n.handle = async () => { throw new Error('should not ask'); }; } });
  assert.equal(ui.native.alerts.length, 0);
  assert.ok(ui.text().includes('Previous defects status'));
  await ui.stop();
  const other = await open({ server: () => { throw new Error('should not ask'); }, key: 'fr_defects' });
  assert.equal(other.native.alerts.length, 0);
  await other.stop();
});
