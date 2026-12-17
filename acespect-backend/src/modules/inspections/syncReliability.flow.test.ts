/**
 * Sync reliability, end to end through the real app (routes, sign-in, Prisma) against a real PostgreSQL database. Skipped unless
 * TEST_DATABASE_URL points at a local scratch database that has had `prisma migrate deploy` run on it. It creates its own users, photos
 * and inspection, tagged by a unique suffix, and removes them afterwards.
 *
 * The phone sends a section's text first, saying how many photos are still to come, then the section again with them; the server keeps
 * that count, also when the section's content did not change. A save tagged with another inspector is refused and changes nothing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

test('photos still to come are kept per section, and a save tagged with another inspector is refused', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('../../lib/prisma');
  const { createApp } = await import('../../app');
  const { signAccessToken } = await import('../../utils/jwt');

  const tag = `sr${Date.now()}`;
  const mk = (n: string) => prisma.user.create({ data: { email: `${tag}-${n}@example.test`, name: `${tag} ${n}`, role: 'INSPECTOR', passwordHash: 'x' } });
  const [one, two] = [await mk('one'), await mk('two')];
  const photoIds = [randomUUID(), randomUUID()];
  await prisma.photo.createMany({ data: photoIds.map((id) => ({ id, contentType: 'image/jpeg', data: Buffer.from('x') })) });
  const [P1, P2] = photoIds.map((id) => `/api/v1/media/${id}`) as [string, string];
  const id = randomUUID();

  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = async (as: { id: string }, method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${signAccessToken({ sub: as.id, role: 'INSPECTOR', tv: 0 }, 15)}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as { error?: { code?: string } } };
  };
  const top = { inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}`, ownerId: one.id };
  const sec = (photos: string[], pendingPhotos?: number) => ({ key: 'driveway', name: 'Driveway', icon: '', order: 1, status: 'complete', reportText: '', fields: { note: 'cracked' }, answers: { note: 'cracked', photos }, photos, damages: [], ...(pendingPhotos === undefined ? {} : { pendingPhotos }) });
  const stored = async () => (await prisma.section.findFirstOrThrow({ where: { inspectionId: id, key: 'driveway' } }));

  try {
    // Text first: one photo here, two still to come.
    assert.equal((await call(one, 'PUT', `/inspections/${id}/sync`, { ...top, section: sec([P1], 2) })).status, 200);
    assert.equal((await stored()).pendingPhotos, 2);
    // The same content again, now with one still to come (a section whose content did not change keeps its row, but takes the count).
    assert.equal((await call(one, 'PUT', `/inspections/${id}/sync`, { ...top, section: sec([P1], 1) })).status, 200);
    assert.equal((await stored()).pendingPhotos, 1);
    // All photos: back to 0.
    assert.equal((await call(one, 'PUT', `/inspections/${id}/sync`, { ...top, section: sec([P1, P2], 0) })).status, 200);
    const all = await stored();
    assert.equal(all.pendingPhotos, 0);
    assert.deepEqual(all.photos, [P1, P2]);
    // A save from an older app version (no count) means none to come.
    await call(one, 'PUT', `/inspections/${id}/sync`, { ...top, section: sec([P1], 3) });
    await call(one, 'PUT', `/inspections/${id}/sync`, { ...top, section: sec([P1]) });
    assert.equal((await stored()).pendingPhotos, 0);

    // Inspector two signed in on the phone, sending inspector one's draft: refused, nothing changes.
    const before = await stored();
    const r = await call(two, 'PUT', `/inspections/${randomUUID()}/sync`, { ...top, section: sec([P1, P2], 0) });
    assert.equal(r.status, 403);
    assert.equal(r.body.error?.code, 'NOT_YOUR_DRAFT');
    const d = await call(two, 'POST', `/inspections/${id}/discard`, { ownerId: one.id });
    assert.equal(d.status, 403);
    assert.equal(d.body.error?.code, 'NOT_YOUR_DRAFT');
    assert.equal((await stored()).updatedAt.getTime(), before.updatedAt.getTime());
    assert.equal(await prisma.inspection.count({ where: { inspectorId: two.id } }), 0, 'nothing was created under the wrong name');

    // The final submit stores every section with nothing to come.
    assert.ok((await call(one, 'POST', '/inspections/submit', { ...top, id, sections: [sec([P1, P2])] })).status < 300);
    assert.equal((await stored()).pendingPhotos, 0);
  } finally {
    server.close();
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    await prisma.reviewJob.deleteMany({ where: { inspectionId: id } }).catch(() => undefined);
    await prisma.inspection.deleteMany({ where: { inspectorId: { in: [one.id, two.id] } } });
    await prisma.photo.deleteMany({ where: { id: { in: photoIds } } });
    await prisma.user.deleteMany({ where: { id: { in: [one.id, two.id] } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
