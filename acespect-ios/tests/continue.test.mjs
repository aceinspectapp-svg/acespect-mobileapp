import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openElevations, startApp } from './load.mjs';

// Continue on another device (Stage D), with two phones. Each phone is its own copy of the app with its own storage; they share one
// stand-in server (below), which keeps the save number the way the real one does (backend inspections/saveNumber.ts) and signs out every
// phone but the last one signed in (401 SIGNED_IN_ELSEWHERE).

const USER = 'insp-1';

function makeServer() {
  const s = { current: null, rows: new Map(), log: [] };
  const fail = (status, code, details) => {
    throw Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data: { error: { code, message: code, details } } } });
  };
  const info = (id, r) => ({
    id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: r.jobNo ?? null, address: null, suburb: null, client: null, date: '2026-12-15', ...r.top,
  });
  s.as = (phone, native) => async (method, url, body) => {
    if (url === '/inspections/photos') return undefined;
    if (!native.online) throw new Error('Network Error');
    if (s.current !== phone) fail(401, 'SIGNED_IN_ELSEWHERE');
    let m;
    if (method === 'put' && (m = /^\/inspections\/([^/]+)\/sync$/.exec(url))) {
      const r = s.rows.get(m[1]) ?? { saveNumber: 0, lastDevice: null, sections: {}, status: 'DRAFT' };
      if (r.status !== 'DRAFT') fail(409, 'NOT_A_DRAFT');
      if (body.baseSaveNumber !== undefined && body.baseSaveNumber < r.saveNumber && r.lastDevice !== body.deviceId) {
        fail(409, 'STALE_COPY', { saveNumber: r.saveNumber, lastSavedAt: r.lastSavedAt, lastSavedFrom: 'phone' });
      }
      Object.assign(r, { saveNumber: r.saveNumber + 1, lastDevice: body.deviceId, lastSavedAt: new Date().toISOString(), jobNo: body.jobNo, date: body.date });
      r.sections[body.section.key] = body.section;
      s.rows.set(m[1], r);
      s.log.push({ phone, key: body.section.key, note: body.section.fields?.note, base: body.baseSaveNumber });
      return { inspectionId: m[1], saveNumber: r.saveNumber };
    }
    if (method === 'post' && url === '/inspections/states') {
      return {
        states: Object.fromEntries(body.ids.map((id) => {
          const r = s.rows.get(id);
          if (!r) return [id, { state: 'gone' }];
          if (r.status !== 'DRAFT') return [id, { state: 'submitted', submittedAt: null }];
          return [id, { state: 'draft', saveNumber: r.saveNumber, lastSavedAt: r.lastSavedAt, lastSavedFrom: 'phone', byThisPhone: r.lastDevice === body.deviceId, returned: false }];
        })),
      };
    }
    if (method === 'get' && url === '/inspections/in-progress') {
      return {
        inspections: [...s.rows].filter(([, r]) => r.status === 'DRAFT' && !r.holder).map(([id, r]) => ({
          ...info(id, r), sections: Object.keys(r.sections).length, completeSections: 0, photos: 0, pendingPhotos: 0, saveNumber: r.saveNumber,
          lastSavedAt: r.lastSavedAt, lastSavedFrom: 'phone', assignmentId: null, baselineInspectionId: null, baselineReportId: null,
          stageId: r.sections['job-info']?.answers?.constructionStage ?? null, newFromOffice: !!r.preparedById && !r.lastDevice,
        })),
      };
    }
    if (method === 'get' && (m = /^\/inspections\/([^/]+)\/continue$/.exec(url))) {
      const r = s.rows.get(m[1]);
      if (!r) fail(404, 'NOT_FOUND');
      if (r.holder) fail(403, 'FORBIDDEN');
      return {
        inspection: {
          ...info(m[1], r), notes: '', overallProgress: 0, baselineInspectionId: null, baselineReportId: null, fromOffice: !!r.preparedById, returnedAt: null, returnedBy: null, reason: '', revisions: [],
          nextPhotoNumber: 1, photoCount: 0, saveNumber: r.saveNumber, lastSavedAt: r.lastSavedAt, lastSavedFrom: 'phone', pendingPhotos: 0,
          sections: Object.values(r.sections).map((x) => ({ ...x, answers: x.answers ?? null })),
        },
      };
    }
    if (method === 'post' && url === '/inspections/submit') {
      const r = s.rows.get(body.id);
      if (r && body.baseSaveNumber !== undefined && body.baseSaveNumber < r.saveNumber && r.lastDevice !== body.deviceId) fail(409, 'STALE_COPY', { saveNumber: r.saveNumber });
      if (r) r.status = 'SUBMITTED';
      s.log.push({ phone, submit: body.id, base: body.baseSaveNumber });
      return { inspectionId: body.id, status: 'DRAFT', receipt: { sections: 1, photos: 0 } };
    }
    return undefined;
  };
  return s;
}

