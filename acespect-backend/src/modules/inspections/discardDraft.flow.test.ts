/**
 * Discarding an unfinished inspection from the phone, end to end through the real app (route, sign-in, Prisma, audit trail) against a real
 * local PostgreSQL database. Skipped unless TEST_DATABASE_URL points at a scratch database that has had `prisma migrate deploy` run on it.
 * It creates its own users, inspections and QC project, tagged by a unique suffix, and removes them afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

test('discard: the phone-started draft goes (sections too, photos kept and listed); every other kind stays with a 409; repeating it is fine', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  process.env.AZURE_STORAGE_ACCOUNT_NAME = '';
  process.env.AZURE_STORAGE_CONNECTION_STRING = '';
  const { prisma } = await import('../../lib/prisma');
  const { createApp } = await import('../../app');
  const { signAccessToken } = await import('../../utils/jwt');
  const { drainAudit } = await import('../../lib/auditTrail');

  const tag = `dd${Date.now()}`;
  const mk = (k: string, role: 'INSPECTOR' | 'REVIEWER' | 'ADMIN') => prisma.user.create({ data: { email: `${tag}-${k}@example.test`, name: `${tag} ${k}`, role, passwordHash: 'x' } });
  const [insp, other, reviewer, admin] = await Promise.all([mk('insp', 'INSPECTOR'), mk('other', 'INSPECTOR'), mk('rev', 'REVIEWER'), mk('admin', 'ADMIN')]);
  const P1 = '11111111-1111-4111-8111-' + String(Date.now()).slice(-12).padStart(12, '0');
  const draft = (over: Record<string, unknown> = {}, sectionOver: Record<string, unknown> = {}) =>
    prisma.inspection.create({
      data: {
        inspectorId: insp.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `J-${tag}-${Math.random().toString(36).slice(2, 7)}`, status: 'DRAFT', ...over,
        sections: { create: [{ key: 'driveway', name: 'Driveway', order: 1, status: 'COMPLETE', reportText: 't', fields: {}, answers: { photos: [`/api/v1/media/${P1}`] }, photos: [`/api/v1/media/${P1}`], damages: { create: [{ type: 'Crack', photos: [] }] }, ...sectionOver }] },
      },
    });
  const created: string[] = [];
  const track = async <T extends { id: string }>(p: Promise<T>) => { const r = await p; created.push(r.id); return r; };

  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  const discard = (id: string, who = insp) =>
    fetch(`${base}/inspections/${id}/discard`, { method: 'POST', headers: { Authorization: `Bearer ${signAccessToken({ sub: who.id, role: 'INSPECTOR', tv: 0 }, 15)}` } });
  const body = async (r: Response) => (await r.json()) as { discarded?: boolean; keptPhotoIds?: string[]; error?: { code?: string } };
  const expectKept = async (id: string, code: string) => {
    const r = await discard(id);
    assert.equal(r.status, 409, code);
    assert.equal((await body(r)).error?.code, code);
    assert.ok(await prisma.inspection.findUnique({ where: { id } }), `${code}: still there`);
  };
  let qcClientId: string | null = null;

  try {
    // The happy path: a phone-started draft with a saved section, a defect and an uploaded photo.
    const mine = await draft();
    const ok = await discard(mine.id);
    assert.equal(ok.status, 200);
    const okBody = await body(ok);
    assert.equal(okBody.discarded, true);
    assert.deepEqual(okBody.keptPhotoIds, [P1.toLowerCase()]);
    assert.equal(await prisma.inspection.findUnique({ where: { id: mine.id } }), null);
    assert.equal(await prisma.section.count({ where: { inspectionId: mine.id } }), 0, 'its sections went with it');
    await drainAudit();
    const entry = await prisma.auditEvent.findFirst({ where: { inspectionId: mine.id, action: 'inspection.discard' } });
    assert.ok(entry, 'audited');
    assert.deepEqual((entry!.metadata as { keptPhotoIds: string[] }).keptPhotoIds, [P1.toLowerCase()], 'the kept photos are listed');

    // Idempotent: again (a queued offline retry), and an id the server never had.
    for (const id of [mine.id, `never-${tag}`]) {
      const again = await discard(id);
      assert.equal(again.status, 200);
      assert.equal((await body(again)).discarded, false);
    }

    // Someone else's.
    const theirs = await track(draft());
    assert.equal((await discard(theirs.id, other)).status, 403);
    assert.ok(await prisma.inspection.findUnique({ where: { id: theirs.id } }));

    // Each case where only the phone copy goes.
    await expectKept((await track(draft({ status: 'IN_REVIEW', submittedAt: new Date() }))).id, 'NOT_A_DRAFT');
    const baseline = await track(draft({ status: 'APPROVED', submittedAt: new Date() }));
    await expectKept((await track(draft({ baselineInspectionId: baseline.id }))).id, 'ASSIGNMENT');
    const assigned = await track(draft({ baselineInspectionId: baseline.id }));
    await expectKept((await track(draft({ jobNo: assigned.jobNo }))).id, 'JOB_HAS_ASSIGNMENT');
    await expectKept((await track(draft({ returnedAt: new Date(), returnCount: 1, reviewerId: reviewer.id }))).id, 'RETURNED');
    const withFinal = await track(draft());
    await prisma.reportFinalVersion.create({ data: { inspectionId: withFinal.id, versionNumber: 1, blobPath: `final-reports/${tag}/v1.docx`, fileName: 'v1.docx', sizeBytes: 1, contentType: 'application/octet-stream', uploadedById: admin.id } });
    await expectKept(withFinal.id, 'FINAL_REPORT');
    await expectKept((await track(draft({ reviewerId: reviewer.id }))).id, 'REVIEW_ACTIVITY');
    await expectKept((await track(draft({}, { reviewStatus: 'APPROVED' }))).id, 'REVIEW_ACTIVITY');
    const withJob = await track(draft());
    await prisma.reviewJob.create({ data: { inspectionId: withJob.id, version: 1 } });
    await expectKept(withJob.id, 'REVIEW_ACTIVITY');
    const qc = await prisma.qcClient.create({ data: { name: `${tag} client` } });
    qcClientId = qc.id;
    const qcDraft = await track(draft());
    await prisma.qcProject.create({ data: { name: `${tag} project`, clientId: qc.id, jobNumber: qcDraft.jobNo } });
    await expectKept(qcDraft.id, 'QC_PROJECT');
  } finally {
    server.close();
    await prisma.reportFinalVersion.deleteMany({ where: { inspectionId: { in: created } } });
    await prisma.inspection.updateMany({ where: { id: { in: created } }, data: { baselineInspectionId: null } });
    await prisma.inspection.deleteMany({ where: { id: { in: created } } });
    if (qcClientId) await prisma.qcClient.delete({ where: { id: qcClientId } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
