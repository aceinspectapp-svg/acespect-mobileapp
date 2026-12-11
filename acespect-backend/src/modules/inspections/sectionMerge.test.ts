import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://u:p@localhost:5432/app?schema=public';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

// Keep the review on resubmit (sectionMerge.ts): how "changed" is decided, and what happens to each section. The database side and every
// real write path are in sectionMerge.flow.test.ts.

const P1 = '/api/v1/media/11111111-1111-4111-8111-111111111111';
const P2 = '/api/v1/media/22222222-2222-4222-8222-222222222222';
const P3 = '/api/v1/media/33333333-3333-4333-8333-333333333333';

// A realistic answer tree: groups, repeating instances, "Other" typed inline, photos at several levels, numbers, booleans, empty answers.
const ANSWERS = {
  inScope: 'yes',
  condition: 'satisfactory_with_typical_wear_and_tear',
  sides: {
    front: { inScope: 'yes', cladding: ['timber_is_cracked', '__other__:sagging soffit'], claddingPhotos: [P1], notes: 'Crack above window' },
    left: { inScope: 'no' },
  },
  rooms: [
    { name: 'Kitchen', floor: 'tiles', defects: [{ type: 'crack', widthMm: 2, photos: [P2] }], fixed: true },
    { name: 'Bathroom', floor: 'tiles', defects: [], fixed: false },
  ],
  extraNotes: '',
  count: 0,
};

const section = (over: Record<string, unknown> = {}) => ({
  key: 'elevations', name: 'Elevations', icon: '', order: 3, status: 'complete' as const, reportText: 'Generated text.', fields: { a: 1 },
  answers: ANSWERS as Record<string, unknown>, photos: [P1, P3], damages: [] as never[], ...over,
});

const stored = (over: Record<string, unknown> = {}) => ({
  id: 'sec-1', key: 'elevations', name: 'Elevations', order: 3, reviewStatus: 'APPROVED' as const, reviewComment: '', reportText: 'Reviewed text.',
  textEdits: {}, excludedPhotoUrls: [], photoMeta: {}, changedInRound: null, previousReview: null,
  answers: ANSWERS, fields: { a: 1 }, photos: [P1, P3], damages: [], ...over,
});

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const signed = (u: string, e = 1700000000) => `${u}?e=${e}&s=abcDEF_-123`;

test('a photo is its id: a signed link, an absolute link and the plain path are the same photo', async () => {
  const { canonical } = await import('./sectionMerge');
  const id = '11111111-1111-4111-8111-111111111111';
  assert.equal(canonical(P1), `media:${id}`);
  assert.equal(canonical(signed(P1)), `media:${id}`);
  assert.equal(canonical(`https://api.example.com${P1}?e=1&s=x`), `media:${id}`);
  assert.equal(canonical(P1.toUpperCase().replace('/API/V1/MEDIA/', '/api/v1/media/')), `media:${id}`);
});

test('noise is ignored: key order, null / "" / [] / {} / missing, surrounding spaces', async () => {
  const { sectionFingerprint } = await import('./sectionMerge');
  const a = sectionFingerprint({ answers: { x: 'one', y: ['a'], z: null, w: '', v: [], u: {} }, photos: [P1] });
  const b = sectionFingerprint({ answers: { y: ['a'], x: '  one ' }, photos: [signed(P1)] });
  assert.equal(a, b);
  // Nested too.
  assert.equal(sectionFingerprint({ answers: { g: { b: 2, a: 1, c: '' } } }), sectionFingerprint({ answers: { g: { a: 1, b: 2 } } }));
});