/** A phone signed in as the inspector: the newest sign-in, so every other phone is signed out. */
async function phone(name, server) {
  server.current = name;
  const ui = await startApp((native) => {
    native.puts.length = 0;
    native.posts.length = 0;
    native.online = true;
    native.putFails = null;
    native.handle = server.as(name, native);
  });
  ui.name = name;
  await ui.act(async () => { ui.setCurrentUserId(USER); });
  return ui;
}
/** Signs this phone in again (after another phone did): it becomes the one phone. */
const signInAgain = (ui, server) => { server.current = ui.name; };

function saveSection(ui, key, note, jobNumber = 'V-1') {
  ui.draft.setAnswers('job-info', { jobNumber });
  ui.draft.setAnswers(key, { note });
  ui.draft.setSection({ key, name: key[0].toUpperCase() + key.slice(1), order: 2, status: 'complete', fields: { note } });
}
const until = async (ui, ok, ms = 5000) => {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error('timed out');
    await ui.sleep(50);
  }
};
const onServer = (server, id, key) => server.rows.get(id)?.sections[key]?.fields?.note;
const list = (ui) => ui.React.createElement(ui.UnfinishedInspections, { onResume: (snap) => ui.draft.hydrateFromSnapshot(snap) });

test('A -> B -> A -> B: each phone carries on from the latest server copy, and an older copy is never sent', async () => {
  const server = makeServer();
  const A = await phone('A', server);
  saveSection(A, 'driveway', 'cracked');
  const id = A.draft.getTop().draftId;
  await until(A, () => onServer(server, id, 'driveway') === 'cracked');

  // Phone B: the inspection is "On another device", with when it was last saved, and Continue downloads it.
  const B = await phone('B', server);
  await B.show(list(B));
  await B.sleep(100);
  assert.match(B.text(), /On another device/);
  assert.match(B.text(), /Last saved .*1 section/);
  await B.tap('Continue V-1');
  await until(B, () => B.draft.getTop().draftId === id);
  assert.equal(B.draft.getAnswers('driveway').note, 'cracked');
  assert.equal(await B.knownSaveNumber(id), 1);
  saveSection(B, 'driveway', 'from B');
  await until(B, () => onServer(server, id, 'driveway') === 'from B');
  assert.deepEqual(server.log.at(-1), { phone: 'B', key: 'driveway', note: 'from B', base: 1 });

  // Back on A, which changed something while B was the phone (refused: signed in elsewhere, so it waits on A).
  saveSection(A, 'fences', 'leaning');
  await A.sleep(1800);
  assert.equal(onServer(server, id, 'fences'), undefined);
  signInAgain(A, server);
  await A.act(async () => { await A.compareWithServer(); });
  const held = await A.heldCopy(id);
  assert.equal(held?.reason, 'newer-elsewhere', 'its copy is older than the server copy');
  A.sendNow();
  await A.sleep(400);
  assert.equal(onServer(server, id, 'fences'), undefined, 'an older copy is never sent');
  await A.act(async () => A.draft.startNew());
  await A.show(list(A));
  await A.sleep(100);
  assert.match(A.text(), /Older copy on this phone/);
  assert.match(A.text(), /Never sent: Fences/);
  // Continue: the newer copy is downloaded; the older one stays on the phone beside it, still read-only, still listing what it never sent.
  await A.tap('Continue');
  await until(A, () => A.draft.getTop().draftId === id && A.draft.getAnswers('driveway')?.note === 'from B');
  const drafts = await A.listDrafts();
  assert.equal(drafts.length, 2);
  const kept = drafts.find((d) => d.draftId !== id);
  assert.equal((await A.heldCopy(kept.draftId))?.keptAside, true);
  assert.deepEqual((await A.heldCopy(kept.draftId)).unsent.sections.map((s) => s.name), ['Fences']);
  assert.equal(await A.heldCopy(id), undefined, 'the downloaded copy is the current one');
  saveSection(A, 'roof', 'tiles slipped');
  await until(A, () => onServer(server, id, 'roof') === 'tiles slipped');
  assert.equal(server.log.at(-1).base, 2);

  // And B again: its copy is now older; it continues from A's.
  signInAgain(B, server);
  await B.act(async () => { await B.compareWithServer(); });
  assert.equal((await B.heldCopy(id))?.reason, 'newer-elsewhere');
  await B.act(async () => { await B.continueOnThisPhone(B.draft, id); });
  const fresh = await B.loadDraft(id);
  assert.equal(fresh.answers.roof.note, 'tiles slipped');
  assert.equal(await B.knownSaveNumber(id), 3);

  // An older copy cannot be submitted either: refused on the phone, before anything is sent.
  const keptOnA = await A.loadDraft(kept.draftId);
  await assert.rejects(A.submitInspection({ ...keptOnA.top, id, sections: [] }), (e) => e.code === 'STALE_COPY');
  assert.ok(!server.log.some((l) => l.submit), 'nothing submitted');
  await A.stop();
  await B.stop();
});

