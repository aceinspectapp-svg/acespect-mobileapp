import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientEventsSchema, invalidClientEvents } from './audit.service';

// Which actions a phone may record (POST /audit/client-events). Nothing is stored here: only the request check is used.

const batch = (action: string, metadata: Record<string, unknown> = {}) => ({
  sentAt: new Date().toISOString(),
  events: [{ id: 'f0c1d2e3-a4b5-4c6d-8e7f-0123456789ab', at: new Date().toISOString(), action, metadata }],
});

test('where the inspector left an inspection is accepted from the phone', () => {
  for (const action of ['inspection.exit', 'inspection.exit_unexpected']) {
    const parsed = clientEventsSchema.safeParse(batch(action, { sectionKey: 'elevations', how: 'back', unsentSections: 2, unsentPhotos: 5, minutesInInspection: 12 }));
    assert.ok(parsed.success, action);
  }
});

test('other inspection actions stay server-only, and the phone kinds still pass', () => {
  for (const action of ['inspection.finalize', 'inspection.submit', 'inspection.exit.other', 'inspection.exited']) {
    assert.equal(clientEventsSchema.safeParse(batch(action)).success, false, action);
  }
  for (const action of ['app.start', 'submit.queued_after_sync', 'sync.not_a_draft', 'photo.captured', 'signout.unsent', 'inspection.continued', 'returned.opened', 'returned.download_failed']) {
    assert.ok(clientEventsSchema.safeParse(batch(action)).success, action);
  }
});

test('a refused upload names its invalid events, and only those', () => {
  const ok = (id: string, action: string) => ({ id, at: new Date().toISOString(), action });
  const body = {
    sentAt: new Date().toISOString(),
    events: [
      ok('a0c1d2e3-a4b5-4c6d-8e7f-0123456789ab', 'app.start'),
      ok('b0c1d2e3-a4b5-4c6d-8e7f-0123456789ab', 'inspection.finalize'),
      ok('c0c1d2e3-a4b5-4c6d-8e7f-0123456789ab', 'signout.unsent'),
      { id: 'not-a-uuid', at: new Date().toISOString(), action: 'app.start' },
    ],
  };
  assert.equal(clientEventsSchema.safeParse(body).success, false);
  const bad = invalidClientEvents(body);
  assert.deepEqual(bad.map((b) => [b.index, b.id]), [[1, 'b0c1d2e3-a4b5-4c6d-8e7f-0123456789ab'], [3, 'not-a-uuid']]);
  assert.match(bad[0]!.reason, /^action:/);
  assert.deepEqual(invalidClientEvents({ sentAt: 'x' }), []);
});
