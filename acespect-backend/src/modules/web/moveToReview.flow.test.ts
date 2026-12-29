/**
 * "Move to review", through the real app (routes, sign-in, roles, Prisma, history, audit trail, mail outbox) against a real local PostgreSQL
 * database: an admin sends a returned inspection for review when its inspector has not. Skipped unless TEST_DATABASE_URL points at a scratch
 * database that has had `prisma migrate deploy` run on it. It makes its own users and inspections and removes them afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

test('an admin moves a returned inspection to review; nobody else can, and only a returned one', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  process.env.AZURE_STORAGE_ACCOUNT_NAME = '';
  process.env.AZURE_STORAGE_CONNECTION_STRING = '';
  const { prisma } = await import('../../lib/prisma');
  const { createApp } = await import('../../app');
  const { signAccessToken } = await import('../../utils/jwt');
  const { outbox } = await import('../../lib/mailer');

  const tag = `mv${Date.now()}`;
  const roles = { admin: 'ADMIN', rev: 'REVIEWER', a: 'INSPECTOR', b: 'INSPECTOR' } as const;
  type Who = keyof typeof roles;
  const u = Object.fromEntries(await Promise.all(Object.entries(roles).map(async ([k, role]) => [k, await prisma.user.create({ data: { email: `${tag}-${k}@example.test`, name: `${tag} ${k}`, role, houspectAccess: true, passwordHash: 'x' } })]))) as Record<Who, { id: string; email: string; name: string | null }>;
  const token = (who: Who) => signAccessToken({ sub: u[who].id, role: roles[who], tv: 0 }, 15);
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  type Json = Record<string, unknown>;
  const call = async (who: Who, method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token(who)}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : {}) as Json };
  };
  const code = (r: { body: Json }) => (r.body.error as { code?: string } | undefined)?.code;
  const top = { inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC ${tag}` };
  const make = (over: Json = {}) => prisma.inspection.create({
    data: {
      ...top, inspectorId: u.a.id, reviewerId: u.rev.id, address: '1 Test St', status: 'SUBMITTED', submittedAt: new Date('2026-12-01T00:00:00Z'),
      sections: { create: [
        { key: 'job-info', name: 'Job Information', order: 0, status: 'COMPLETE', reportText: '', fields: {}, photos: [] },
        { key: 'driveway', name: 'Driveway', order: 1, status: 'COMPLETE', reportText: 'Driveway text', fields: {}, answers: { condition: 'good' }, photos: [], reviewStatus: 'REVISION_REQUESTED', reviewComment: 'Look again' },
        { key: 'fences', name: 'Fences', order: 2, status: 'COMPLETE', reportText: 'Fences text', fields: {}, answers: { condition: 'good' }, photos: [], reviewStatus: 'APPROVED' },
      ] },
      ...over,
    } as never,
  });
  const read = (id: string) => prisma.inspection.findUniqueOrThrow({ where: { id }, include: { sections: { orderBy: { order: 'asc' } } } });
  const move = (who: Who, id: string) => call(who, 'POST', `/web/inspections/${id}/move-to-review`);
  const ids: string[] = [];

  try {
    const first = await make();
    ids.push(first.id);

    // Not one that is in review, nor a draft that was never sent.
    assert.deepEqual([(await move('admin', first.id)).status, code(await move('admin', first.id))], [409, 'NOT_WITH_INSPECTOR']);
    const neverSent = await make({ status: 'DRAFT', submittedAt: null, reviewerId: null });
    ids.push(neverSent.id);
    assert.deepEqual([(await move('admin', neverSent.id)).status, code(await move('admin', neverSent.id))], [409, 'NOT_SENT']);
    assert.equal((await read(neverSent.id)).status, 'DRAFT');
    assert.equal((await move('admin', '00000000-0000-4000-8000-000000000000')).status, 404);

    // Sent in from the phone, which leaves it a draft: an admin moves it on, and it waits for a reviewer.
    const phone = await make({ status: 'DRAFT', submittedAt: null, reviewerId: null, submittedFromPhoneAt: new Date() });
    ids.push(phone.id);
    await prisma.section.updateMany({ where: { inspectionId: phone.id }, data: { reviewStatus: 'PENDING' } });
    const fromPhone = await move('admin', phone.id);
    assert.deepEqual([fromPhone.status, (fromPhone.body.inspection as { status: string }).status], [200, 'submitted']);
    const phoneRow = await read(phone.id);
    assert.deepEqual([phoneRow.status, phoneRow.version, phoneRow.returnCount, !!phoneRow.submittedAt], ['SUBMITTED', phone.version, 0, true]);
    assert.equal(await prisma.inspectionHistory.count({ where: { inspectionId: phone.id } }), 0, 'it never had a round');
    assert.match((await prisma.auditEvent.findFirst({ where: { inspectionId: phone.id, action: 'inspection.move_to_review' } }))?.message ?? '', /had sent it from the phone/);

    // Returned; its inspector corrects one section from the phone and never sends it back.
    assert.equal((await call('rev', 'POST', `/web/inspections/${first.id}/return-to-inspector`, { reason: 'Retake the driveway photos' })).status, 200);
    assert.equal((await call('a', 'PUT', `/inspections/${first.id}/sync`, { ...top, section: { key: 'driveway', name: 'Driveway', icon: '', order: 1, status: 'complete', reportText: 'Driveway corrected', fields: {}, answers: { condition: 'fair' }, photos: [], damages: [] } })).status, 200);
    const before = await read(first.id);
    assert.deepEqual([before.status, before.returnCount], ['DRAFT', 1]);

    // Nobody but an admin: not its reviewer, not its inspector.
    for (const who of ['rev', 'a', 'b'] as const) assert.equal((await move(who, first.id)).status, 403, who);
    assert.equal((await read(first.id)).status, 'DRAFT', 'nothing changed');

    outbox.length = 0;
    const done = await move('admin', first.id);
    assert.equal(done.status, 200);
    const shown = done.body.inspection as { status: string; returned: unknown; reviewerId: string; sections: { key: string; reviewStatus: string }[] };
    assert.deepEqual([shown.status, shown.returned, shown.reviewerId], ['in-review', null, u.rev.id], 'in review again, with the reviewer it had');
    const after = await read(first.id);
    assert.deepEqual([after.status, after.returnedAt, after.returnedById, after.returnReason, after.returnRevisions, after.withInspectorId], ['SUBMITTED', null, null, null, null, null]);
    assert.ok(after.submittedAt! > before.submittedAt!, 'sent for review now');
    assert.equal(after.version, before.version + 1);
    assert.equal(after.saveNumber, before.saveNumber + 1, 'a copy left on a phone is older now');
    assert.deepEqual(after.sections.map((s) => [s.key, s.reportText, s.reviewStatus, s.changedInRound]), [
      ['job-info', '', 'PENDING', null], ['driveway', 'Driveway corrected', 'PENDING', 1], ['fences', 'Fences text', 'APPROVED', null],
    ], 'what the inspector saved is in it; an unchanged section keeps its approval');
    assert.equal(await prisma.reviewJob.count({ where: { inspectionId: first.id, version: after.version } }), 1, 'the automatic review is queued');

    // Both are told: the inspector that unsaved phone changes are not in it, the reviewer that it is back.
    const toInspector = outbox.filter((m) => m.to === u.a.email);
    assert.equal(toInspector.length, 1);
    assert.match(toInspector[0]!.subject, /moved to review by the office/);
    assert.match(toInspector[0]!.text, /not included/);
    assert.match(outbox.find((m) => m.to === u.rev.email)?.subject ?? '', /back in review/);

    // The reviewer carries on; the inspector's phone can no longer change it, and sending it "again" is not an error.
    const driveway = after.sections.find((s) => s.key === 'driveway')!;
    assert.equal((await call('rev', 'PATCH', `/web/sections/${driveway.id}`, { reviewStatus: 'approved' })).status, 200);
    assert.equal((await call('a', 'PUT', `/inspections/${first.id}/sync`, { ...top, section: { key: 'fences', name: 'Fences', icon: '', order: 2, status: 'complete', reportText: 'Late', fields: {}, answers: { condition: 'poor' }, photos: [], damages: [] } })).status, 409);
    assert.equal((await call('a', 'POST', `/inspections/${first.id}/finalize`)).status, 202);
    assert.equal((await read(first.id)).sections.find((s) => s.key === 'fences')!.reportText, 'Fences text');
    assert.deepEqual([(await move('admin', first.id)).status, code(await move('admin', first.id))], [409, 'NOT_WITH_INSPECTOR'], 'twice does nothing');

    // The history says who moved it and whose changes they were.
    const history = (await call('rev', 'GET', `/web/inspections/${first.id}/history`)).body as { events: { kind: string; round: number; by: { name: string }; from: { name: string } | null; changes: { changed: { key: string }[] } }[]; people: { editors: { by: { name: string }; changed: string[] }[]; withInspector: unknown } };
    assert.deepEqual(history.events.map((e) => [e.kind, e.round, e.by.name, e.from?.name ?? null]), [['RETURNED', 1, `${tag} rev`, null], ['RESUBMITTED', 1, `${tag} admin`, `${tag} a`]]);
    assert.deepEqual(history.events[1]!.changes.changed.map((c) => c.key), ['driveway']);
    assert.deepEqual(history.people.editors.map((e) => [e.by.name, e.changed]), [[`${tag} a`, ['Driveway']]], 'the inspector made the changes, not the admin');
    assert.equal(history.people.withInspector, null);
    const trail = await prisma.auditEvent.findFirst({ where: { inspectionId: first.id, action: 'inspection.move_to_review' } });
    assert.ok(trail, 'in the audit trail');
    assert.equal(trail!.actorId, u.admin.id);

    // One sent to another inspector, with no reviewer: taken back from them, and it waits unassigned.
    const second = await make({ reviewerId: null });
    ids.push(second.id);
    await prisma.section.updateMany({ where: { inspectionId: second.id }, data: { reviewStatus: 'PENDING' } }); // nobody has started reviewing it
    assert.equal((await call('admin', 'POST', `/web/inspections/${second.id}/send-to`, { userId: u.b.id, reason: 'B is on site' })).status, 200);
    outbox.length = 0;
    const moved = await move('admin', second.id);
    assert.equal(moved.status, 200);
    assert.deepEqual([(moved.body.inspection as { status: string }).status, (moved.body.inspection as { withInspectorId: unknown }).withInspectorId], ['submitted', null]);
    assert.deepEqual(outbox.map((m) => m.to), [u.b.email], 'the one who had it is told');
    assert.equal((await call('b', 'POST', `/inspections/${second.id}/finalize`)).status, 403, 'they no longer have it');
  } finally {
    server.close();
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    await prisma.reviewJob.deleteMany({ where: { inspectionId: { in: ids } } }).catch(() => undefined);
    await prisma.inspection.deleteMany({ where: { id: { in: ids } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
