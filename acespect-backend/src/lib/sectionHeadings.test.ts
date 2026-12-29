// Item 13: the report's headings per inspection (sectionHeadings.ts) and the request that sets one (web.schemas sectionHeadingSchema).
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://x:x@localhost:5432/x';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

test('stored headings: only non-empty text; a section named by its edited heading, else its own name', async () => {
  const { storedHeadings, sectionHeadingOf } = await import('./sectionHeadings');
  assert.deepEqual(storedHeadings({ garage: 'Garage and Carport', roof: '  ', x: 3, 'PART::Floors': 'Warehouse floors' }), { garage: 'Garage and Carport', 'PART::Floors': 'Warehouse floors' });
  assert.deepEqual(storedHeadings(null), {});
  assert.deepEqual(storedHeadings(['a']), {});
  assert.equal(sectionHeadingOf({ garage: 'Garage and Carport' }, 'garage', 'Garage / Carport / Sheds'), 'Garage and Carport');
  assert.equal(sectionHeadingOf({ garage: 'Garage and Carport' }, 'roof', 'Roof Covering & Chimneys'), 'Roof Covering & Chimneys');
  assert.equal(sectionHeadingOf({}, null, 'Roof'), 'Roof');
});

test('set, change and reset one heading; the template\'s own text again is a reset; no change is null', async () => {
  const { withHeading } = await import('./sectionHeadings');
  const set = withHeading({}, 'garage', 'Garage', '  Garage   and Carport ');
  assert.deepEqual(set, { garage: 'Garage and Carport' }, 'spaces tidied');
  assert.equal(withHeading(set!, 'garage', 'Garage', 'Garage and Carport'), null, 'the same: nothing to save');
  assert.deepEqual(withHeading(set!, 'garage', 'Garage', null), {}, 'reset');
  assert.deepEqual(withHeading(set!, 'garage', 'Garage', 'Garage'), {}, "the template's own text: reset");
  assert.equal(withHeading({}, 'garage', 'Garage', null), null, 'reset of one never set: nothing to save');
});

test('the request: a heading can never be empty or only spaces; null resets', async () => {
  const { sectionHeadingSchema } = await import('../modules/web/web.schemas');
  assert.equal(sectionHeadingSchema.safeParse({ slot: 'garage', template: 'Garage', text: 'Garage and Carport' }).success, true);
  assert.equal(sectionHeadingSchema.safeParse({ slot: 'garage', template: 'Garage', text: null }).success, true);
  for (const text of ['', '   ', '\n\t']) {
    const r = sectionHeadingSchema.safeParse({ slot: 'garage', template: 'Garage', text });
    assert.equal(r.success, false, JSON.stringify(text));
    assert.match(JSON.stringify(r.error?.issues), /A heading cannot be empty/);
  }
  assert.equal(sectionHeadingSchema.safeParse({ slot: 'garage', template: 'Garage', text: 'x'.repeat(201) }).success, false, 'at most 200 characters');
  assert.equal(sectionHeadingSchema.safeParse({ slot: '', template: 'Garage', text: 'x' }).success, false);
});

test('the sections a heading is printed in: its own section, or every section carrying the part line', async () => {
  const { headingSections } = await import('./sectionHeadings');
  const sections = [
    { key: 'garage_carport_sheds', reportText: 'PART::Garage/Carport/Loading Bay\n\nA carport.\n\nPART::Sheds' },
    { key: 'internal_areas', reportText: 'PART::Sheds\n\nA shed office.' },
    { key: 'roof_chimneys', reportText: 'Metal roof. PART::Sheds is not a line of its own here.' },
  ];
  assert.deepEqual(headingSections('roof_chimneys', sections).map((s) => s.key), ['roof_chimneys']);
  assert.deepEqual(headingSections('PART::Sheds', sections).map((s) => s.key), ['garage_carport_sheds', 'internal_areas']);
  assert.deepEqual(headingSections('PART::Garage/Carport/Loading Bay', sections).map((s) => s.key), ['garage_carport_sheds']);
  assert.deepEqual(headingSections('nope', sections), []);
  assert.deepEqual(headingSections('PART::Made up', sections), []);
});
