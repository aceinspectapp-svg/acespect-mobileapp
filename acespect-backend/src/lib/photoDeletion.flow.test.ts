/**
 * Deleting and restoring a photo (item 11, modules/web/deletedPhotos.service.ts) against a real PostgreSQL database. Skipped unless TEST_DATABASE_URL points
 * at a local scratch database that has had `prisma migrate deploy` run on it. It creates its own users and inspections, tagged by a
 * unique suffix, and removes them afterwards.
 *
 * Website: who may delete, and why; a deleted photo (and its rotated copy) is in no zip, no count and no section, a report made before is
 * not handed out again; "Exclude from report" still keeps a photo in the zip; Restore puts it back where it was. (The rest of the website's
 * deleting is in modules/web/deletedPhotos.flow.test.ts.)
 * Phone: a photo deleted on the phone (sent with the section, #113) is deleted on the server; an admin's Restore puts it back; a deleted
 * photo is not sent back to the phone; deleting one from an approved section of a returned inspection has that section reviewed again.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : 'set TEST_DATABASE_URL to run';
const media = (id: string) => `/api/v1/media/${id}`;

test('delete and restore a photo: web and phone', { skip }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('./prisma');
  const { deletedPhotosService } = await import('../modules/web/deletedPhotos.service');
  const { webService } = await import('../modules/web/web.service');
  const { inspectionsService } = await import('../modules/inspections/inspections.service');
  const { syncSectionSchema } = await import('../modules/inspections/inspections.schemas');
  const { reportStamp } = await import('./reportStamp');
  // No website runs in this test: its build version, as the deployed site's version.json would give it (reportWebVersion.ts).
  (await import('./reportWebVersion')).reportWebVersion.read = async () => 'abc0000000000000001';

  const tag = `pd${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const user = (role: string, n: string) => prisma.user.create({ data: { email: `${tag}-${n}@example.test`, name: `${n} ${tag}`, role: role as never, passwordHash: 'x' } });
  const inspector = await user('INSPECTOR', 'inspector');
  const reviewer = await user('REVIEWER', 'reviewer');
  const other = await user('REVIEWER', 'other');
  const admin = await user('ADMIN', 'admin');
  const photo = async (editedFromId?: string) => {
    const id = randomUUID();
    await prisma.photo.create({ data: { id, data: new Uint8Array(Buffer.from(id)), contentType: 'image/jpeg', ...(editedFromId ? { editedFromId } : {}) } });
    return id;
  };
  const p1 = await photo();
  const p2 = await photo();
  const p2copy = await photo(p2); // a rotated copy: the inspection shows the copy
  const p3 = await photo();
  const inspection = await prisma.inspection.create({
    data: {
      inspectorId: inspector.id, reviewerId: reviewer.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}`, status: 'IN_REVIEW', submittedAt: new Date(),
      sections: {
        create: [
          { key: 'roof_chimneys', name: 'Roof', order: 1, photos: [media(p1), media(p2copy)], answers: { sections: [{ photos: [media(p1), media(p2copy)] }] } },
          { key: 'internal_areas', name: 'Internal Areas', order: 2, photos: [media(p3)], answers: { rooms: { kitchen: { photos: [media(p3)] } } }, excludedPhotoUrls: [media(p3)], reviewStatus: 'APPROVED' },
        ],
      },
    },
    include: { sections: true },
  });
  const id = inspection.id;
  const roof = inspection.sections.find((s) => s.key === 'roof_chimneys')!;
  const zipIds = async () => (await inspectionsService.getInspectionPhotos(id)).sections.flatMap((s) => s.photoIds);
  const actor = (u: { id: string; role: string }) => ({ id: u.id, role: u.role });
  const drafts: string[] = [];
  const later: string[] = [];
  try {
    assert.deepEqual(await zipIds(), [p1, p2copy, p3], 'before: every photo, the excluded one too');
    const stampBefore = (await reportStamp(id)).stamp;

    // Who may delete.
    await assert.rejects(deletedPhotosService.remove(id, [media(p1)], actor(other)), (e: { statusCode?: number }) => e.statusCode === 403, 'another reviewer');
    await assert.rejects(deletedPhotosService.remove(id, [media(p3)], actor(reviewer)), (e: { code?: string }) => e.code === 'SECTION_APPROVED', 'an approved section');
    await assert.rejects(deletedPhotosService.remove(id, [media(randomUUID())], actor(reviewer)), (e: { statusCode?: number }) => e.statusCode === 404, 'not this inspection\'s photo');

    // The assigned reviewer deletes the rotated photo: the copy and its original are deleted together.
    const removed = await deletedPhotosService.remove(id, [`${media(p2copy)}?e=1&s=sig`], actor(reviewer), ' Duplicate of photo 1 ');
    assert.deepEqual([removed.photos, removed.versions.sort(), removed.sections], [[p2], [p2, p2copy].sort(), ['Roof']]);
    const rows = await prisma.photo.findMany({ where: { id: { in: [p2, p2copy] } } });
    assert.ok(rows.every((r) => r.deletionId && r.deleteReason === 'Duplicate of photo 1'));
    assert.ok(rows.every((r) => r.data && r.data.length > 0), 'the stored file is kept');
    assert.deepEqual(await zipIds(), [p1, p3], 'not in the original-photos zip; the excluded photo still is');
    assert.deepEqual((await inspectionsService.getSectionPhotos(roof.id)).photos, [media(p1)], 'not in the section zip');
    assert.ok(!JSON.stringify(await webService.getInspection(id, actor(admin))).includes(p2copy), 'nor anywhere in what the website gets');
    const stampDeleted = (await reportStamp(id)).stamp;
    assert.notEqual(stampDeleted, stampBefore, 'a report made before is not handed out again');
    await assert.rejects(deletedPhotosService.remove(id, [media(p2copy)], actor(admin)), (e: { code?: string }) => e.code === 'PHOTO_NOT_HERE', 'again: nothing changes');
    const audits = await prisma.auditEvent.findMany({ where: { inspectionId: id, action: { in: ['photo.delete', 'photo.restore'] } }, orderBy: { occurredAt: 'asc' } });
    assert.equal(audits.length, 1);
    assert.equal(audits[0]!.message, '1 photo deleted from Roof: Duplicate of photo 1');

    // An admin lists and restores it.
    const listed = await deletedPhotosService.list(id, actor(admin));
    assert.equal(listed.length, 1, 'one entry for the photo and its copy');
    assert.equal(listed[0]!.id, p2copy);
    assert.equal(listed[0]!.reason, 'Duplicate of photo 1');
    assert.equal(listed[0]!.sections.join(), 'Roof');
    assert.equal(listed[0]!.by, reviewer.name);

    assert.deepEqual((await deletedPhotosService.restore(id, [p2copy], actor(admin))).atEnd, []);
    assert.deepEqual(await zipIds(), [p1, p2copy, p3], 'restored: back in the zip, where it was');
    assert.equal((await prisma.photo.count({ where: { id: { in: [p2, p2copy] }, OR: [{ deletionId: { not: null } }, { deleteReason: { not: null } }] } })), 0);
    assert.deepEqual((await prisma.section.findUniqueOrThrow({ where: { id: roof.id } })).photos, roof.photos);
    assert.notEqual((await reportStamp(id)).stamp, stampDeleted, 'a restore also makes the report again');
    assert.equal((await prisma.auditEvent.count({ where: { inspectionId: id, action: 'photo.restore' } })), 1);

    // The phone: a draft the inspector holds. A photo deleted on the phone after it was uploaded comes with the section's next save.
    const p5 = await photo();
    const p6 = await photo();
    later.push(p5, p6);
    const draftId = randomUUID();
    drafts.push(draftId);
    const save = (photos: string[], deleted?: string[]) => inspectionsService.syncSection(inspector.id, draftId, syncSectionSchema.parse({
      inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}-2`, deviceId: 'phone-1',
      section: { key: 'driveway', name: 'Driveway', order: 1, photos, answers: { photos }, ...(deleted ? { deletedPhotos: deleted } : {}) },
    }));
    await save([media(p5), media(p6)]);
    await save([media(p6)], [media(p5)]);
    assert.ok((await prisma.photo.findUniqueOrThrow({ where: { id: p5 } })).deletionId, 'deleted on the server too');
    assert.equal((await prisma.photo.findUniqueOrThrow({ where: { id: p5 } })).deleteReason, 'Deleted on the phone');
    await save([media(p6)], [media(p5)]); // sent again on the next save: nothing changes, nothing fails
    assert.equal(await prisma.auditEvent.count({ where: { inspectionId: draftId, action: 'photo.delete' } }), 1);
    assert.deepEqual((await deletedPhotosService.list(draftId, actor(admin))).map((p) => p.id), [p5], 'the admin sees it, though the phone took it off the section');

    // Restored: the section has not changed otherwise, so it goes back to its place.
    await deletedPhotosService.restore(draftId, [p5], actor(admin));
    const driveway = await prisma.section.findFirstOrThrow({ where: { inspectionId: draftId, key: 'driveway' } });
    assert.deepEqual(driveway.photos, [media(p5), media(p6)]);

    // A deleted photo is not sent back to the phone ("continue on this device"), even where the server still links to it.
    await save([media(p5), media(p6)], [media(p5)]);
    assert.ok((await prisma.photo.findUniqueOrThrow({ where: { id: p5 } })).deletionId, 'deleted again from the phone');
    await prisma.section.update({ where: { id: driveway.id }, data: { photos: [media(p5), media(p6)], answers: { photos: [media(p5), media(p6)] } } });
    assert.deepEqual((await webService.getInspection(draftId, actor(admin))).deletedPhotoIds, [p5], 'the website is told, so it does not show it');
    assert.deepEqual((await inspectionsService.getInspectionPhotos(draftId)).sections.flatMap((s) => s.photoIds), [p6]);
    const back = await inspectionsService.getForContinue(draftId, inspector.id) as unknown as { sections: { key: string; photos: string[]; answers: { photos: string[] } }[] };
    const sent = back.sections.find((s) => s.key === 'driveway')!;
    assert.ok(!JSON.stringify(sent).includes(p5), 'the deleted photo is nowhere in what the phone gets');
    assert.ok(JSON.stringify(sent).includes(p6));

    // Returned with the section approved, then a photo of it deleted on the phone: the inspector's change, so it is reviewed again.
    const p7 = await photo();
    await save([media(p6), media(p7)]);
    await prisma.inspection.update({ where: { id: draftId }, data: { returnedAt: new Date(), returnCount: 1 } });
    await prisma.section.update({ where: { id: driveway.id }, data: { reviewStatus: 'APPROVED' } });
    await save([media(p6)], [media(p7)]);
    const again = await prisma.section.findUniqueOrThrow({ where: { id: driveway.id } });
    assert.deepEqual([again.reviewStatus, again.changedInRound, again.photos], ['PENDING', 1, [media(p6)]]);
    await assert.rejects(deletedPhotosService.restore(draftId, [p7], actor(admin)), (e: { code?: string }) => e.code === 'WITH_INSPECTOR');
  } finally {
    await prisma.inspection.deleteMany({ where: { id: { in: [id, ...drafts] } } });
    await prisma.photo.deleteMany({ where: { id: { in: [p1, p2, p2copy, p3] } } });
    await prisma.photo.deleteMany({ where: { OR: [{ id: { in: later } }, { deletion: { inspectionId: { in: [id, ...drafts] } } }] } });
    await prisma.photoDeletion.deleteMany({ where: { inspectionId: { in: [id, ...drafts] } } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } });
    await prisma.$disconnect();
  }
});
