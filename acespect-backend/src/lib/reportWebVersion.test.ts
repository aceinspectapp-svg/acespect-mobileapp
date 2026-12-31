import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';

process.env.DATABASE_URL ||= 'postgresql://x:x@localhost:5432/x';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

/** A website that answers /version.json with `answer` (status, body), counting the requests. */
async function site(answer: () => { status: number; body: string; delayMs?: number }) {
  const seen: string[] = [];
  const server = http.createServer((req, res) => {
    seen.push(req.url ?? '');
    const a = answer();
    setTimeout(() => {
      res.writeHead(a.status, { 'Content-Type': 'application/json' });
      res.end(a.body);
    }, a.delayMs ?? 0);
  });
  await new Promise<void>((r) => server.listen(0, r));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, seen, close: () => new Promise((r) => server.close(r)) };
}

test('the website build version is read from WEB_APP_URL/version.json, fresh each time; anything else is "cannot be read" (null)', async () => {
  const { env } = await import('../config/env');
  const { reportWebVersion } = await import('./reportWebVersion');
  const before = env.WEB_APP_URL;
  let answer = { status: 200, body: JSON.stringify({ version: 'a'.repeat(64) }) } as { status: number; body: string; delayMs?: number };
  const s = await site(() => answer);
  try {
    env.WEB_APP_URL = s.origin; // with a trailing slash, as it may be set
    assert.equal(await reportWebVersion.read(), 'a'.repeat(64));
    answer = { status: 200, body: JSON.stringify({ version: 'b'.repeat(64) }) };
    assert.equal(await reportWebVersion.read(), 'b'.repeat(64), 'a new deploy is seen at once');
    assert.equal(s.seen.length, 2);
    assert.ok(s.seen.every((u) => u.startsWith('/version.json?at=')), 'asked past any cache');
    for (const bad of [
      { status: 404, body: '{}' }, // an older website, without the file
      { status: 200, body: '<!doctype html><html></html>' }, // the site's page instead (a fallback rewrite)
      { status: 200, body: JSON.stringify({ version: 'not a version' }) },
      { status: 200, body: JSON.stringify({}) },
      { status: 500, body: '' },
    ]) {
      answer = bad;
      assert.equal(await reportWebVersion.read(), null, `${bad.status} ${bad.body.slice(0, 30)}`);
    }
  } finally {
    env.WEB_APP_URL = before;
    await s.close();
  }
  // No answer at all.
  env.WEB_APP_URL = 'http://127.0.0.1:9';
  try {
    assert.equal(await reportWebVersion.read(), null);
  } finally {
    env.WEB_APP_URL = before;
  }
});
