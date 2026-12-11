/**
 * Keep the review on resubmit, end to end through the real app (routes, sign-in, roles, media-link signing and stripping, Prisma) against a
 * real PostgreSQL database. Skipped unless TEST_DATABASE_URL points at a local scratch database that has had `prisma migrate deploy` run
 * on it. It creates its own users, photos and inspection, tagged by a unique suffix, and removes them afterwards.
 *
 * One inspection goes: phone background saves -> phone submit -> finalize -> reviewed (approved, comments, text edits, excluded photos,
 * photo notes) -> returned -> saved with NO edits from every write path (nothing may change) -> real changes from every write path ->
 * finalize (the round's history) -> returned and resubmitted again with no changes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

type Json = Record<string, unknown>;

test('a resubmitted inspection keeps the review of every section that did not change, through every write path', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('../../lib/prisma');
  const { createApp } = await import('../../app');
  const { signAccessToken } = await import('../../utils/jwt');

  const tag = `kr${Date.now()}`;
  const mk = (role: 'ADMIN' | 'REVIEWER' | 'INSPECTOR') => prisma.user.create({ data: { email: `${tag}-${role.toLowerCase()}@example.test`, name: `${tag} ${role}`, role, passwordHash: 'x' } });
  const [admin, reviewer, inspector] = [await mk('ADMIN'), await mk('REVIEWER'), await mk('INSPECTOR')];
  const photoIds = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await prisma.photo.createMany({ data: photoIds.map((id) => ({ id, contentType: 'image/jpeg', data: Buffer.from('x') })) });
  const [P1, P2, P3, P4] = photoIds.map((id) => `/api/v1/media/${id}`) as [string, string, string, string];
  const id = randomUUID();

  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const users = { ADMIN: admin, REVIEWER: reviewer, INSPECTOR: inspector } as const;
  const call = async (role: keyof typeof users, method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${signAccessToken({ sub: users[role].id, role, tv: 0 }, 15)}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as Json };
  };
  const ok = async (role: keyof typeof users, method: string, path: string, body?: unknown) => {
    const r = await call(role, method, path, body);
    assert.ok(r.status < 300, `${role} ${method} ${path} -> ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
    return r.body;
  };

  const top = { inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}`, address: '1 Test St' };
  const sec = (key: string, name: string, order: number, answers: Json, photos: string[]) => ({ key, name, icon: '', order, status: 'complete', reportText: `${name}: generated on the phone.`, fields: { from: 'phone' }, answers, photos, damages: [] });
  const ELEV = { inScope: 'yes', sides: { front: { cladding: ['timber_is_cracked', '__other__:sagging soffit'], claddingPhotos: [P1] } }, notes: 'Crack above window' };
  const FENCE = { inScope: 'yes', material: 'timber', condition: 'fair', photos: [P2] };
  const POOL = { inScope: 'yes', fenceCompliant: false };
  const job = sec('job-info', 'Job Information', 0, { jobNo: top.jobNo }, []);
  const elev = sec('elevations', 'Elevations', 1, ELEV, [P1, P3]);
  const fence = sec('fences', 'Fences', 2, FENCE, [P2]);
  const pool = sec('pool', 'Pool / Spa', 3, POOL, []);

  const rows = () => prisma.section.findMany({ where: { inspectionId: id }, orderBy: { order: 'asc' }, include: { damages: true } });
  const byKey = async () => Object.fromEntries((await rows()).map((s) => [s.key, s]));

  try {
    // ---- the first draft: background saves, then the final submit -------------------------------------------------------------------
    for (const s of [job, elev, fence, pool]) await ok('INSPECTOR', 'PUT', `/inspections/${id}/sync`, { ...top, section: s });
    const idsAfterSync = Object.fromEntries((await rows()).map((s) => [s.key, s.id]));
    await ok('INSPECTOR', 'POST', '/inspections/submit', { ...top, id, sections: [job, elev, fence, pool] });
    const afterSubmit = await rows();
    assert.equal(afterSubmit.length, 4);
    for (const s of afterSubmit) {
      assert.equal(s.id, idsAfterSync[s.key], `${s.key}: the same row, not deleted and written again`);
      assert.equal(s.changedInRound, null, 'a first draft is never marked');
    }
    await ok('INSPECTOR', 'POST', `/inspections/${id}/finalize`);
    await prisma.inspection.update({ where: { id }, data: { reviewerId: reviewer.id } });

    // ---- reviewed ------------------------------------------------------------------------------------------------------------------
    const k0 = await byKey();
    for (const s of Object.values(k0)) await ok('REVIEWER', 'PATCH', `/web/sections/${s.id}`, { reviewStatus: 'approved' });
    // Reopen to edit, then approve again (an approved section's photos cannot be changed).
    await ok('REVIEWER', 'PATCH', `/web/sections/${k0.elevations!.id}`, { reviewStatus: 'pending' });
    await ok('REVIEWER', 'PATCH', `/web/sections/${k0.elevations!.id}`, { reportText: 'Elevations: the reviewer\'s wording.', reviewComment: 'Wording tidied', excludedPhotoUrls: [P1, P3], photoMeta: { [photoIds[0]!]: { size: 'large' }, [photoIds[2]!]: { size: 'standard' } } });
    await ok('REVIEWER', 'PATCH', `/web/sections/${k0.elevations!.id}`, { reviewStatus: 'approved' });
    await ok('REVIEWER', 'PATCH', `/web/sections/${k0.fences!.id}`, { reviewStatus: 'revision-requested', reviewComment: 'Photo of the gate please', textEdits: { lines: [{ from: 'Fences: generated on the phone.', to: 'Fences: as the reviewer put it.' }] } });
    const reviewed = await byKey();

    // ---- returned ------------------------------------------------------------------------------------------------------------------
    await ok('REVIEWER', 'POST', `/web/inspections/${id}/return-to-inspector`, { reason: 'Gate photo missing' });
    assert.equal((await prisma.inspection.findUniqueOrThrow({ where: { id } })).returnCount, 1);

    const assertUntouched = async (why: string) => {
      const now = await byKey();
      assert.deepEqual(Object.keys(now).sort(), Object.keys(reviewed).sort(), why);
      for (const [key, was] of Object.entries(reviewed)) {
        const s = now[key]!;
        assert.equal(s.id, was.id, `${why}: ${key} same row`);
        for (const f of ['reviewStatus', 'reviewComment', 'reportText', 'changedInRound'] as const) assert.deepEqual(s[f], was[f], `${why}: ${key}.${f}`);
        for (const f of ['textEdits', 'excludedPhotoUrls', 'photoMeta', 'answers', 'photos', 'previousReview'] as const) assert.deepEqual(s[f], was[f], `${why}: ${key}.${f}`);
      }
    };

    // ---- saved with NO edits, from every write path ---------------------------------------------------------------------------------
    // The phone reads the returned copy (signed links), works from it and sends sections back with the plain links and its own wording.
    const ret = (await ok('INSPECTOR', 'GET', `/inspections/${id}/returned-edit`)) as Json;
    const retInsp = ((ret.inspection ?? ret) as { sections: Json[] });
    const unsign = (v: unknown) => JSON.parse(JSON.stringify(v).replace(/(\/api\/v1\/media\/[0-9a-f-]{36})\?[^"]*/g, '$1'));
    const phoneSections = retInsp.sections.map((s) => unsign({ ...s, reportText: `${String(s.name)}: re-derived on the phone.`, fields: { from: 'phone again' } })) as Json[];
    for (const s of phoneSections) await ok('INSPECTOR', 'PUT', `/inspections/${id}/sync`, { ...top, section: s });
    await assertUntouched('phone background save, no edits');
    await ok('INSPECTOR', 'POST', '/inspections/submit', { ...top, id, sections: phoneSections });
    await assertUntouched('phone submit, no edits');
    // The web inspector editor: the section as the web API gives it (signed links, sent back as they are), re-derived text, order = position.
    const unwrap = <T>(b: Json) => ((b.inspection ?? b) as T);
    const web = unwrap<{ sections: Json[] }>(await ok('INSPECTOR', 'GET', `/web/inspections/${id}`));
    const editorPayload = (sections: Json[]) => sections.map((s, i) => ({ key: s.key, name: s.name, icon: s.icon ?? '', order: i, status: s.status, reportText: `${String(s.name)}: re-derived in the editor.`, fields: { from: 'editor' }, answers: s.answers ?? undefined, photos: s.photos, damages: [] }));
    await ok('INSPECTOR', 'PATCH', `/inspections/${id}`, { sections: editorPayload(web.sections) });
    await assertUntouched('web editor, no edits');

    // ---- real changes, from every write path ----------------------------------------------------------------------------------------
    // Phone background save: the gate photo added to Fences.
    await ok('INSPECTOR', 'PUT', `/inspections/${id}/sync`, { ...top, section: sec('fences', 'Fences', 2, { ...FENCE, photos: [P2, P4] }, [P2, P4]) });
    let now = await byKey();
    assert.equal(now.fences!.reviewStatus, 'PENDING');
    assert.equal(now.fences!.changedInRound, 1);
    assert.equal(now.fences!.changedById, inspector.id);
    assert.equal(now.fences!.reportText, 'Fences: generated on the phone.', 'the new text from the new answers');
    assert.equal(now.fences!.reviewComment, 'Photo of the gate please', 'the comment stays, editable');
    assert.deepEqual(now.fences!.textEdits, reviewed.fences!.textEdits, 'the text edits stay, editable');
    assert.deepEqual(now.fences!.previousReview && { ...(now.fences!.previousReview as Json), at: 'x' }, { round: 1, reviewStatus: 'REVISION_REQUESTED', reviewComment: 'Photo of the gate please', reportText: reviewed.fences!.reportText, textEdits: reviewed.fences!.textEdits, at: 'x' });
    assert.equal(now.elevations!.reviewStatus, 'APPROVED', 'the others are untouched');
    // A second save of the same section in the round keeps what the reviewer had (not the half-way version).
    await ok('INSPECTOR', 'PUT', `/inspections/${id}/sync`, { ...top, section: sec('fences', 'Fences', 2, { ...FENCE, photos: [P2, P4], condition: 'poor' }, [P2, P4]) });
    assert.equal(((await byKey()).fences!.previousReview as Json).reviewStatus, 'REVISION_REQUESTED');

    // Web editor: a photo taken out of Elevations; its exclusion and note go with it, the rest stay.
    const web2 = unwrap<{ sections: Json[] }>(await ok('INSPECTOR', 'GET', `/web/inspections/${id}`));
    const edited = editorPayload(web2.sections).map((s) => (s.key === 'elevations' ? { ...s, photos: (s.photos as string[]).filter((p) => !p.includes(photoIds[2]!)) } : s));
    await ok('INSPECTOR', 'PATCH', `/inspections/${id}`, { sections: edited });
    now = await byKey();
    assert.equal(now.elevations!.reviewStatus, 'PENDING');
    assert.equal(now.elevations!.changedInRound, 1);
    assert.deepEqual(now.elevations!.excludedPhotoUrls, [P1]);
    assert.deepEqual(now.elevations!.photoMeta, { [photoIds[0]!]: { size: 'large' } });
    assert.equal((now.elevations!.previousReview as Json).reportText, 'Elevations: the reviewer\'s wording.');
    assert.equal(now.pool!.reviewStatus, 'APPROVED');

    // Phone submit: Pool removed, Garage added.
    const garage = sec('garage', 'Garage', 4, { inScope: 'yes' }, []);
    const finalSet = [job, sec('elevations', 'Elevations', 1, ELEV, [P1]), sec('fences', 'Fences', 2, { ...FENCE, photos: [P2, P4], condition: 'poor' }, [P2, P4]), garage];
    await ok('INSPECTOR', 'POST', '/inspections/submit', { ...top, id, sections: finalSet });
    now = await byKey();
    assert.deepEqual(Object.keys(now).sort(), ['elevations', 'fences', 'garage', 'job-info']);
    assert.equal(now['job-info']!.reviewStatus, 'APPROVED', 'unchanged through all of it');
    assert.equal(now.garage!.changedInRound, 1);
    assert.equal(now.garage!.previousReview, null);

    // ---- finalize: the round's history ----------------------------------------------------------------------------------------------
    await ok('INSPECTOR', 'POST', `/inspections/${id}/finalize`);
    assert.deepEqual((await prisma.reviewJob.findMany({ where: { inspectionId: id }, orderBy: { version: 'asc' } })).map((j) => j.version), [1, 2], 'the resubmission is a new version with its own review job (was a 409)');
    const hist = (await ok('REVIEWER', 'GET', `/web/inspections/${id}/history`)) as { round: number; events: { kind: string; round: number; by: { name: string } | null; reason: string; changes: Json }[] };
    assert.equal(hist.round, 1);
    assert.deepEqual(hist.events.map((e) => [e.kind, e.round]), [['RETURNED', 1], ['RESUBMITTED', 1]]);
    assert.equal(hist.events[0]!.reason, 'Gate photo missing');
    assert.equal(hist.events[1]!.by?.name, `${tag} INSPECTOR`);
    const ch = hist.events[1]!.changes as { changed: { key: string; previous: Json | null }[]; added: { key: string }[]; removed: { key: string; name: string; reviewStatus: string }[] };
    assert.deepEqual(ch.changed.map((c) => c.key), ['elevations', 'fences']);
    assert.equal(ch.changed[1]!.previous?.reviewComment, 'Photo of the gate please', 'the reviewer\'s comment is copied into the round history');
    assert.deepEqual(ch.added.map((c) => c.key), ['garage']);
    assert.deepEqual(ch.removed, [{ key: 'pool', name: 'Pool / Spa', reviewStatus: 'APPROVED' }]);
    assert.equal((await call('INSPECTOR', 'GET', `/web/inspections/${id}/history`)).status, 403, 'admins and reviewers only');
    assert.equal((await call('ADMIN', 'GET', `/web/inspections/${id}/history`)).status, 200);

    // The web API carries the marks; the report stays blocked until the changed and new sections are approved; Pool is gone for good.
    const review = unwrap<{ returnCount: number; sections: { key: string; changedInRound: number | null; previousReview: Json | null; reviewStatus: string }[] }>(await ok('REVIEWER', 'GET', `/web/inspections/${id}`));
    assert.deepEqual(review.sections.map((s) => [s.key, s.changedInRound, s.reviewStatus]), [['job-info', null, 'approved'], ['elevations', 1, 'pending'], ['fences', 1, 'pending'], ['garage', 1, 'pending']]);
    assert.ok(review.sections.find((s) => s.key === 'fences')!.previousReview);
    const blocked = await call('REVIEWER', 'GET', `/inspections/${id}/report.pdf`);
    assert.equal(blocked.status, 409);
    assert.deepEqual((blocked.body.error as { details: Json }).details, { reason: 'sections', notApproved: ['Elevations', 'Fences', 'Garage'] });
    assert.equal(await prisma.section.count({ where: { inspectionId: id, key: 'pool' } }), 0);

    // ---- round 2: returned again, resubmitted with no changes -----------------------------------------------------------------------
    for (const s of Object.values(await byKey())) await ok('REVIEWER', 'PATCH', `/web/sections/${s.id}`, { reviewStatus: 'approved' });
    await ok('REVIEWER', 'POST', `/web/inspections/${id}/return-to-inspector`, { reason: 'One more look' });
    const ret2 = (await ok('INSPECTOR', 'GET', `/inspections/${id}/returned-edit`)) as Json;
    await ok('INSPECTOR', 'POST', '/inspections/submit', { ...top, id, sections: unsign(((ret2.inspection ?? ret2) as { sections: Json[] }).sections) });
    await ok('INSPECTOR', 'POST', `/inspections/${id}/finalize`);
    now = await byKey();
    for (const s of Object.values(now)) assert.equal(s.reviewStatus, 'APPROVED', `${s.key}: round 2 changed nothing, nothing to review again`);
    const hist2 = (await ok('REVIEWER', 'GET', `/web/inspections/${id}/history`)) as { round: number; events: { kind: string; round: number; changes: Json }[] };
    assert.equal(hist2.round, 2);
    assert.deepEqual(hist2.events.at(-1), { ...hist2.events.at(-1)!, kind: 'RESUBMITTED', round: 2, changes: { changed: [], added: [], removed: [] } });
  } finally {
    server.close();
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    await prisma.reviewJob.deleteMany({ where: { inspectionId: id } }).catch(() => undefined);
    await prisma.inspection.deleteMany({ where: { id } });
    await prisma.photo.deleteMany({ where: { id: { in: photoIds } } });
    await prisma.user.deleteMany({ where: { id: { in: [admin.id, reviewer.id, inspector.id] } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
