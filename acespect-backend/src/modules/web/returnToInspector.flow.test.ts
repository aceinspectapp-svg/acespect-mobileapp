/**
 * Return to inspector, end to end through the real app (routes, sign-in, roles, Prisma, audit trail, mail outbox) against a real local
 * PostgreSQL database. Skipped unless TEST_DATABASE_URL points at a scratch database that has had `prisma migrate deploy` run on it.
 * It creates its own users and inspections, tagged by a unique suffix, and removes them afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

test('a reviewer returns an inspection to its inspector, who corrects it (web or phone) and sends it back to the same reviewer', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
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
  const { photoNumberOfKey } = await import('../inspections/inspections.service');

  const tag = `rt${Date.now()}`;
  const people = { ADMIN: 'ADMIN', REVIEWER: 'REVIEWER', REVIEWER2: 'REVIEWER', INSPECTOR: 'INSPECTOR', INSPECTOR2: 'INSPECTOR' } as const;
  type Who = keyof typeof people;
  const users = Object.fromEntries(await Promise.all(Object.entries(people).map(async ([k, role]) => [k, await prisma.user.create({ data: { email: `${tag}-${k.toLowerCase()}@example.test`, name: `${tag} ${k}`, role, passwordHash: 'x' } })]))) as Record<Who, { id: string; email: string }>;
  const photo = await prisma.photo.create({ data: { contentType: 'image/jpeg', storageKey: `Inspections/${tag}/driveway/12.jpg`, data: Buffer.from([1, 2, 3]) } });
  const photoUrl = `/api/v1/media/${photo.id}`;
  const inspection = await prisma.inspection.create({
    data: {
      inspectorId: users.INSPECTOR.id, reviewerId: users.REVIEWER.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC ${tag}`,
      address: '1 Test St', status: 'IN_REVIEW', submittedAt: new Date(),
      sections: { create: [
        { key: 'job-info', name: 'Job Information', order: 0, status: 'COMPLETE', reportText: '', fields: {}, photos: [] },
        { key: 'driveway', name: 'Driveway', order: 1, status: 'COMPLETE', reportText: 'Driveway text', fields: {}, answers: { photos: [photoUrl] }, photos: [photoUrl], reviewStatus: 'REVISION_REQUESTED', reviewComment: 'Photo 12 is blurry' },
      ] },
    },
    include: { sections: true },
  });
  const id = inspection.id;
  const drivewayId = inspection.sections.find((s) => s.key === 'driveway')!.id;
  const transfer = await prisma.inspectionTransferRequest.create({ data: { inspectionId: id, fromReviewerId: users.REVIEWER.id, toReviewerId: users.REVIEWER2.id, status: 'PENDING' } }).catch(() => null);
  const token = (who: Who) => signAccessToken({ sub: users[who].id, role: people[who], tv: 0 }, 15);

  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const call = (who: Who, method: string, path: string, body?: unknown) =>
    fetch(base + path, { method, headers: { Authorization: `Bearer ${token(who)}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
  const code = async (r: Response) => ((await r.json()) as { error?: { code?: string } }).error?.code;
  const ret = (who: Who, reason = 'Please retake the blurry driveway photo') => call(who, 'POST', `/web/inspections/${id}/return-to-inspector`, { reason });

  try {
    // Who may return it.
    assert.equal((await ret('INSPECTOR')).status, 403, 'an inspector cannot');
    const other = await ret('REVIEWER2');
    assert.equal(other.status, 403);
    assert.equal(await code(other), 'NOT_ASSIGNEE');
    const blank = await ret('REVIEWER', '   ');
    assert.equal(blank.status, 400);
    assert.equal(await code(blank), 'REASON_REQUIRED');
    const plain = await call('REVIEWER', 'PATCH', `/web/inspections/${id}`, { status: 'draft' });
    assert.equal(plain.status, 400, 'not through a plain status change');
    assert.equal(await code(plain), 'USE_RETURN');

    // A locked inspection (a final report uploaded) cannot be returned.
    const fv = await prisma.reportFinalVersion.create({ data: { inspectionId: id, versionNumber: 1, blobPath: `final-reports/${tag}/v1.docx`, fileName: 'v1.docx', sizeBytes: 1, contentType: 'application/octet-stream', uploadedById: users.ADMIN.id } });
    const locked = await ret('REVIEWER');
    assert.equal(locked.status, 423);
    assert.equal(await code(locked), 'REPORT_LOCKED');
    await prisma.reportFinalVersion.delete({ where: { id: fv.id } });

    // The assigned reviewer returns it.
    outbox.length = 0;
    const ok = await ret('REVIEWER');
    assert.equal(ok.status, 200);
    const okBody = (await ok.json()) as { status: string; revisions: { key: string; comment: string }[]; inspection: { status: string; returned: { reason: string } | null; returnCount: number; reviewerId: string } };
    assert.equal(okBody.inspection.status, 'draft');
    assert.equal(okBody.inspection.reviewerId, users.REVIEWER.id, 'the reviewer is kept');
    assert.equal(okBody.inspection.returned?.reason, 'Please retake the blurry driveway photo');
    assert.equal(okBody.inspection.returnCount, 1);
    assert.deepEqual(okBody.revisions, [{ key: 'driveway', name: 'Driveway', comment: 'Photo 12 is blurry' }]);
    const mail = outbox.find((m) => m.to === users.INSPECTOR.email);
    assert.ok(mail, 'the inspector is emailed');
    assert.match(mail!.text, /Please retake the blurry driveway photo/);
    assert.match(mail!.text, /Driveway: Photo 12 is blurry/);
    if (transfer) assert.equal((await prisma.inspectionTransferRequest.findUniqueOrThrow({ where: { id: transfer.id } })).status, 'CANCELLED');
    const again = await ret('REVIEWER');
    assert.equal(again.status, 409);
    assert.equal(await code(again), 'NOT_SUBMITTED');

    // The reviewer still finds it, but cannot change it while the inspector has it.
    const list = (await (await call('REVIEWER', 'GET', '/web/inspections?view=summary')).json()) as { inspections: { id: string; status: string; returned: unknown }[] };
    const listed = list.inspections.find((i) => i.id === id);
    assert.ok(listed && listed.status === 'draft' && listed.returned, 'listed as returned for the reviewer');
    assert.equal((await call('REVIEWER', 'GET', `/web/inspections/${id}`)).status, 200);
    const edit = await call('REVIEWER', 'PATCH', `/web/sections/${drivewayId}`, { reportText: 'changed' });
    assert.equal(edit.status, 409);
    assert.equal(await code(edit), 'WITH_INSPECTOR');

    // The inspector sees it under "Returned to you" (another inspector does not), and the phone can open it for editing.
    const mine = (await (await call('INSPECTOR', 'GET', '/inspections/returned')).json()) as { inspections: { id: string; reason: string; returnedBy: string; revisions: unknown[] }[] };
    assert.equal(mine.inspections.length, 1);
    assert.equal(mine.inspections[0]!.reason, 'Please retake the blurry driveway photo');
    assert.equal(mine.inspections[0]!.returnedBy, `${tag} REVIEWER`);
    assert.equal(((await (await call('INSPECTOR2', 'GET', '/inspections/returned')).json()) as { inspections: unknown[] }).inspections.length, 0);
    assert.equal((await call('INSPECTOR2', 'GET', `/inspections/${id}/returned-edit`)).status, 403);
    const full = (await (await call('INSPECTOR', 'GET', `/inspections/${id}/returned-edit`)).json()) as { inspection: { nextPhotoNumber: number; photoCount: number; sections: { key: string; answers: { photos: string[] }; photos: string[] }[] } };
    assert.equal(full.inspection.nextPhotoNumber, 13, 'new photos are numbered after the highest existing one (12)');
    assert.equal(full.inspection.photoCount, 1);
    const drive = full.inspection.sections.find((s) => s.key === 'driveway')!;
    assert.match(drive.answers.photos[0]!, new RegExp(`^/api/v1/media/${photo.id}\\?e=\\d+&s=`), 'photo links are signed for downloading');

    // The phone saves a corrected section (signed links it sends back are stored plain), then submits the whole inspection. Its answers
    // changed (a note added), so it goes back for review with the new text; the reviewer's comment stays on it (modules/inspections/sectionMerge.ts).
    const sync = await call('INSPECTOR', 'PUT', `/inspections/${id}/sync`, {
      inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC ${tag}`,
      section: { key: 'driveway', name: 'Driveway', icon: '', order: 1, status: 'complete', reportText: 'Driveway corrected', fields: {}, answers: { photos: [drive.photos[0]], notes: 'Retaken, sharp now' }, photos: [drive.photos[0]], damages: [] },
    });
    assert.equal(sync.status, 200);
    const stored = await prisma.section.findFirstOrThrow({ where: { inspectionId: id, key: 'driveway' } });
    assert.equal(stored.reportText, 'Driveway corrected');
    assert.deepEqual(stored.photos, [photoUrl], 'stored without the signature');
    assert.equal(stored.reviewStatus, 'PENDING', 'changed: back for review');
    assert.equal(stored.reviewComment, 'Photo 12 is blurry', 'the reviewer\'s comment stays on it');
    assert.equal(stored.changedInRound, 1);
    const still = (await (await call('INSPECTOR', 'GET', '/inspections/returned')).json()) as { inspections: { revisions: { name: string; comment: string }[] }[] };
    assert.deepEqual(still.inspections[0]!.revisions.map((r) => r.comment), ['Photo 12 is blurry'], 'the revision notes outlive the save');
    const forReviewer = (await (await call('REVIEWER', 'GET', `/web/inspections/${id}`)).json()) as { inspection: { returned: { revisions: { comment: string }[] } } };
    assert.equal(forReviewer.inspection.returned.revisions[0]?.comment, 'Photo 12 is blurry');

    // Sending it for review again: straight back to the same reviewer, no longer "returned", and the reviewer is told.
    outbox.length = 0;
    const fin = await call('INSPECTOR', 'POST', `/inspections/${id}/finalize`);
    assert.equal(fin.status, 202);
    const after = await prisma.inspection.findUniqueOrThrow({ where: { id } });
    assert.equal(after.status, 'SUBMITTED');
    assert.equal(after.reviewerId, users.REVIEWER.id);
    assert.equal(after.returnedAt, null);
    assert.equal(after.returnReason, null);
    assert.equal(after.returnCount, 1);
    assert.ok(outbox.some((m) => m.to === users.REVIEWER.email && /sent back for review/.test(m.subject)), 'the reviewer is emailed');
    assert.equal((await call('INSPECTOR', 'GET', `/inspections/${id}/returned-edit`)).status, 409, 'no longer open for the phone');
    assert.equal(((await (await call('INSPECTOR', 'GET', '/inspections/returned')).json()) as { inspections: unknown[] }).inspections.length, 0);
    const newDriveway = await prisma.section.findFirstOrThrow({ where: { inspectionId: id, key: 'driveway' } });
    assert.equal((await call('REVIEWER', 'PATCH', `/web/sections/${newDriveway.id}`, { reportText: 'Reviewer wording' })).status, 200, 'the reviewer can edit again');

    // An admin can return it too; the count goes up.
    assert.equal((await ret('ADMIN', 'Second pass')).status, 200);
    assert.equal((await prisma.inspection.findUniqueOrThrow({ where: { id } })).returnCount, 2);

    const actions = (await prisma.auditEvent.findMany({ where: { inspectionId: id }, orderBy: { seq: 'asc' }, select: { action: true } })).map((e) => e.action);
    assert.equal(actions.filter((a) => a === 'inspection.return_to_inspector').length, 2);
    assert.ok(actions.includes('inspection.returned_opened'));
    assert.ok(actions.includes('inspection.finalize'));

    assert.equal(photoNumberOfKey('Inspections/x/driveway/12.jpg'), 12);
    assert.equal(photoNumberOfKey('a/b/7-ab12cd34.jpeg'), 7);
    assert.equal(photoNumberOfKey('a/b/IMG_0001.jpg'), null);
    assert.equal(photoNumberOfKey(null), null);
  } finally {
    server.close();
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    await prisma.reportFinalVersion.deleteMany({ where: { inspectionId: id } });
    await prisma.inspectionTransferRequest.deleteMany({ where: { inspectionId: id } });
    await prisma.reviewJob.deleteMany({ where: { inspectionId: id } }).catch(() => undefined);
    await prisma.inspection.delete({ where: { id } });
    await prisma.photo.delete({ where: { id: photo.id } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
