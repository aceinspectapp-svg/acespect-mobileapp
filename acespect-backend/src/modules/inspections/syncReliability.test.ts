import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://u:p@localhost:5432/app?schema=public';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

// Sync reliability: the phone sends a section's text before its photos and says how many are still to come (`pendingPhotos`), and tags
// every save with the inspector the draft belongs to (`ownerId`). (The phone side: acespect-mobile/tests/sync.test.mjs.)
const section = { key: 'driveway', name: 'Driveway', icon: '', order: 2, status: 'complete', reportText: '', fields: {}, photos: [], damages: [] };
const top = { inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: 'V-1' };

test('a background save may say how many photos are still to come; stored as sent, 0 when it does not say', async () => {
  const { syncSectionSchema } = await import('./inspections.schemas');
  const { sectionCreateData } = await import('./inspections.service');
  const waiting = syncSectionSchema.parse({ ...top, section: { ...section, pendingPhotos: 3 } });
  assert.equal(sectionCreateData(waiting.section).pendingPhotos, 3);
  const all = syncSectionSchema.parse({ ...top, section });
  assert.equal(sectionCreateData(all.section).pendingPhotos, 0);
  assert.throws(() => syncSectionSchema.parse({ ...top, section: { ...section, pendingPhotos: -1 } }));
  assert.throws(() => syncSectionSchema.parse({ ...top, section: { ...section, pendingPhotos: 1.5 } }));
});

test('the owner tag is kept by the background save and the final submit', async () => {
  const { syncSectionSchema, submitInspectionSchema } = await import('./inspections.schemas');
  assert.equal(syncSectionSchema.parse({ ...top, ownerId: 'u-1', section }).ownerId, 'u-1');
  assert.equal(submitInspectionSchema.parse({ ...top, ownerId: 'u-1', sections: [section] }).ownerId, 'u-1');
  assert.equal(submitInspectionSchema.parse({ ...top, sections: [section] }).ownerId, undefined);
});

test("a save tagged with another inspector is refused (403 NOT_YOUR_DRAFT); one with no tag or one's own is not", async () => {
  const { assertOwnDraft, NOT_YOUR_DRAFT } = await import('./holder');
  assert.doesNotThrow(() => assertOwnDraft('u-1', 'u-1'));
  assert.doesNotThrow(() => assertOwnDraft('u-1', undefined));
  assert.doesNotThrow(() => assertOwnDraft('u-1', ''));
  assert.throws(() => assertOwnDraft('u-1', 'u-2'), (e: { statusCode?: number; status?: number; code?: string }) => (e.statusCode ?? e.status) === 403 && e.code === NOT_YOUR_DRAFT);
});

test('section save, submit and discard all check the owner tag before anything else', async () => {
  const { inspectionsController } = await import('./inspections.controller');
  const call = (handler: (req: never, res: never, next: never) => unknown, body: object) =>
    new Promise<{ code?: string }>((resolve) => {
      const req = { user: { id: 'u-1', role: 'INSPECTOR' }, params: { id: '33333333-3333-4333-8333-333333333333' }, body };
      const res = { status: () => res, json: () => resolve({}), end: () => resolve({}) };
      void handler(req as never, res as never, ((err: { code?: string }) => resolve(err ?? {})) as never);
    });
  for (const h of [inspectionsController.syncSection, inspectionsController.submit, inspectionsController.discard]) {
    const err = await call(h as never, { ...top, ownerId: 'u-2', section, sections: [section] });
    assert.equal(err.code, 'NOT_YOUR_DRAFT');
  }
});