test('with an answer tree, what the apps work out from it is ignored: report text, fields, defect list, status, name, icon, order', async () => {
  const { sectionFingerprint } = await import('./sectionMerge');
  const base = sectionFingerprint(section());
  assert.equal(sectionFingerprint(section({ reportText: 'Different wording of the same answers.', fields: { other: 'x' }, status: 'partial', name: 'Renamed', icon: 'E', order: 9 })), base);
  assert.equal(sectionFingerprint(section({ damages: [{ type: 'Damage', location: 'x', direction: '', widthMm: 0, lengthMm: 0, notes: '', photos: [P2], order: 0 }] })), base);
});

test('every real change is caught: an answer, a nested answer, an instance added, a photo added / removed / reordered / replaced', async () => {
  const { sectionFingerprint } = await import('./sectionMerge');
  const base = sectionFingerprint(section());
  const tweak = (f: (a: typeof ANSWERS) => void) => { const a = clone(ANSWERS); f(a); return sectionFingerprint(section({ answers: a })); };
  assert.notEqual(tweak((a) => { a.condition = 'poor'; }), base, 'answer');
  assert.notEqual(tweak((a) => { a.sides.front.notes = 'Crack above door'; }), base, 'nested text');
  assert.notEqual(tweak((a) => { a.sides.front.cladding.push('rot'); }), base, 'choice added');
  assert.notEqual(tweak((a) => { a.rooms.push({ name: 'Laundry', floor: 'vinyl', defects: [], fixed: false }); }), base, 'instance added');
  assert.notEqual(tweak((a) => { a.rooms[0]!.fixed = false; }), base, 'boolean');
  assert.notEqual(tweak((a) => { a.count = 1; }), base, 'number');
  assert.notEqual(tweak((a) => { a.extraNotes = 'Now something'; }), base, 'empty -> text');
  assert.notEqual(tweak((a) => { a.rooms[0]!.defects[0]!.photos = [P3]; }), base, 'photo in the answers replaced');
  assert.notEqual(sectionFingerprint(section({ photos: [P1, P3, P2] })), base, 'photo added');
  assert.notEqual(sectionFingerprint(section({ photos: [P1] })), base, 'photo removed');
  assert.notEqual(sectionFingerprint(section({ photos: [P3, P1] })), base, 'photos reordered (the report prints them in order)');
});

test('an old section with no answer tree is compared by its fields and defects (defect order by its order, 0 = no measurement)', async () => {
  const { sectionFingerprint } = await import('./sectionMerge');
  const d = (over: Record<string, unknown>) => ({ type: 'Crack', location: 'Wall', direction: '', widthMm: 0, lengthMm: 0, notes: '', photos: [P1], order: 0, ...over });
  const a = { answers: null, fields: { wall: 'brick', reportTextOverride: true }, photos: [], damages: [d({ order: 1, type: 'B' }), d({ order: 0, type: 'A' })] };
  const b = { answers: undefined, fields: { wall: 'brick' }, photos: [], damages: [d({ order: 0, type: 'A' }), d({ order: 1, type: 'B', widthMm: undefined })] };
  assert.equal(sectionFingerprint(a), sectionFingerprint(b));
  assert.notEqual(sectionFingerprint({ ...b, fields: { wall: 'render' } }), sectionFingerprint(a));
  assert.notEqual(sectionFingerprint({ ...b, damages: [d({ type: 'A' })] }), sectionFingerprint(a));
  // Gaining an answer tree is a change (safe default).
  assert.notEqual(sectionFingerprint({ ...b, answers: { wall: 'brick' } }), sectionFingerprint(a));
});

// ---- a save with no edits, from each write path, is never "changed" ---------------------------------------------------------------------

