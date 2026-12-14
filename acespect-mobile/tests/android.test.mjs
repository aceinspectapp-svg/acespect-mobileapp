import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openElevations, startApp } from './load.mjs';

test('the back button makes the same check as Back', async () => {
  const ui = await openElevations();
  await ui.type('side note', 'begun');
  let handled;
  await ui.act(async () => { handled = ui.native.hardwareBack(); });
  assert.equal(handled, true);
  assert.deepEqual(ui.went, []);
  assert.equal(ui.native.lastAlert().title, 'Section incomplete');
  await ui.answer('Save as Draft');
  assert.deepEqual(ui.went, ['back']);
  assert.equal(ui.draft.getSection('elevations').status, 'partial');
  // A finished section just goes back, saved as complete.
  await ui.type('material', 'Brick');
  await ui.act(async () => { ui.native.hardwareBack(); });
  assert.deepEqual(ui.went, ['back', 'back']);
  assert.equal(ui.draft.getSection('elevations').status, 'complete');
  // With the section closed the button is the system's again.
  await ui.show(null);
  assert.equal(ui.native.hardwareBack(), false);
  await ui.stop();
});

/** The app is closed with the camera open; returns what is left on the phone. */
async function closedWithCameraOpen() {
  const ui = await openElevations();
  ui.draft.setAnswers('job-info', { jobNumber: 'HV-1' });
  await ui.addPhoto('Section photos', 'one');
  await ui.tap('Add damage');
  await ui.type('damage note', 'crack');
  await ui.pick('Damage photos', 'camera');
  const { draftId } = ui.draft.getTop();
  const left = { draftId, storage: new Map(ui.native.storage), files: new Map(ui.native.files) };
  await ui.stop();
  return left;
}
const restart = (left, uris) => startApp((native) => {
  native.storage = new Map(left.storage);
  native.files = new Map([...left.files, ...uris.map((u) => [u, 100])]);
  native.pending = uris.length ? native.result(uris) : null;
});

test('a photo taken while Android had closed the app is put in the question it was for', async () => {
  const left = await closedWithCameraOpen();
  const ui = await restart(left, ['file:///cache/lost.jpg']);
  await ui.sleep(60);
  assert.equal(ui.native.lastAlert()?.title, 'Photo recovered');
  assert.match(ui.native.lastAlert().message, /HV-1/);
  const saved = await ui.loadDraft(left.draftId);
  const [damage] = saved.answers.elevations.sides.front.damages;
  assert.equal(damage.notes, 'crack');
  assert.equal(damage.photos.length, 1);
  assert.ok(ui.native.files.has(damage.photos[0]));
  assert.equal(saved.photoNumbers[damage.photos[0]], 2);
  assert.equal(saved.photoSeq, 2);
  await ui.act(async () => ui.draft.hydrateFromSnapshot(saved));
  assert.ok(ui.draft.collectPhotoUris().includes(damage.photos[0]));
  await ui.stop();
});

test('nothing is recovered after a normal start, or when no photo was taken', async () => {
  const left = await closedWithCameraOpen();
  const ui = await restart(left, []);
  await ui.sleep(1800);
  assert.equal(ui.native.alerts.length, 0);
  assert.equal((await ui.loadDraft(left.draftId)).answers.elevations.sides.front.damages[0].photos, undefined);
  await ui.stop();
  const again = await restart({ ...left, storage: ui.native.storage }, ['file:///cache/other.jpg']); // a picture for something else (QC)
  await again.sleep(60);
  assert.equal(again.native.alerts.length, 0);
  await again.stop();
});

test('post-dilapidation: a photo arriving late keeps a note typed on its paragraph and a change elsewhere', async () => {
  const ui = await startApp((native) => {
    const paragraph = (id) => ({ id, text: id, kind: 'defect', photoRefs: [], photos: [] });
    native.server['/inspections/job1/baseline-report'] = { original: {
      id: 'o1', meta: {}, sections: [{ id: 's1', group: 'EXTERNAL', title: 'Fences', obscuredBy: 'Plants', notInspected: false, photos: [], pages: [], paragraphs: [paragraph('p1'), paragraph('p2')] }],
    } };
  });
  ui.draft.setTop({ assignmentId: 'job1', baselineReportId: 'o1' });
  await ui.show(ui.React.createElement(ui.PostDilapSectionScreen, { route: { params: { baselineSectionId: 's1', title: 'Fences', order: 3 } }, navigation: { navigate() {}, goBack() {} } }));
  await ui.tap('Changed');
  const late = await ui.pick('New photos');
  const section = await ui.pick('Photos of this section now');
  await ui.type('e.g. Furniture and stored items', 'Cars');
  await late.give('a');
  await section.give('b');
  const a = ui.draft.getAnswers('pd_s1');
  assert.equal(a.obscuredBy, 'Cars');
  assert.equal(a.sectionPhotos.length, 1);
  const p = Object.values(a.paragraphs).find((x) => x.photos);
  assert.equal(p.status, 'changed');
  assert.equal(p.photos.length, 1);
  await ui.stop();
});