test('signed out because of a sign-in on another phone: unsent work is kept, listed by section, and sent if nothing changed elsewhere', async () => {
  const server = makeServer();
  const A = await phone('A', server);
  saveSection(A, 'driveway', 'cracked');
  const id = A.draft.getTop().draftId;
  await until(A, () => onServer(server, id, 'driveway') === 'cracked');

  // B signs in but saves nothing. A keeps working: its saves are refused (signed in elsewhere) and wait on A.
  const B = await phone('B', server);
  saveSection(A, 'fences', 'leaning');
  saveSection(A, 'roof', 'tiles');
  await A.sleep(1800);
  // What the "You signed in on another device" screen lists.
  const left = await A.holdUnsentWork();
  assert.equal(left.length, 1);
  assert.equal(left[0].label, 'V-1');
  assert.deepEqual(left[0].sections.sort(), ['Fences', 'Roof']);
  assert.equal((await A.heldCopy(id))?.reason, 'signed-out');

  // A signs in again before anything was saved on B: the copy is unchanged on the server, so A's work is sent as normal.
  signInAgain(A, server);
  await A.act(async () => { await A.compareWithServer(); });
  assert.equal(await A.heldCopy(id), undefined);
  A.sendNow();
  await until(A, () => onServer(server, id, 'fences') === 'leaning' && onServer(server, id, 'roof') === 'tiles');
  assert.ok(server.log.filter((l) => l.phone === 'A' && l.key !== 'driveway').every((l) => l.base >= 1));
  await A.stop();
  await B.stop();
});

test('signed out, and the other phone saved since: the work stays on this phone as an older copy, never sent and never deleted', async () => {
  const server = makeServer();
  const A = await phone('A', server);
  saveSection(A, 'driveway', 'cracked');
  const id = A.draft.getTop().draftId;
  await until(A, () => onServer(server, id, 'driveway') === 'cracked');
  const B = await phone('B', server);
  saveSection(A, 'fences', 'leaning');
  await A.sleep(1800);
  await A.holdUnsentWork();
  await B.act(async () => { await B.continueOnThisPhone(B.draft, id); });
  await B.act(async () => B.draft.hydrateFromSnapshot(await B.loadDraft(id)));
  saveSection(B, 'driveway', 'from B');
  await until(B, () => onServer(server, id, 'driveway') === 'from B');

  signInAgain(A, server);
  await A.act(async () => { await A.compareWithServer(); });
  const h = await A.heldCopy(id);
  assert.equal(h.reason, 'newer-elsewhere');
  assert.deepEqual(h.unsent.sections.map((s) => s.name), ['Fences'], 'what was never sent is still listed');
  A.sendNow();
  await A.sleep(400);
  assert.equal(onServer(server, id, 'fences'), undefined);
  assert.equal(onServer(server, id, 'driveway'), 'from B', 'the newer work is untouched');
  assert.equal((await A.listDrafts()).length, 1, 'still on the phone');
  await A.stop();
  await B.stop();
});

