/**
 * Deleting an inspection's photos and restoring them, through the real app (routes, sign-in, roles, Prisma, audit trail) against a real local
 * PostgreSQL database. Skipped unless TEST_DATABASE_URL points at a scratch database that has had `prisma migrate deploy` run on it. With
 * TEST_AZURE_STORAGE_CONNECTION_STRING (the Azurite emulator) the photos are real files, and where they are kept is checked too. It makes
 * its own users, inspections and photos and removes them afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import sharp from 'sharp';

const url = process.env.TEST_DATABASE_URL;
const storage = process.env.TEST_AZURE_STORAGE_CONNECTION_STRING ?? '';

test('a photo is deleted from the whole inspection, cannot be brought back by a save, and is restored to its place', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  if (storage && !/127\.0\.0\.1|localhost|UseDevelopmentStorage=true/.test(storage)) throw new Error('TEST_AZURE_STORAGE_CONNECTION_STRING must be the emulator');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  process.env.STORAGE_PROVIDER = 'azure';
  process.env.AZURE_STORAGE_ACCOUNT_NAME = '';
  process.env.AZURE_STORAGE_CONNECTION_STRING = storage;
  process.env.AZURE_STORAGE_CONTAINER = 'deleted-photos-test';
  const { prisma } = await import('../../lib/prisma');
  const { createApp } = await import('../../app');
  const { signAccessToken } = await import('../../utils/jwt');
  const { signMediaLinks, signOriginalPhotosQuery } = await import('../../lib/mediaLinks');
  const { listBlobNames, deleteBlob, ensureContainer } = await import('../../lib/blobStorage');
  const { savePrintedPhotoNumbers } = await import('../../lib/reportPhotoNumbers');
  if (storage) await ensureContainer();

  const tag = `del${Date.now()}`;
  const job = tag.toUpperCase();
  const roles = { admin: 'ADMIN', rev: 'REVIEWER', other: 'REVIEWER', insp: 'INSPECTOR' } as const;
  type Who = keyof typeof roles;
  const u = Object.fromEntries(await Promise.all(Object.entries(roles).map(async ([k, role]) => [k, await prisma.user.create({ data: { email: `${tag}-${k}@example.test`, name: `${tag} ${k}`, role, houspectAccess: true } })]))) as Record<Who, { id: string }>;
  const token = (who: Who) => signAccessToken({ sub: u[who].id, role: roles[who], tv: 0 }, 15);
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const host = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  type Json = Record<string, unknown>;
  const call = async (who: Who, method: string, path: string, body?: unknown) => {
    const r = await fetch(`${host}/api/v1${path}`, { method, headers: { Authorization: `Bearer ${token(who)}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : {}) as Json };
  };
  const refusal = (r: { status: number; body: Json }) => [r.status, (r.body.error as { code?: string } | undefined)?.code];

  const inspectionId = crypto.randomUUID();
  const top = { inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: job };
  const upload = async (section: string, colour: string, n: number): Promise<string> => {
    const bytes = await sharp({ create: { width: 640, height: 480, channels: 3, background: colour } }).jpeg().toBuffer();
    const form = new FormData();
    form.append('photo', new File([new Uint8Array(bytes)], `${n}.jpg`, { type: 'image/jpeg' }));
    for (const [k, v] of Object.entries({ inspectionId, sectionKey: section, jobNo: job, photoId: crypto.randomUUID(), photoNumber: String(n) })) form.append(k, v);
    const r = await fetch(`${host}/api/v1/inspections/photos`, { method: 'POST', headers: { Authorization: `Bearer ${token('insp')}` }, body: form });
    assert.equal(r.status, 201, await r.clone().text());
    return String(((await r.json()) as { url: string }).url).split('?')[0]!;
  };
  const idOf = (link: string) => /media\/([0-9a-f-]{36})/.exec(link)![1]!;
  const opens = async (link: string) => (await fetch(host + signMediaLinks(link))).status;
  const files = async () => (storage ? (await listBlobNames('')).filter((n) => n.includes(job)).sort() : []);
  const zipNames = async () => {
    const r = await fetch(`${host}/api/v1/inspections/${inspectionId}/original-photos.zip?${signOriginalPhotosQuery(inspectionId).query}`);
    // The names in a zip are plain text in its bytes: "….jpg" and the note about missing ones.
    return { status: r.status, names: [...new Set([...Buffer.from(await r.arrayBuffer()).toString('latin1').matchAll(/(?:[\w -]+\/)?[\w -]+\.(?:jpg|txt)/g)].map((m) => m[0]))].sort() };
  };
  const read = async () => {
    const i = await prisma.inspection.findUniqueOrThrow({ where: { id: inspectionId }, include: { sections: { orderBy: { order: 'asc' }, include: { damages: { orderBy: { order: 'asc' } } } } } });
    const of = (key: string) => { const { answers, fields, reportText, photos, excludedPhotoUrls, photoMeta, damages, reviewStatus } = i.sections.find((s) => s.key === key)!; return { answers, fields, reportText, photos, excludedPhotoUrls, photoMeta, damages: damages.map((d) => ({ type: d.type, photos: d.photos })), reviewStatus }; };
    return { kitchen: of('internal_areas'), front: of('description') };
  };
  const section = async (key: string) => (await prisma.section.findFirstOrThrow({ where: { inspectionId, key } })).id;
  const remove = (who: Who, links: string[]) => call(who, 'POST', `/web/inspections/${inspectionId}/photos/delete`, { urls: links });
  const deleted = async (who: Who) => (await call(who, 'GET', `/web/inspections/${inspectionId}/photos/deleted`)).body.photos as { id: string; url: string; sections: string[]; by: string }[];
  const restore = (who: Who, ids: string[]) => call(who, 'POST', `/web/inspections/${inspectionId}/photos/restore`, { ids });
  let originalId = '';

  try {
    // The inspector's phone sends two sections; the first kitchen photo is the front photo too.
    const [one, two, crack, front] = [await upload('internal_areas', 'red', 1), await upload('internal_areas', 'green', 2), await upload('internal_areas', 'blue', 3), await upload('description', 'white', 4)];
    const sections = [
      { key: 'description', name: 'Description', icon: '', order: 0, status: 'complete', reportText: 'A house.', fields: {}, answers: { frontPhotos: [front, one] }, photos: [front, one], damages: [] },
      { key: 'internal_areas', name: 'Internal Areas', icon: '', order: 1, status: 'complete', reportText: `The kitchen.\n\nPHOTOS::${one},${two}\n\nDEFECT::1::A crack.`, fields: {}, answers: { kitchenPhotos: [one, two], defects: [{ type: 'Crack', photos: [crack] }] }, photos: [one, two, crack], damages: [{ type: 'Crack', location: 'Kitchen', direction: '', widthMm: 0, lengthMm: 0, notes: '', photos: [crack] }] },
    ];
    const send = () => call('insp', 'POST', '/inspections/submit', { ...top, id: inspectionId, address: '1 Test St', sections, verifyPhotos: true, expected: { sections: 2, photos: 4 } });
    const sent = await send();
    assert.deepEqual([sent.status, sent.body.receipt], [201, { sections: 2, photos: 4 }]);
    await prisma.inspection.update({ where: { id: inspectionId }, data: { status: 'SUBMITTED', submittedAt: new Date(), reviewerId: u.rev.id } });
    await savePrintedPhotoNumbers(inspectionId, { printed: [front, one, two, crack].map(idOf), unnumbered: [] });
    const startFiles = await files();
    if (storage) assert.equal(startFiles.length, 8, 'four photos, each with its full-quality original');
    assert.deepEqual((await zipNames()).names, ['Photo 001 - Description.jpg', 'Photo 002 - Description.jpg', 'Photo 003 - Internal Areas.jpg', 'Photo 004 - Internal Areas.jpg']);

    // Rotated by the reviewer in the kitchen: a copy, beside the original the Description still shows.
    const turned = String((await call('rev', 'POST', `/web/sections/${await section('internal_areas')}/photos/edit`, { url: one, edit: { rotate: 90 } })).body.url).split('?')[0]!;
    assert.equal([200, 200].join(), [await opens(one), await opens(turned)].join());
    const turnedFiles = await files();
    // ... and the office has made this inspection the original of a Post-dilapidation job.
    const kitchen = { id: 'k', group: 'INTERNAL', title: 'Kitchen', notInspected: false, photos: [], pages: [], paragraphs: [{ id: 'k1', text: 'The kitchen.', kind: 'overview', photoRefs: [], photos: [turned, two].map((u) => ({ id: idOf(u), url: u, page: 0 })) }] };
    const made = await call('admin', 'POST', '/post-dilapidation/originals/from-inspection', { inspectionId, report: { sections: [kitchen] } });
    assert.equal(made.status, 201);
    originalId = (made.body.original as { id: string }).id;
    const original = () => prisma.baselineReport.findUniqueOrThrow({ where: { id: originalId }, select: { sections: true, photoCount: true } });
    const originalStart = await original();
    assert.ok(JSON.stringify(originalStart.sections).includes(idOf(turned)));

    // Only whoever holds the review (or an admin) deletes, and nothing that is not in this inspection.
    assert.deepEqual(refusal(await remove('other', [turned])), [403, 'NOT_ASSIGNEE']);
    assert.equal((await remove('insp', [turned])).status, 403);
    assert.deepEqual(refusal(await remove('rev', [`/api/v1/media/${crypto.randomUUID()}`])), [404, 'PHOTO_NOT_HERE']);
    // Nor from an approved section -- any section that uses the photograph.
    await prisma.section.update({ where: { id: await section('description') }, data: { reviewStatus: 'APPROVED' } });
    const locked = await remove('rev', [turned]);
    assert.deepEqual(refusal(locked), [409, 'SECTION_APPROVED']);
    assert.match((locked.body.error as { message: string }).message, /^Description is approved\. Reopen it/);
    await prisma.section.update({ where: { id: await section('description') }, data: { reviewStatus: 'PENDING' } });

    // Deleted: the photograph leaves both sections, in both its versions.
    const beforeDelete = await read();
    const gone = await remove('rev', [`${turned}?e=1&s=x`]);
    assert.deepEqual([gone.status, gone.body.photos, (gone.body.versions as string[]).sort(), gone.body.sections], [200, [idOf(one)], [idOf(one), idOf(turned)].sort(), ['Description', 'Internal Areas']]);
    const after = await read();
    assert.deepEqual(after.front.photos, [front]);
    assert.deepEqual(after.front.answers, { frontPhotos: [front] });
    assert.deepEqual([after.kitchen.photos, after.kitchen.answers, after.kitchen.reportText], [[two, crack], { kitchenPhotos: [two], defects: [{ type: 'Crack', photos: [crack] }] }, `The kitchen.\n\nPHOTOS::${two}\n\nDEFECT::1::A crack.`]);
    assert.deepEqual([await opens(one), await opens(turned), await opens(two)], [404, 404, 200], 'neither version opens any more');
    if (storage) {
      const now = await files();
      assert.deepEqual(now.filter((f) => !f.startsWith('_Deleted/')), turnedFiles.filter((f) => !/\/(1|[0-9a-f-]{36})(-original)?\.\w+$/.test(f)), 'its files are not in the job folder');
      assert.equal(now.filter((f) => f.startsWith(`_Deleted/${job}/`)).length, 4, 'but kept apart, with their originals');
      assert.equal(now.length, turnedFiles.length);
    }
    // The client's download leaves it out without a word; the other photos keep the numbers the report printed.
    assert.deepEqual(await zipNames(), { status: 200, names: ['Photo 001 - Description.jpg', 'Photo 003 - Internal Areas.jpg', 'Photo 004 - Internal Areas.jpg'] });
    const originalNow = await original();
    assert.deepEqual([JSON.stringify(originalNow.sections).includes(idOf(turned)), originalNow.photoCount], [false, originalStart.photoCount - 1]);

    // Nothing brings it back: not a page opened before, not the phone sending its own copy again.
    assert.equal((await call('rev', 'PATCH', `/web/sections/${await section('internal_areas')}`, { photos: [turned, two, crack], answers: beforeDelete.kitchen.answers, reportText: beforeDelete.kitchen.reportText })).status, 200);
    assert.deepEqual((await read()).kitchen, after.kitchen);
    await prisma.inspection.update({ where: { id: inspectionId }, data: { status: 'DRAFT', returnedAt: new Date(), returnCount: 1 } });
    assert.deepEqual(refusal(await remove('rev', [two])), [409, 'WITH_INSPECTOR']);
    assert.deepEqual(refusal(await restore('rev', [idOf(turned)])), [409, 'WITH_INSPECTOR']);
    const again = await send();
    assert.deepEqual([again.status, again.body.receipt], [201, { sections: 2, photos: 4 }], 'the phone is told every photo it sent arrived');
    assert.deepEqual((await read()).front, after.front);
    assert.deepEqual((await read()).kitchen.photos, after.kitchen.photos);
    await prisma.inspection.update({ where: { id: inspectionId }, data: { status: 'SUBMITTED', submittedAt: new Date(), returnedAt: null } });

    // Who sees it: whoever deleted it, and an admin; through a link of its own, which opens nothing else.
    assert.deepEqual((await deleted('rev')).map((p) => [p.id, p.sections, p.by]), [[idOf(one), ['Description', 'Internal Areas'], `${tag} rev`]]);
    assert.equal((await deleted('admin')).length, 1);
    assert.deepEqual(await deleted('other'), []);
    const picture = await fetch(host + (await deleted('rev'))[0]!.url);
    assert.deepEqual([picture.status, picture.headers.get('content-type'), picture.headers.get('cache-control')], [200, 'image/jpeg', 'private, no-store']);
    const link = (await deleted('rev'))[0]!.url;
    assert.equal((await fetch(host + link.replace(idOf(one), idOf(two)))).status, 403);
    assert.equal((await fetch(host + link.replace('/deleted/', '/'))).status, 403, 'it is no key to the photo\'s own link');

    // A second one, deleted by an admin: the reviewer cannot restore that.
    assert.equal((await remove('admin', [crack])).status, 200);
    assert.deepEqual((await deleted('admin')).map((p) => p.id), [idOf(crack), idOf(one)]);
    assert.deepEqual(refusal(await restore('rev', [idOf(crack)])), [404, 'NOT_DELETED']);

    // Restored in the order they were deleted, each to its place.
    const back = await restore('rev', [idOf(one)]);
    assert.deepEqual([back.status, back.body.photos, back.body.sections, back.body.atEnd], [200, [idOf(one)], ['Description', 'Internal Areas'], []]);
    assert.deepEqual((await read()).front, beforeDelete.front);
    assert.deepEqual([await opens(one), await opens(crack)], [200, 404]);
    const both = await restore('admin', [idOf(crack)]);
    assert.deepEqual([both.status, both.body], [200, { photos: [idOf(crack)], versions: [idOf(crack)], sections: ['Internal Areas'], atEnd: [] }]);
    assert.deepEqual(await read(), beforeDelete, 'the whole inspection is as it was');
    assert.deepEqual([(await deleted('admin')).length, await prisma.photoDeletion.count({ where: { inspectionId } }), await opens(crack)], [0, 0, 200]);
    assert.deepEqual((await original()).photoCount, originalStart.photoCount);
    if (storage) assert.deepEqual(await files(), turnedFiles, 'every file is back where it was');

    // Deleted through another server: this one still has the photo in memory, and stops giving it out within a minute.
    if (storage) {
      assert.equal(await opens(two), 200);
      const elsewhere = await prisma.photoDeletion.create({ data: { inspectionId, photos: { connect: { id: idOf(two) } } } });
      const now = Date.now;
      Date.now = () => now() + 61_000;
      try { assert.equal(await opens(two), 404); } finally { Date.now = now; }
      await prisma.photo.update({ where: { id: idOf(two) }, data: { deletionId: null } });
      await prisma.photoDeletion.delete({ where: { id: elsewhere.id } });
    }

    // The office corrects the job number while a photo is deleted: restored, its files join the others in the folder of the new number.
    if (storage) {
      const { settleEgnyteFolder } = await import('../inspections/inspections.service');
      const names = (folder: string, all: string[]) => all.filter((f) => f.startsWith(`${folder}/`)).map((f) => f.slice(folder.length + 1)).sort();
      assert.equal((await remove('admin', [two])).status, 200);
      await prisma.inspection.update({ where: { id: inspectionId }, data: { jobNo: `${job}B` } });
      await settleEgnyteFolder(inspectionId, `${job}B`);
      assert.deepEqual([(await files()).filter((f) => f.startsWith(`_Deleted/${job}/`)).length, await opens(two)], [2, 404]);
      assert.equal((await restore('admin', [idOf(two)])).status, 200);
      assert.deepEqual([names(`${job}B`, await files()), await opens(two)], [names(job, turnedFiles), 200]);
    }

    // The trail says who did what.
    const trail = await prisma.auditEvent.findMany({ where: { inspectionId, action: { in: ['photo.delete', 'photo.restore'] } }, orderBy: { seq: 'asc' }, select: { action: true, message: true } });
    assert.deepEqual(trail.slice(0, 4).map((t) => t.message), ['1 photo deleted from Description and Internal Areas', '1 photo deleted from Internal Areas', '1 photo restored to Description and Internal Areas', '1 photo restored to Internal Areas']);
  } finally {
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    if (originalId) await prisma.baselineReport.delete({ where: { id: originalId } }).catch(() => undefined);
    const mine = (await prisma.section.findMany({ where: { inspectionId }, include: { damages: true } })).flatMap((s) => [...JSON.stringify(s).matchAll(/media\/([0-9a-f-]{36})/g)].map((m) => m[1]!));
    await prisma.photo.deleteMany({ where: { OR: [{ id: { in: mine } }, { editedFromId: { in: mine } }, { deletion: { inspectionId } }] } });
    await prisma.photoDeletion.deleteMany({ where: { inspectionId } });
    await prisma.inspection.deleteMany({ where: { id: inspectionId } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(u).map((x) => x.id) } } });
    for (const f of await files()) await deleteBlob(f);
    await prisma.$disconnect();
  }
});
