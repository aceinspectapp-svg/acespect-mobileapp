import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { startApp } from './load.mjs';

// The phone's audit events reach the server's audit log (POST /audit/client-events). The server takes only the actions in
// acespect-backend/src/modules/audit/phoneActions.ts, and refuses an upload holding any other. Same file in acespect-mobile and acespect-ios.

const here = dirname(fileURLToPath(import.meta.url));
const src = resolve(process.env.APP_SRC ?? join(here, '../src'));
const listFile = resolve(here, '../../acespect-backend/src/modules/audit/phoneActions.ts');
// The list is plain JavaScript (no imports, no types): loaded as it is.
const { PHONE_ACTION } = await import(`data:text/javascript,${encodeURIComponent(readFileSync(listFile, 'utf8'))}`);

const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
});

test('every action the phone records is one the server takes', () => {
  const recorded = new Map(); // action -> where
  const dynamic = [];
  for (const f of files(src)) {
    const text = readFileSync(f, 'utf8');
    for (const m of text.matchAll(/\brecordEvent\(\s*([^,)]*)/g)) {
      const arg = m[1].trim();
      const lit = /^'([^']*)'$|^"([^"]*)"$/.exec(arg);
      if (lit) recorded.set(lit[1] ?? lit[2], relative(src, f));
      else if (!/^action: string$/.test(arg)) dynamic.push(`${relative(src, f)}: recordEvent(${arg}`);
    }
  }
  // services/problemReport.ts names its events from two lists, or `app.<words>`; nothing else may name an action at run time.
  assert.deepEqual(dynamic, ['services/problemReport.ts: recordEvent(STEP_ACTION[step] ?? slug(step', 'services/problemReport.ts: recordEvent(PROBLEM_ACTION[where] ?? slug(where'],
    'an action named at run time: add it to this test so it is checked too');
  const report = readFileSync(join(src, 'services/problemReport.ts'), 'utf8');
  for (const list of ['PROBLEM_ACTION', 'STEP_ACTION']) {
    const body = report.slice(report.indexOf(`const ${list}`), report.indexOf('};', report.indexOf(`const ${list}`)));
    for (const m of body.matchAll(/:\s*'([^']+)'/g)) recorded.set(m[1], `services/problemReport.ts ${list}`);
  }
  assert.match(report, /const slug = \(s: string\) => `app\.\$\{/, 'the run-time names are app.<words>');
  recorded.set('app.some_step_note', 'services/problemReport.ts slug');

  assert.ok(recorded.size > 30, `found ${recorded.size} actions`);
  const refusedByServer = [...recorded].filter(([a]) => !PHONE_ACTION.test(a)).map(([a, f]) => `${a} (${f})`);
  assert.deepEqual(refusedByServer, [], 'the server would refuse these: add them to acespect-backend/src/modules/audit/phoneActions.ts');
  for (const a of ['signout.unsent', 'inspection.exit', 'inspection.exit_unexpected']) assert.ok(recorded.has(a), a);
  assert.equal(PHONE_ACTION.test('inspection.finalize'), false, 'server actions stay server-only');
});

// ─── A refused upload never costs the valid events in it ───

const GOOD = ['draft.resumed', 'signout.unsent'];
const refusal = (details) => Object.assign(new Error('Request failed with status code 400'), { response: { status: 400, data: { error: { code: 'BAD_REQUEST', message: 'Validation failed', details } } } });

/** A phone whose server takes only the allowed actions; `answer` says how it refuses an upload holding others. */
async function phone(answer) {
  const ui = await startApp((n) => {
    n.posts.length = 0;
    n.online = true;
    n.handle = (method, url, body) => {
      if (url !== '/audit/client-events') return undefined;
      if (!n.online) throw new Error('Network Error');
      const bad = body.events.map((e, index) => ({ index, id: e.id, action: e.action })).filter((e) => !PHONE_ACTION.test(e.action));
      if (bad.length) throw refusal(answer === 'names' ? { events: ['Invalid'], invalidEvents: bad.map(({ index, id }) => ({ index, id, reason: 'action: Invalid' })) } : { events: ['Invalid'] });
      return { accepted: body.events.length };
    };
  });
  ui.delivered = () => ui.native.posts.filter((p) => p.url === '/audit/client-events').flatMap((p) => p.body.events.map((e) => e.action));
  ui.record = () => {
    ui.recordEvent('draft.resumed', { message: 'one' });
    ui.recordEvent('not_allowed.thing', { message: 'bad' });
    ui.recordEvent('signout.unsent', { message: 'two' });
  };
  ui.flush = () => ui.act(async () => { await ui.flushEvents(); });
  return ui;
}

for (const answer of ['names', 'does not say']) {
  test(`the server refuses an upload and ${answer} which events are invalid: only those are dropped, the rest are sent`, async () => {
    const ui = await phone(answer);
    ui.record();
    await ui.flush();
    const got = ui.delivered();
    for (const a of GOOD) assert.ok(got.includes(a), `${a} was sent`);
    assert.ok(!got.includes('not_allowed.thing'));
    // Nothing is left waiting: the invalid one is not sent for ever, the valid ones not twice.
    const before = ui.native.posts.length;
    await ui.flush();
    assert.equal(ui.native.posts.length, before);
    assert.equal(got.filter((a) => a === 'draft.resumed').length, 1);
    await ui.stop();
  });
}

test('no connection: nothing is dropped, and all of it is sent once there is one', async () => {
  const ui = await phone('names');
  ui.native.online = false;
  ui.record();
  await ui.flush();
  assert.deepEqual(ui.delivered(), []);
  ui.native.online = true;
  await ui.flush();
  for (const a of GOOD) assert.ok(ui.delivered().includes(a), a);
  await ui.stop();
});