test('a save the server refuses as an older copy holds that copy, keeping what it never sent', async () => {
  const server = makeServer();
  const A = await phone('A', server);
  saveSection(A, 'driveway', 'cracked');
  const id = A.draft.getTop().draftId;
  await until(A, () => onServer(server, id, 'driveway') === 'cracked');
  // Saved on the web meanwhile (the phone stays signed in: the web portal is not a phone).
  Object.assign(server.rows.get(id), { saveNumber: 5, lastDevice: 'web' });
  saveSection(A, 'fences', 'leaning');
  await until(A, async () => (await A.heldCopy(id))?.reason === 'newer-elsewhere');
  assert.equal(onServer(server, id, 'fences'), undefined);
  assert.match(A.getLiveSyncStatus().lastError ?? '', /Older copy on this phone/);
  assert.deepEqual((await A.unsentPartOf(id)).sections.map((s) => s.key), ['fences']);
  await A.stop();
});

test('discarding an older copy removes it from this phone only; a normal discard says which copy it removes', async () => {
  const server = makeServer();
  const A = await phone('A', server);
  saveSection(A, 'driveway', 'cracked');
  const id = A.draft.getTop().draftId;
  await until(A, () => onServer(server, id, 'driveway') === 'cracked');
  await A.markHeld(id, { reason: 'newer-elsewhere' });
  await A.act(async () => { await A.draft.discard(id); });
  assert.equal((await A.pendingServerDiscards()).length, 0, 'the server is not asked to remove the newer copy');

  saveSection(A, 'driveway', 'second');
  const id2 = A.draft.getTop().draftId;
  await until(A, () => onServer(server, id2, 'driveway') === 'second');
  await A.act(async () => { await A.draft.discard(id2); });
  await until(A, () => A.native.posts.some((p) => p.url === `/inspections/${id2}/discard`));
  const sent = A.native.posts.find((p) => p.url === `/inspections/${id2}/discard`).body;
  assert.equal(sent.baseSaveNumber, 1);
  assert.ok(sent.deviceId);
  await A.stop();
});

test('an assigned job already started on another phone opens the server copy, not a second start', async () => {
  const server = makeServer();
  const A = await phone('A', server);
  const job = '55555555-5555-4555-8555-555555555555';
  const top = { draftId: '66666666-6666-4666-8666-666666666666', assignmentId: job, baselineReportId: 'rep-1', inspectionType: 'Dilapidation', propertyType: 'Residential House' };
  await A.act(async () => A.draft.hydrateFromSnapshot({ top, sections: {}, photos: {}, answers: {}, templates: {} }));
  saveSection(A, 'pd_s1', 'as before');
  await until(A, () => onServer(server, job, 'pd_s1') === 'as before');

  const B = await phone('B', server);
  const went = [];
  const shared = server.as('B', B.native);
  B.native.handle = async (method, url, body) => {
    if (method === 'get' && url === '/inspections/assigned') {
      return { jobs: [{ id: job, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: 'V-1', address: '1 Test St', suburb: null, client: null, started: true, baseline: null, baselineReport: { id: 'rep-1', originalJobNo: 'O-1', originalDateText: null, descriptionOverview: null } }] };
    }
    if (method === 'get' && /original/.test(url)) return undefined;
    const r = await shared(method, url, body);
    // The server's copy of an assigned job says which job and original report it is.
    if (r?.inspection) Object.assign(r.inspection, { baselineReportId: 'rep-1' });
    return r;
  };
  await B.show(B.React.createElement(B.AssignedJobsScreen, { navigation: { navigate: (to) => went.push(to), goBack() {} }, route: { params: {} } }));
  await B.sleep(100);
  assert.match(B.text(), /Started · continues from the last saved copy/);
  await B.tap('1 Test StResidential House · No client setStarted · continues from the last saved copyOriginal report: O-1');
  await until(B, () => B.draft.getTop().draftId === job);
  assert.equal(B.draft.getTop().assignmentId, job);
  assert.equal(B.draft.getTop().baselineReportId, 'rep-1');
  assert.equal(B.draft.getAnswers('pd_s1').note, 'as before');
  assert.ok(went.includes('InspectionSections'));
  await A.stop();
  await B.stop();
});

