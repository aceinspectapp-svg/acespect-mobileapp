import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clientEventsSchema } from './audit.service';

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
  for (const action of ['app.start', 'submit.queued_after_sync', 'sync.not_a_draft', 'photo.captured']) {
    assert.ok(clientEventsSchema.safeParse(batch(action)).success, action);
  }
});