test('no edits, phone (background save and final submit): the returned copy, opened on the phone and sent back, matches what is stored', async () => {
  const { sectionFingerprint } = await import('./sectionMerge');
  const { signMediaLinks, stripMediaSignatures } = await import('../../lib/mediaLinks');
  const db = stored();
  // The server sends it signed (GET /inspections/:id/returned); the phone downloads each photo to a local file and swaps the link for it
  // (utils/returnedDraft.ts withLocalPhotos), and registers each file as already uploaded under /api/v1/media/<id>, so what it sends
  // back carries the plain link again. The phone's own derivation of report text / fields / defects is different noise.
  const sent = signMediaLinks(clone({ answers: db.answers, photos: db.photos }));
  const local = JSON.parse(JSON.stringify(sent).replace(/\/api\/v1\/media\/([0-9a-f-]{36})\?[^"]*/g, 'file:///docs/returned-$1.jpg')) as typeof sent;
  const uploadedBack = JSON.parse(JSON.stringify(local).replace(/file:\/\/\/docs\/returned-([0-9a-f-]{36})\.jpg/g, '/api/v1/media/$1')) as typeof sent;
  const payload = stripMediaSignatures({ ...section(), ...uploadedBack, reportText: 'Phone wording', fields: { phone: true }, status: 'complete' });
  assert.equal(sectionFingerprint(payload), sectionFingerprint(db));
});

test('no edits, web inspector editor: the section as the API gives it, re-derived and sent back whole, matches what is stored', async () => {
  const { sectionFingerprint } = await import('./sectionMerge');
  const { signMediaLinks, stripMediaSignatures } = await import('../../lib/mediaLinks');
  const db = stored();
  // GET /web/inspections/:id gives signed links; the editor sends answers and photos back as it got them, with report text / fields /
  // defects worked out again from the answers and `order` set to the position (InspectorFormEditor buildSectionsPayload); the
  // stripSignedMediaLinks middleware removes the signatures before the save.
  const fromApi = signMediaLinks(clone({ answers: db.answers, photos: db.photos }));
  const payload = stripMediaSignatures({ key: db.key, name: db.name, icon: '', order: 0, status: 'complete', reportText: 'Re-derived', fields: { derived: 1 }, answers: fromApi.answers, photos: fromApi.photos, damages: [{ type: 'Damage', location: '', direction: '', widthMm: 0, lengthMm: 0, notes: '', photos: [], order: 0 }] });
  assert.equal(sectionFingerprint(payload), sectionFingerprint(db));
  // ...and even if the signatures were NOT stripped, it is still the same content.
  assert.equal(sectionFingerprint({ ...payload, answers: fromApi.answers, photos: fromApi.photos }), sectionFingerprint(db));
});

// ---- the plan -----------------------------------------------------------------------------------------------------------------------------

test('unchanged keeps its review; changed goes back for review (first change in the round keeps what the reviewer had); new is marked', async () => {
  const { planMerge } = await import('./sectionMerge');
  const db = [
    stored(),
    stored({ id: 'sec-2', key: 'fences', name: 'Fences', order: 4, reviewComment: 'Check the gate', textEdits: { lines: [{ from: 'a', to: 'b' }] } }),
  ];
  const changedFences = section({ key: 'fences', name: 'Fences', answers: { ...ANSWERS, condition: 'poor' } });
  const steps = planMerge(db as never, [section(), changedFences, section({ key: 'pool', name: 'Pool' })] as never, 2, true);
  assert.deepEqual(steps.map((s) => [s.kind, 'stored' in s ? s.stored.key : s.incoming.key]), [['keep', 'elevations'], ['change', 'fences'], ['create', 'pool']]);
  assert.equal((steps[0] as { refreshContent: boolean }).refreshContent, false, 'reviewed: its report text (the reviewer\'s) is kept');
  assert.equal((steps[1] as { snapshot: boolean }).snapshot, true);
  assert.equal((steps[2] as { mark: boolean }).mark, true);
  // A later save in the same round must not overwrite what the reviewer had with a half-way version.
  const again = planMerge([{ ...db[1]!, changedInRound: 2 }] as never, [changedFences] as never, 2, true);
  assert.equal((again[0] as { snapshot: boolean }).snapshot, false);
});

test('removed: only on a whole-inspection save, recorded only after a review; the background save of one section never removes', async () => {
  const { planMerge } = await import('./sectionMerge');
  const db = [stored(), stored({ id: 'sec-2', key: 'pool', name: 'Pool', order: 5 })];
  assert.deepEqual(planMerge(db as never, [section()] as never, 1, false).map((s) => s.kind), ['keep'], 'partial save');
  const full = planMerge(db as never, [section()] as never, 1, true);
  assert.deepEqual(full.map((s) => [s.kind, 'record' in s ? s.record : null]), [['keep', null], ['remove', true]]);
  assert.deepEqual(planMerge(db as never, [section()] as never, 0, true).map((s) => [s.kind, 'record' in s ? s.record : null]), [['keep', null], ['remove', false]], 'first draft');
});

test('a first draft (round 0) is never marked, and an unreviewed section takes the incoming report text as before', async () => {
  const { planMerge } = await import('./sectionMerge');
  const fresh = stored({ reviewStatus: 'PENDING' });
  const [keep] = planMerge([fresh] as never, [section()] as never, 0, true);
  assert.equal(keep!.kind, 'keep');
  assert.equal((keep as { refreshContent: boolean }).refreshContent, true);
  const [create] = planMerge([] as never, [section()] as never, 0, true);
  assert.equal((create as { mark: boolean }).mark, false);
  const [change] = planMerge([fresh] as never, [section({ photos: [P2] })] as never, 0, true);
  assert.equal((change as { snapshot: boolean }).snapshot, false);
});

test('an old double save (the same section twice) keeps the first and drops the copy, unrecorded', async () => {
  const { planMerge } = await import('./sectionMerge');
  const steps = planMerge([stored(), stored({ id: 'dup', order: 7 })] as never, [section()] as never, 1, false);
  assert.deepEqual(steps.map((s) => [s.kind, 'stored' in s ? s.stored.id : '', 'record' in s ? s.record : null]), [['keep', 'sec-1', null], ['remove', 'dup', false]]);
});

test('what counts as the reviewer having done something to a section', async () => {
  const { hasReview } = await import('./sectionMerge');
  const none = { reviewStatus: 'PENDING' as const, reviewComment: '', textEdits: {}, excludedPhotoUrls: [], photoMeta: {}, fields: {}, damages: [] };
  assert.equal(hasReview(none), false);
  assert.equal(hasReview({ ...none, reviewStatus: 'APPROVED' }), true);
  assert.equal(hasReview({ ...none, reviewStatus: 'REVISION_REQUESTED' }), true);
  assert.equal(hasReview({ ...none, reviewComment: 'x' }), true);
  assert.equal(hasReview({ ...none, textEdits: { lines: [{ from: 'a', to: 'b' }] } }), true);
  assert.equal(hasReview({ ...none, excludedPhotoUrls: [P1] }), true);
  assert.equal(hasReview({ ...none, photoMeta: { x: { size: 'large' } } }), true);
  assert.equal(hasReview({ ...none, fields: { reportTextOverride: true } }), true);
  assert.equal(hasReview({ ...none, damages: [{ excludedPhotoUrls: [P1] }] as never }), true);
});

test('excluded photos and photo notes are kept for the photos still in the section, dropped for the ones that went', async () => {
  const { keptPhotoChoices, photoIdsIn } = await import('./sectionMerge');
  const still = photoIdsIn(section({ photos: [P1], answers: { x: [P2] } }));
  assert.deepEqual([...still].sort(), ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']);
  const kept = keptPhotoChoices({ excludedPhotoUrls: [P1, P3, signed(P2)], photoMeta: { '11111111-1111-4111-8111-111111111111': { size: 'large' }, '33333333-3333-4333-8333-333333333333': { size: 'small' } } }, still);
  assert.deepEqual(kept.excludedPhotoUrls, [P1, signed(P2)]);
  assert.deepEqual(kept.photoMeta, { '11111111-1111-4111-8111-111111111111': { size: 'large' } });
});