test('in-app camera and reused photos: sent with the save number, and never sent from an older copy', async () => {
  const server = makeServer();
  server.current = 'A';
  const A = await openElevations((n) => { n.puts.length = 0; n.uploads.length = 0; n.online = true; n.putFails = null; n.handle = server.as('A', n); });
  A.name = 'A';
  await A.act(async () => { A.setCurrentUserId(USER); });
  A.draft.setAnswers('job-info', { jobNumber: 'V-1' });
  const id = A.draft.getTop().draftId;
  await (await A.pick('Section photos', 'camera')).give('shot');
  await A.tap('Done');
  A.draft.setSection({ key: 'elevations', name: 'Elevations', order: 2, status: 'complete', fields: {} });
  await until(A, () => A.native.uploads.length === 1 && server.rows.get(id)?.saveNumber >= 2);
  const sent = A.native.puts.filter((p) => p.body.section.key === 'elevations');
  assert.ok(sent.every((p) => p.body.deviceId), 'every save says which phone');
  assert.ok(sent.slice(1).every((p) => typeof p.body.baseSaveNumber === 'number'), 'every save after the first says which copy it is based on');
  assert.ok(sent.length >= 2, 'text first, then again with the photo');

  // Saved elsewhere meanwhile: this copy is now older. A photo reused on it stays on this phone, listed as never sent.
  Object.assign(server.rows.get(id), { saveNumber: 9, lastDevice: 'other-phone' });
  await A.tap('Photos from this inspection', A.photos('Side photos'));
  await A.tap('Photo 1');
  await A.tap('Add 1 photo');
  A.draft.setSection({ key: 'elevations', name: 'Elevations', order: 2, status: 'complete', fields: {} });
  await until(A, async () => (await A.heldCopy(id))?.reason === 'newer-elsewhere');
  // (That photo's file may already have been backed up: the phone could not know yet. It is not in any saved copy on the server.)
  const before = A.native.uploads.length;
  // Known to be older now: another shot stays on this phone.
  await (await A.pick('Section photos', 'camera')).give('later');
  await A.tap('Done');
  A.draft.setSection({ key: 'elevations', name: 'Elevations', order: 2, status: 'complete', fields: {} });
  A.sendNow();
  await A.sleep(1800);
  assert.equal(A.native.uploads.length, before, 'no photo of an older copy is sent');
  assert.ok((await A.unsentPartOf(id)).photos >= 1);
  assert.equal(server.rows.get(id).saveNumber, 9, 'the newer copy is untouched');
  assert.ok(!JSON.stringify(server.rows.get(id).sections).includes('later'));
  await A.stop();
});

// ── Made by the office ("New inspection" on the website) ──

/** An inspection the office made for this inspector: only Job Information, as far as the office filled it in. */
function fromOffice(server, id, { answers, ...more } = {}) {
  const job = { jobNumber: 'V261204', clientName: 'Jane Roe', inspectionAddress: '12 Smith St, Preston', assignedInspector: 'IO', constructionStage: 'slab', ...answers };
  server.rows.set(id, {
    status: 'DRAFT', saveNumber: 1, lastDevice: null, lastSavedAt: new Date().toISOString(), jobNo: job.jobNumber, preparedById: 'admin-1',
    top: { inspectionType: 'Construction Stage', propertyType: 'Residential House', address: job.inspectionAddress, client: job.clientName },
    sections: { 'job-info': { key: 'job-info', name: 'Job Information', icon: '', order: 1, status: 'partial', reportText: '', fields: job, answers: job, photos: [], damages: [] } },
    ...more,
  });
}
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };

