/**
 * "Send to…" end to end through the real app (routes, sign-in, roles, Prisma, the original-reviewer trigger) against a real PostgreSQL
 * database. Skipped unless TEST_DATABASE_URL points at a local scratch database that has had `prisma migrate deploy` run on it. It creates
 * its own users and inspection, tagged by a unique suffix, and removes them afterwards.
 *
 * Inspector A does it -> reviewer R1 approves -> sent to inspector B (A read-only, not on A's Returned list, A's phone gets 409
 * WITH_OTHER_INSPECTOR, report blocked) -> B changes one section and sends it back (only that section to review again, B recorded) ->
 * sent to reviewer R2 (direct, approvals kept, open transfer request cancelled) -> R2 returns it (always to A) -> resubmitted -> sent to
 * inspector C -> C is switched off -> handed back to A, with a history entry. The report's inspector is A throughout.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;
type Json = Record<string, unknown>;

test('send to another inspector or reviewer: who holds it, who can change it, the rounds and the history', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('../../lib/prisma');
  const { createApp } = await import('../../app');
  const { signAccessToken } = await import('../../utils/jwt');

  const tag = `st${Date.now()}`;
  const mk = (key: string, role: 'ADMIN' | 'REVIEWER' | 'INSPECTOR', extra: Json = {}) => prisma.user.create({ data: { email: `${tag}-${key}@example.test`, name: `${tag} ${key}`, role, passwordHash: 'x', ...extra } });
  const u = {
    admin: await mk('admin', 'ADMIN'), r1: await mk('r1', 'REVIEWER'), r2: await mk('r2', 'REVIEWER'),
    a: await mk('a', 'INSPECTOR'), b: await mk('b', 'INSPECTOR'), c: await mk('c', 'INSPECTOR'),
    qcOnly: await mk('qc', 'INSPECTOR', { houspectAccess: false }), off: await mk('off', 'INSPECTOR', { isActive: false }),
  };
  const id = randomUUID();
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (who: keyof typeof u, method: string, path: string, body?: unknown) => {
    const user = u[who];
    const res = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${signAccessToken({ sub: user.id, role: user.role, tv: 0 }, 15)}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as Json };
  };
  const ok = async (who: keyof typeof u, method: string, path: string, body?: unknown) => {
    const r = await call(who, method, path, body);
    assert.ok(r.status < 300, `${who} ${method} ${path} -> ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    return r.body;
  };
  const code = (r: { body: Json }) => (r.body.error as { code?: string } | undefined)?.code;

  const top = { inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}`, address: '1 Test St' };
  const sec = (key: string, name: string, order: number, answers: Json) => ({ key, name, icon: '', order, status: 'complete', reportText: `${name} text`, fields: {}, answers, photos: [], damages: [] });
  const sections = [sec('job-info', 'Job Information', 0, { jobNo: top.jobNo }), sec('elevations', 'Elevations', 1, { condition: 'fair' }), sec('fences', 'Fences', 2, { material: 'timber' })];
  const insp = () => prisma.inspection.findUniqueOrThrow({ where: { id } });
  const byKey = async () => Object.fromEntries((await prisma.section.findMany({ where: { inspectionId: id } })).map((s) => [s.key, s]));
  const returnedIds = async (who: keyof typeof u) => ((await ok(who, 'GET', '/inspections/returned')).inspections as { id: string; originalInspector: string | null }[]);
  const history = async (who: keyof typeof u = 'admin') => (await ok(who, 'GET', `/web/inspections/${id}/history`)) as { round: number; people: Json; events: { kind: string; round: number; by: { name: string } | null; to: { name: string } | null; reason: string; changes: Json }[] };
  const approveAll = async (who: keyof typeof u) => { for (const s of Object.values(await byKey())) await ok(who, 'PATCH', `/web/sections/${s.id}`, { reviewStatus: 'approved' }); };

  try {
    // ---- A does it, R1 has it and approves it --------------------------------------------------------------------------------------
    await ok('a', 'POST', '/inspections/submit', { ...top, id, sections });
    await ok('a', 'POST', `/inspections/${id}/finalize`);
    await prisma.inspection.update({ where: { id }, data: { reviewerId: u.r1.id } });
    assert.equal((await insp()).originalReviewerId, u.r1.id, 'the trigger remembers the first reviewer');
    await approveAll('r1');

    // ---- who it can go to; who may send; what is refused -----------------------------------------------------------------------------
    const targets = ((await ok('r1', 'GET', `/web/inspections/${id}/send-targets`)).targets as { id: string; role: string }[]);
    const tids = targets.map((t) => t.id);
    for (const k of ['b', 'c', 'r2'] as const) assert.ok(tids.includes(u[k].id), `${k} is offered`);
    for (const k of ['a', 'r1', 'qcOnly', 'off', 'admin'] as const) assert.ok(!tids.includes(u[k].id), `${k} is not offered`);
    assert.deepEqual(targets.filter((t) => [u.b.id, u.r2.id].includes(t.id)).map((t) => t.role), ['inspector', 'reviewer'], 'inspectors first, with their role');
    assert.equal(code(await call('r1', 'POST', `/web/inspections/${id}/send-to`, { userId: u.b.id, reason: '  ' })), 'REASON_REQUIRED');
    assert.equal(code(await call('r1', 'POST', `/web/inspections/${id}/send-to`, { userId: u.a.id, reason: 'x' })), 'USE_RETURN');
    assert.equal(code(await call('r1', 'POST', `/web/inspections/${id}/send-to`, { userId: u.qcOnly.id, reason: 'x' })), 'BAD_TARGET');
    assert.equal(code(await call('r1', 'POST', `/web/inspections/${id}/send-to`, { userId: u.off.id, reason: 'x' })), 'BAD_TARGET');
    assert.equal(code(await call('r1', 'POST', `/web/inspections/${id}/send-to`, { userId: u.r1.id, reason: 'x' })), 'SAME_ASSIGNEE');
    assert.equal((await call('r2', 'POST', `/web/inspections/${id}/send-to`, { userId: u.b.id, reason: 'x' })).status, 403, 'not their inspection');
    assert.equal((await call('a', 'POST', `/web/inspections/${id}/send-to`, { userId: u.b.id, reason: 'x' })).status, 403, 'inspectors cannot');

    // ---- sent to inspector B ---------------------------------------------------------------------------------------------------------
    const asked = await ok('r2', 'POST', `/web/inspections/${id}/transfer-requests`);
    await ok('r1', 'POST', `/web/inspections/${id}/send-to`, { userId: u.b.id, reason: 'B knows this site' });
    let i = await insp();
    assert.deepEqual([i.status, i.withInspectorId, i.inspectorId, i.reviewerId, i.returnCount], ['DRAFT', u.b.id, u.a.id, u.r1.id, 1]);
    const reqId = ((asked.request ?? asked) as { id: string }).id;
    assert.equal((await prisma.inspectionTransferRequest.findUniqueOrThrow({ where: { id: reqId } })).status, 'CANCELLED', 'the open transfer request is cancelled');
    const blocked = await call('r1', 'GET', `/inspections/${id}/report.pdf`);
    assert.equal(blocked.status, 409, 'no report while it is with an inspector');
    assert.equal(((blocked.body.error as { details: Json }).details).reason, 'with-inspector');

    // A: read-only on the web, not on their phone's Returned list, their phone's saves get the final 409.
    assert.ok(!(await returnedIds('a')).some((x) => x.id === id));
    assert.equal((await call('a', 'GET', `/web/inspections/${id}`)).status, 200, 'A still sees it');
    for (const [m, p, b] of [['PUT', `/inspections/${id}/sync`, { ...top, section: sections[1] }], ['POST', '/inspections/submit', { ...top, id, sections }], ['PATCH', `/inspections/${id}`, { sections }], ['POST', `/inspections/${id}/finalize`, undefined], ['GET', `/inspections/${id}/returned-edit`, undefined]] as const) {
      const r = await call('a', m, p, b);
      assert.deepEqual([r.status, code(r), (r.body.error as { message?: string }).message], [409, 'WITH_OTHER_INSPECTOR', 'This inspection was passed to another inspector.'], `A ${m} ${p}`);
    }
    assert.equal((await call('c', 'PUT', `/inspections/${id}/sync`, { ...top, section: sections[1] })).status, 403, 'anyone else: 403');
    assert.equal((await call('c', 'GET', `/web/inspections/${id}`)).status, 404);

    // B: on their Returned list (with whose it is), on their web dashboard; changes Fences only and sends it back.
    const listed = (await returnedIds('b')).find((x) => x.id === id);
    assert.equal(listed?.originalInspector, `${tag} a`);
    assert.equal((await call('b', 'GET', `/web/inspections/${id}`)).status, 200);
    await ok('b', 'GET', `/inspections/${id}/returned-edit`);
    await ok('b', 'PUT', `/inspections/${id}/sync`, { ...top, section: sec('fences', 'Fences', 2, { material: 'colorbond' }) });
    await ok('b', 'POST', '/inspections/submit', { ...top, id, sections: [sections[0], sections[1], sec('fences', 'Fences', 2, { material: 'colorbond' })] });
    await ok('b', 'POST', `/inspections/${id}/finalize`);
    i = await insp();
    assert.deepEqual([i.status, i.withInspectorId, i.inspectorId, i.reviewerId], ['SUBMITTED', null, u.a.id, u.r1.id], 'back to the same reviewer; A is still the inspector of record');
    let k = await byKey();
    assert.deepEqual([k.elevations!.reviewStatus, k.fences!.reviewStatus, k.fences!.changedInRound, k.fences!.changedById], ['APPROVED', 'PENDING', 1, u.b.id]);
    assert.equal((await call('b', 'POST', `/inspections/${id}/finalize`)).status, 202, 'B retrying the finalize is still a success');
    assert.ok(!(await returnedIds('b')).some((x) => x.id === id));

    let h = await history('r1');
    assert.deepEqual(h.events.map((e) => [e.kind, e.round]), [['SENT_TO_INSPECTOR', 1], ['RESUBMITTED', 1]]);
    assert.deepEqual([h.events[0]!.to?.name, h.events[0]!.reason], [`${tag} b`, 'B knows this site']);
    assert.deepEqual(h.people, {
      originalInspector: { id: u.a.id, name: `${tag} a`, role: 'INSPECTOR' }, withInspector: null,
      originalReviewer: { id: u.r1.id, name: `${tag} r1`, role: 'REVIEWER' }, currentReviewer: { id: u.r1.id, name: `${tag} r1`, role: 'REVIEWER' },
      editors: [{ round: 1, by: { id: u.b.id, name: `${tag} b`, role: 'INSPECTOR' }, changed: ['Fences'], added: [], removed: [], at: (h.people.editors as { at: string }[])[0]!.at }],
    });

    // ---- sent to reviewer R2: straight away, approvals kept, same round --------------------------------------------------------------
    await prisma.inspectionTransferRequest.create({ data: { inspectionId: id, fromReviewerId: u.r1.id, toReviewerId: u.r2.id } });
    const toR2 = await ok('r1', 'POST', `/web/inspections/${id}/send-to`, { userId: u.r2.id, reason: 'On leave tomorrow' });
    assert.equal(toR2.inspection, null, 'R1 can no longer open it');
    i = await insp();
    assert.deepEqual([i.status, i.reviewerId, i.originalReviewerId, i.returnCount], ['SUBMITTED', u.r2.id, u.r1.id, 1]);
    assert.equal(await prisma.inspectionTransferRequest.count({ where: { inspectionId: id, status: 'PENDING' } }), 0);
    k = await byKey();
    assert.deepEqual([k.elevations!.reviewStatus, k.fences!.reviewStatus], ['APPROVED', 'PENDING'], 'R2 continues where R1 was');
    assert.equal((await call('r1', 'GET', `/web/inspections/${id}`)).status, 403);
    h = await history('r2');
    assert.deepEqual(h.events.at(-1) && [h.events.at(-1)!.kind, h.events.at(-1)!.round, h.events.at(-1)!.to?.name], ['SENT_TO_REVIEWER', 1, `${tag} r2`]);
    assert.deepEqual([(h.people.originalReviewer as Json).name, (h.people.currentReviewer as Json).name], [`${tag} r1`, `${tag} r2`]);

    // ---- R2 returns it: always to A, round 2; A resubmits; then sent to C, who is switched off: handed back to A -------------------
    await approveAll('r2');
    await ok('r2', 'POST', `/web/inspections/${id}/return-to-inspector`, { reason: 'One more photo' });
    i = await insp();
    assert.deepEqual([i.withInspectorId, i.returnCount], [null, 2]);
    assert.ok((await returnedIds('a')).some((x) => x.id === id && x.originalInspector === null));
    await ok('a', 'POST', `/inspections/${id}/finalize`);
    await ok('r2', 'POST', `/web/inspections/${id}/send-to`, { userId: u.c.id, reason: 'C to finish it' });
    assert.equal((await insp()).returnCount, 3, 'no limit on rounds');
    assert.deepEqual((await history()).people.withInspector, { id: u.c.id, name: `${tag} c`, role: 'INSPECTOR' });
    await ok('admin', 'POST', `/web/users/${u.c.id}/deactivate`, { reason: 'left' });
    i = await insp();
    assert.deepEqual([i.status, i.withInspectorId, i.returnCount], ['DRAFT', null, 3], 'handed back to A, still a draft in the same round');
    assert.ok((await returnedIds('a')).some((x) => x.id === id));
    h = await history();
    assert.deepEqual([h.events.at(-1)!.kind, h.events.at(-1)!.to?.name], ['HANDED_BACK', `${tag} a`]);
    assert.match(h.events.at(-1)!.reason, /was switched off/);
    assert.deepEqual((h.people.withInspector as Json).name, `${tag} a`);
    assert.equal((await insp()).inspectorId, u.a.id, 'the report keeps A as its inspector');
    assert.equal((await call('r1', 'GET', `/web/inspections/${id}/history`)).status, 403, 'R1 no longer holds it');

    // The audit trail has every send.
    const actions = (await prisma.auditEvent.findMany({ where: { inspectionId: id }, select: { action: true } })).map((e) => e.action);
    for (const a of ['inspection.send_to_inspector', 'inspection.send_to_reviewer', 'inspection.handed_back']) assert.ok(actions.includes(a), a);
  } finally {
    server.close();
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    await prisma.reviewJob.deleteMany({ where: { inspectionId: id } }).catch(() => undefined);
    await prisma.inspection.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(u).map((x) => x.id) } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
