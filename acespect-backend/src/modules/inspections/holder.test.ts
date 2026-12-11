import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgresql://u:p@localhost:5432/app?schema=public';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

// Who may change a draft: the inspector holding it (holder.ts). The routes: sendTo.flow.test.ts.
test('the holder is the inspector it was passed to, else the one who did it; the one who did it gets the final 409', async () => {
  const { holderOf, assertHolder, WITH_OTHER_INSPECTOR, WITH_OTHER_INSPECTOR_MESSAGE } = await import('./holder');
  assert.equal(holderOf({ inspectorId: 'a' }), 'a');
  assert.equal(holderOf({ inspectorId: 'a', withInspectorId: null }), 'a');
  assert.equal(holderOf({ inspectorId: 'a', withInspectorId: 'b' }), 'b');
  assert.doesNotThrow(() => assertHolder({ inspectorId: 'a' }, 'a'));
  assert.doesNotThrow(() => assertHolder({ inspectorId: 'a', withInspectorId: 'b' }, 'b'));
  assert.throws(() => assertHolder({ inspectorId: 'a', withInspectorId: 'b' }, 'a'), (e: { statusCode?: number; status?: number; code?: string; message: string }) =>
    (e.statusCode ?? e.status) === 409 && e.code === WITH_OTHER_INSPECTOR && e.message === WITH_OTHER_INSPECTOR_MESSAGE);
  assert.throws(() => assertHolder({ inspectorId: 'a', withInspectorId: 'b' }, 'c', 'nope'), (e: { statusCode?: number; status?: number; message: string }) => (e.statusCode ?? e.status) === 403 && e.message === 'nope');
  assert.throws(() => assertHolder({ inspectorId: 'a' }, 'c'), (e: { statusCode?: number; status?: number }) => (e.statusCode ?? e.status) === 403);
});