test('made by the office: under "New from the office", Start opens it filled in, and Discard leaves the office copy', async () => {
  const server = makeServer();
  const job = '77777777-7777-4777-8777-777777777777';
  fromOffice(server, job);
  const A = await phone('A', server);
  await A.show(list(A));
  await A.sleep(100);
  assert.match(A.text(), /^Unfinished inspectionsNew from the officeV26120412 Smith St, PrestonConstruction Stage · Slab DownSent .* · Jane RoeStart$/);

  await A.tap('Start V261204');
  await until(A, () => A.draft.getTop().draftId === job);
  assert.ok(A.native.posts.some((p) => p.url === '/templates/updates/construction_stage/residential_house/accept'), 'on the newest forms, as a new inspection');
  const top = A.draft.getTop();
  assert.deepEqual([top.stageId, top.stage, top.jobNo, top.client, top.fromOffice], ['slab', 'Slab Down', 'V261204', 'Jane Roe', true]);
  assert.deepEqual(A.draft.getAnswers('job-info'), {
    jobNumber: 'V261204', clientName: 'Jane Roe', inspectionAddress: '12 Smith St, Preston', assignedInspector: 'IO', constructionStage: 'slab', inspectionDate: today(),
  });
  assert.equal(server.rows.get(job).saveNumber, 1, 'opening it saves nothing yet');

  // Now it is on this phone, like any other; what is done in it is based on the office's copy.
  await A.show(list(A));
  await A.sleep(100);
  assert.match(A.text(), /V261204.*Construction Stage · Slab Down · From the office/);
  assert.doesNotMatch(A.text(), /New from the office|On another device|Start$/);
  A.draft.setAnswers('slab_setout', { note: 'square' });
  A.draft.setSection({ key: 'slab_setout', name: 'Slab set-out', order: 2, status: 'complete', fields: { note: 'square' } });
  await until(A, () => onServer(server, job, 'slab_setout') === 'square');
  assert.deepEqual([server.log.at(-1).base, server.rows.get(job).date], [1, today()], 'with the day it was started');

  // On another phone it is no longer new.
  const B = await phone('B', server);
  await B.show(list(B));
  await B.sleep(100);
  assert.match(B.text(), /On another deviceV261204/);
  assert.doesNotMatch(B.text(), /New from the office/);

  // Discard: this phone's copy only.
  signInAgain(A, server);
  await A.tap('Discard');
  assert.match(A.native.lastAlert().message, /The office made this inspection, so it stays on the server; you can open it again from this list\./);
  await A.answer('Discard');
  await until(A, async () => (await A.listDrafts()).length === 0);
  assert.equal((await A.pendingServerDiscards()).length, 0);
  assert.ok(!A.native.posts.some((p) => /discard/.test(p.url)), 'the server is not asked to remove it');
  await until(A, () => /On another deviceV261204/.test(A.text()));
  await A.stop();
  await B.stop();
});

test('made by the office: a date it set is kept, and one it took back since says so', async () => {
  const server = makeServer();
  const [dated, cancelled, given] = ['1', '2', '3'].map((n) => `88888888-8888-4888-8888-88888888888${n}`);
  fromOffice(server, dated, { answers: { jobNumber: 'V1', inspectionDate: '2026-12-30' } });
  fromOffice(server, cancelled, { answers: { jobNumber: 'V2' } });
  fromOffice(server, given, { answers: { jobNumber: 'V3' } });
  const A = await phone('A', server);
  await A.show(list(A));
  await A.sleep(100);
  await A.tap('Start V1');
  await until(A, () => A.draft.getTop().draftId === dated);
  assert.equal(A.draft.getAnswers('job-info').inspectionDate, '2026-12-30');

  server.rows.delete(cancelled);
  await A.tap('Start V2');
  assert.equal(A.native.lastAlert().message, 'The office has cancelled this inspection.');
  server.rows.get(given).holder = 'someone else';
  await A.tap('Start V3');
  assert.match(A.native.lastAlert().message, /passed to another inspector/);
  await until(A, () => !/V2|V3/.test(A.text()));
  assert.equal(A.draft.getTop().draftId, dated, 'the one open stays open');
  assert.equal((await A.listDrafts()).length, 1);
  await A.stop();
});
