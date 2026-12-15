/**
 * Continue on another device, end to end through the real app (routes, sign-in, Prisma) against a real PostgreSQL database. Skipped unless
 * TEST_DATABASE_URL points at a local scratch database that has had `prisma migrate deploy` run on it. It creates its own users and
 * inspections, tagged by a unique suffix, and removes them afterwards.
 *
 * Two phones (A and B) and the web portal, one inspector:
 * - one phone at a time: signing in on B signs A out (401 SIGNED_IN_ELSEWHERE, also when A renews its sign-in); the web portal, reviewers
 *   and admins are not affected; with the switch off nobody is signed out;
 * - switching A -> B -> A -> B, each time carrying on from the latest server copy (in-progress, continue, states);
 * - a save, submit or discard based on an older copy is refused (409 STALE_COPY) and changes nothing; a phone resending its own save is not;
 * - the web draft save is checked the same way; a return raises the save number; "submitted from phone" is recorded.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

test('one phone at a time, and carrying on from the latest copy on any device', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  process.env.SINGLE_MOBILE_SESSION = 'on';
  process.env.RATE_LIMIT_OFF = '1';
  const { prisma } = await import('../../lib/prisma');
  const { createApp } = await import('../../app');
  const { env } = await import('../../config/env');
  const { hashPassword } = await import('../../utils/password');
  const { clearAuthCache } = await import('../../middleware/auth');
  const { returnToInspector } = await import('../web/returnToInspector.service');

  const tag = `cd${Date.now()}`;
  const password = 'Correct-Horse-9';
  const hash = await hashPassword(password);
  const mk = (n: string, role: 'INSPECTOR' | 'REVIEWER' = 'INSPECTOR') =>
    prisma.user.create({ data: { email: `${tag}-${n}@example.test`, name: `${tag} ${n}`, role, passwordHash: hash } });
  const [insp, reviewer, other] = [await mk('insp'), await mk('rev', 'REVIEWER'), await mk('other')];

  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  type Res = { status: number; body: Record<string, any> };
  const raw = async (method: string, path: string, body: unknown, headers: Record<string, string>): Promise<Res> => {
    const res = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : {} };
  };
  /** A signed-in device: a phone (with its own install id) or the web portal. */
  interface Device { name: string; client: 'mobile' | 'web'; deviceId: string; access: string; refresh: string }
  const signIn = async (who: { email: string }, name: string, client: 'mobile' | 'web' = 'mobile', deviceId = name): Promise<Device> => {
    const r = await raw('POST', '/auth/login', { email: who.email, password }, { 'X-App-Client': client, 'X-App-Device': name });
    assert.equal(r.status, 200, `sign-in on ${name}: ${JSON.stringify(r.body)}`);
    return { name, client, deviceId, access: r.body.accessToken, refresh: r.body.refreshToken };
  };
  const call = (d: Device, method: string, path: string, body?: unknown) =>
    raw(method, path, body, { Authorization: `Bearer ${d.access}`, 'X-App-Client': d.client });
  const renew = (d: Device) => raw('POST', '/auth/refresh', { refreshToken: d.refresh }, d.client === 'web' ? { 'X-App-Client': 'web' } : {});

  const top = { inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}` };
  const sec = (key: string, note: string) => ({ key, name: key, icon: '', order: 1, status: 'complete', reportText: '', fields: { note }, answers: { note }, photos: [], damages: [], pendingPhotos: 0 });
  const save = (d: Device, id: string, key: string, note: string, baseSaveNumber?: number) =>
    call(d, 'PUT', `/inspections/${id}/sync`, { ...top, ownerId: insp.id, section: sec(key, note), deviceId: d.deviceId, ...(baseSaveNumber === undefined ? {} : { baseSaveNumber }) });
  const row = (id: string) => prisma.inspection.findUniqueOrThrow({ where: { id }, include: { sections: true } });
  const noteOf = async (id: string, key: string) => ((await row(id)).sections.find((s) => s.key === key)?.fields as { note?: string } | undefined)?.note;
  const ids: string[] = [];

  try {
    // ── One phone at a time ──
    const A = await signIn(insp, 'Phone A');
    const W = await signIn(insp, 'Web', 'web');
    assert.equal((await call(A, 'GET', '/inspections/assigned')).status, 200);
    const B = await signIn(insp, 'Phone B');
    clearAuthCache(); // the check also works across server processes (each keeps its own 20-second cache)
    const outA = await call(A, 'GET', '/inspections/assigned');
    assert.equal(outA.status, 401);
    assert.equal(outA.body.error?.code, 'SIGNED_IN_ELSEWHERE');
    assert.equal((await renew(A)).body.error?.code, 'SIGNED_IN_ELSEWHERE', 'phone A cannot renew its sign-in either');
    assert.equal((await call(B, 'GET', '/inspections/assigned')).status, 200);
    assert.equal((await call(W, 'GET', '/auth/me')).status, 200, 'the web portal is not affected');
    const W2 = await renew(W);
    assert.equal(W2.status, 200, 'and the web portal can renew its sign-in');
    const u = await prisma.user.findUniqueOrThrow({ where: { id: insp.id } });
    assert.equal(u.mobileDevice, 'Phone B');
    assert.ok(u.mobileSignedInAt);
    // Phone B renewing keeps it signed in (the same phone sign-in).
    const B2 = await renew(B);
    assert.equal(B2.status, 200);
    B.access = B2.body.accessToken; B.refresh = B2.body.refreshToken;
    assert.equal((await call(B, 'GET', '/inspections/assigned')).status, 200);

    // Reviewers are not affected: signed in on two phones at once.
    const R1 = await signIn(reviewer, 'Reviewer phone 1');
    await signIn(reviewer, 'Reviewer phone 2');
    clearAuthCache();
    assert.equal((await call(R1, 'GET', '/auth/me')).status, 200);
    // With the switch off, nobody is signed out.
    (env as { SINGLE_MOBILE_SESSION: string }).SINGLE_MOBILE_SESSION = 'off';
    const O1 = await signIn(other, 'Other phone 1');
    await signIn(other, 'Other phone 2');
    clearAuthCache();
    assert.equal((await call(O1, 'GET', '/auth/me')).status, 200);
    (env as { SINGLE_MOBILE_SESSION: string }).SINGLE_MOBILE_SESSION = 'on';

    // ── A -> B -> A -> B, each time from the latest server copy ──
    let A1 = await signIn(insp, 'Phone A');
    const id = randomUUID();
    ids.push(id);
    let r = await save(A1, id, 'driveway', 'cracked');
    assert.equal(r.status, 200);
    assert.equal(r.body.saveNumber, 1);
    r = await save(A1, id, 'fences', 'leaning', 1);
    assert.equal(r.body.saveNumber, 2);

    let B1 = await signIn(insp, 'Phone B');
    clearAuthCache();
    // Phone A's save arriving after B signed in is refused before anything is stored.
    assert.equal((await save(A1, id, 'driveway', 'late from A', 2)).body.error?.code, 'SIGNED_IN_ELSEWHERE');
    assert.equal(await noteOf(id, 'driveway'), 'cracked');
    const list = await call(B1, 'GET', '/inspections/in-progress');
    const listed = (list.body.inspections as { id: string; saveNumber: number; sections: number; lastSavedFrom: string; lastSavedAt: string }[]).find((i) => i.id === id);
    assert.ok(listed, 'listed as unfinished for phone B');
    assert.equal(listed!.saveNumber, 2);
    assert.equal(listed!.sections, 2);
    assert.equal(listed!.lastSavedFrom, 'phone');
    assert.ok(listed!.lastSavedAt);
    let full = await call(B1, 'GET', `/inspections/${id}/continue`);
    assert.equal(full.status, 200);
    assert.equal(full.body.inspection.saveNumber, 2);
    assert.equal(full.body.inspection.returnedAt, null);
    assert.deepEqual(full.body.inspection.sections.map((s: { key: string }) => s.key).sort(), ['driveway', 'fences']);
    assert.equal((await save(B1, id, 'roof', 'tiles slipped', 2)).body.saveNumber, 3);

    for (let round = 0; round < 2; round++) {
      // Back on A: its copy (number 2) is older than the server's. Its saves are refused; it continues from the server's copy.
      A1 = await signIn(insp, 'Phone A');
      clearAuthCache();
      const states = await call(A1, 'POST', '/inspections/states', { ids: [id], deviceId: A1.deviceId });
      const s = states.body.states[id];
      assert.equal(s.state, 'draft');
      assert.equal(s.byThisPhone, false);
      const latest = s.saveNumber as number;
      const stale = await save(A1, id, 'driveway', 'old copy from A', 2);
      assert.equal(stale.status, 409);
      assert.equal(stale.body.error?.code, 'STALE_COPY');
      assert.equal(stale.body.error?.details?.saveNumber, latest);
      assert.equal(await noteOf(id, 'driveway'), round === 0 ? 'cracked' : 'from B again');
      full = await call(A1, 'GET', `/inspections/${id}/continue`);
      assert.equal(full.body.inspection.saveNumber, latest);
      assert.equal((await save(A1, id, 'driveway', `from A round ${round}`, latest)).body.saveNumber, latest + 1);

      // And B again.
      B1 = await signIn(insp, 'Phone B');
      clearAuthCache();
      assert.equal((await call(A1, 'GET', '/auth/me')).body.error?.code, 'SIGNED_IN_ELSEWHERE');
      full = await call(B1, 'GET', `/inspections/${id}/continue`);
      assert.equal(full.body.inspection.saveNumber, latest + 1);
      assert.equal(full.body.inspection.sections.find((x: { key: string }) => x.key === 'driveway').fields.note, `from A round ${round}`);
      assert.equal((await save(B1, id, 'driveway', 'from B again', latest + 1)).body.saveNumber, latest + 2);
    }

    // A save whose answer was lost, sent again by the same phone, is that phone's own: not an older copy.
    const n = (await row(id)).saveNumber;
    assert.equal((await save(B1, id, 'fences', 'resend', n)).body.saveNumber, n + 1);
    assert.equal((await save(B1, id, 'fences', 'resend', n)).body.saveNumber, n + 2);
    const states = await call(B1, 'POST', '/inspections/states', { ids: [id, randomUUID()], deviceId: B1.deviceId });
    assert.equal(states.body.states[id].byThisPhone, true);
    assert.equal(Object.values(states.body.states).filter((x) => (x as { state: string }).state === 'gone').length, 1, 'one never on the server');

    // ── The web portal's draft save ──
    const now = (await row(id)).saveNumber;
    const webStale = await call(W, 'PATCH', `/inspections/${id}`, { notes: 'from the web', baseSaveNumber: now - 1, deviceId: 'web' });
    assert.equal(webStale.status, 409);
    assert.equal(webStale.body.error?.code, 'STALE_COPY');
    assert.equal((await row(id)).notes, '');
    assert.equal((await call(W, 'PATCH', `/inspections/${id}`, { notes: 'from the web', baseSaveNumber: now, deviceId: 'web' })).status, 200);
    assert.equal((await row(id)).saveNumber, now + 1);
    const fromWeb = ((await call(B1, 'GET', '/inspections/in-progress')).body.inspections as { id: string; lastSavedFrom: string }[]).find((i) => i.id === id);
    assert.equal(fromWeb?.lastSavedFrom, 'web');
    // Phone B's copy is now older than the web's: refused.
    assert.equal((await save(B1, id, 'roof', 'B after web', now)).body.error?.code, 'STALE_COPY');

    // ── Submit and discard based on an older copy ──
    const sNow = (await row(id)).saveNumber;
    const subStale = await call(B1, 'POST', '/inspections/submit', { ...top, id, ownerId: insp.id, sections: [sec('driveway', 'x')], baseSaveNumber: sNow - 1, deviceId: B1.deviceId });
    assert.equal(subStale.body.error?.code, 'STALE_COPY');
    assert.equal((await row(id)).submittedFromPhoneAt, null);
    const discStale = await call(B1, 'POST', `/inspections/${id}/discard`, { ownerId: insp.id, baseSaveNumber: sNow - 1, deviceId: B1.deviceId });
    assert.equal(discStale.status, 409);
    assert.equal(discStale.body.error?.code, 'STALE_COPY');
    assert.ok(await prisma.inspection.findUnique({ where: { id } }), 'the newer work stays');

    // The current copy submits: "submitted from phone" is recorded, it leaves "unfinished", and other phones see it as submitted.
    const sub = await call(B1, 'POST', '/inspections/submit', { ...top, id, ownerId: insp.id, sections: [sec('driveway', 'final'), sec('fences', 'final')], baseSaveNumber: sNow, deviceId: B1.deviceId });
    assert.ok(sub.status < 300, JSON.stringify(sub.body));
    assert.ok((await row(id)).submittedFromPhoneAt);
    assert.ok(!((await call(B1, 'GET', '/inspections/in-progress')).body.inspections as { id: string }[]).some((i) => i.id === id));
    assert.equal((await call(B1, 'POST', '/inspections/states', { ids: [id] })).body.states[id].state, 'submitted');

    // A discard based on the current copy removes it.
    const gone = randomUUID();
    ids.push(gone);
    const g = await save(B1, gone, 'driveway', 'to discard');
    const disc = await call(B1, 'POST', `/inspections/${gone}/discard`, { ownerId: insp.id, baseSaveNumber: g.body.saveNumber, deviceId: B1.deviceId });
    assert.equal(disc.body.discarded, true);

    // ── A return raises the save number: a phone's copy from before is older ──
    const ret = randomUUID();
    ids.push(ret);
    await save(B1, ret, 'driveway', 'before return');
    await prisma.inspection.update({ where: { id: ret }, data: { status: 'SUBMITTED', submittedAt: new Date(), reviewerId: reviewer.id } });
    const beforeReturn = (await row(ret)).saveNumber;
    await returnToInspector(ret, { id: reviewer.id, role: 'REVIEWER' } as never, 'Fix the driveway');
    assert.equal((await row(ret)).saveNumber, beforeReturn + 1);
    assert.equal((await save(B1, ret, 'driveway', 'old copy', beforeReturn)).body.error?.code, 'STALE_COPY');
    const re = await call(B1, 'GET', `/inspections/${ret}/returned-edit`);
    assert.equal(re.body.inspection.saveNumber, beforeReturn + 1, 'the returned copy says which copy it is');
    assert.equal((await save(B1, ret, 'driveway', 'fixed', beforeReturn + 1)).status, 200, 'returned jobs keep working');
  } finally {
    server.close();
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    await prisma.reviewJob.deleteMany({ where: { inspectionId: { in: ids } } }).catch(() => undefined);
    await prisma.inspectionHistory.deleteMany({ where: { inspectionId: { in: ids } } }).catch(() => undefined);
    await prisma.inspection.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    await prisma.refreshToken.deleteMany({ where: { userId: { in: [insp.id, reviewer.id, other.id] } } });
    await prisma.user.deleteMany({ where: { id: { in: [insp.id, reviewer.id, other.id] } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
