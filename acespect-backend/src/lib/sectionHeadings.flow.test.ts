/**
 * Editing the report's headings per inspection (item 13) against a real PostgreSQL database. Skipped unless TEST_DATABASE_URL points at a
 * local scratch database that has had `prisma migrate deploy` run on it. It makes its own users and inspection, and removes them after.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : 'set TEST_DATABASE_URL to run';

test('set, reset, who may, audited, and the zips are named by it', { skip }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('./prisma');
  const { sectionHeadingsService } = await import('../modules/web/sectionHeadings.service');
  const { webService } = await import('../modules/web/web.service');
  const { inspectionsService } = await import('../modules/inspections/inspections.service');
  const { reportStamp } = await import('./reportStamp');
  // No website runs in this test: its build version, as the deployed site's version.json would give it (reportWebVersion.ts).
  (await import('./reportWebVersion')).reportWebVersion.read = async () => 'abc0000000000000001';

  const tag = `sh${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const user = (role: string, n: string) => prisma.user.create({ data: { email: `${tag}-${n}@example.test`, name: `${n} ${tag}`, role: role as never, passwordHash: 'x' } });
  const inspector = await user('INSPECTOR', 'inspector');
  const reviewer = await user('REVIEWER', 'reviewer');
  const other = await user('REVIEWER', 'other');
  const admin = await user('ADMIN', 'admin');
  const photo = randomUUID();
  const inspection = await prisma.inspection.create({
    data: {
      inspectorId: inspector.id, reviewerId: reviewer.id, inspectionType: 'Dilapidation', propertyType: 'Commercial', jobNo: `VIC-${tag}`, status: 'IN_REVIEW', submittedAt: new Date(),
      sections: {
        create: [
          { key: 'garage_carport_sheds', name: 'Garage / Carport / Sheds', order: 1, photos: [`/api/v1/media/${photo}`], reportText: 'PART::Garage/Carport/Loading Bay\n\nA steel framed carport.\n\nPART::Sheds / Loading dock and any other structures\n\nA shed.' },
          { key: 'roof_chimneys', name: 'Roof Covering & Chimneys', order: 2, reportText: 'Metal roof.' },
        ],
      },
    },
    include: { sections: true },
  });
  const id = inspection.id;
  const garage = inspection.sections.find((s) => s.key === 'garage_carport_sheds')!;
  const actor = (u: { id: string; role: string }) => ({ id: u.id, role: u.role });
  const audits = () => prisma.auditEvent.findMany({ where: { inspectionId: id, action: { startsWith: 'report.heading.' } }, orderBy: { occurredAt: 'asc' } });
  try {
    const stamp0 = (await reportStamp(id)).stamp;
    assert.deepEqual((await webService.getInspection(id, actor(admin))).sectionHeadings, {}, 'none yet: the template\'s');

    // Who may.
    await assert.rejects(sectionHeadingsService.setHeading(id, { slot: 'garage_carport_sheds', template: 'Garage / Carport / Sheds', text: 'Garage' }, actor(other)), (e: { statusCode?: number }) => e.statusCode === 403);
    await assert.rejects(sectionHeadingsService.setHeading(id, { slot: 'nope', template: 'X', text: 'Y' }, actor(reviewer)), (e: { statusCode?: number }) => e.statusCode === 404, 'not a section of this inspection');
    await assert.rejects(sectionHeadingsService.setHeading(id, { slot: 'PART::Made up', template: 'Made up', text: 'Y' }, actor(reviewer)), (e: { statusCode?: number }) => e.statusCode === 404, 'not a heading of this report');

    // The section's own heading, and a part heading.
    const set = await sectionHeadingsService.setHeading(id, { slot: 'garage_carport_sheds', template: 'Garage / Carport / Sheds', text: 'Garage and Carport (rear)' }, actor(reviewer));
    assert.deepEqual(set.sectionHeadings, { garage_carport_sheds: 'Garage and Carport (rear)' });
    await sectionHeadingsService.setHeading(id, { slot: 'PART::Sheds / Loading dock and any other structures', template: 'Sheds / Loading dock and any other structures', text: 'Sheds' }, actor(admin));
    assert.deepEqual((await webService.getInspection(id, actor(admin))).sectionHeadings, { garage_carport_sheds: 'Garage and Carport (rear)', 'PART::Sheds / Loading dock and any other structures': 'Sheds' });
    const stamp1 = (await reportStamp(id)).stamp;
    assert.notEqual(stamp1, stamp0, 'a report made before is not handed out again');

    // The zips: named by the edited heading.
    const zip = await inspectionsService.getInspectionPhotos(id);
    assert.deepEqual(zip.sections.map((s) => s.name), ['Garage and Carport (rear)']);
    assert.equal((await inspectionsService.getSectionPhotos(garage.id)).name, 'Garage and Carport (rear)');

    // The same again: nothing saved, nothing audited. Reset: the template's again.
    await sectionHeadingsService.setHeading(id, { slot: 'garage_carport_sheds', template: 'Garage / Carport / Sheds', text: 'Garage and Carport (rear)' }, actor(reviewer));
    assert.equal((await audits()).length, 2);
    await sectionHeadingsService.setHeading(id, { slot: 'garage_carport_sheds', template: 'Garage / Carport / Sheds', text: null }, actor(reviewer));
    const reset = await sectionHeadingsService.setHeading(id, { slot: 'PART::Sheds / Loading dock and any other structures', template: 'Sheds / Loading dock and any other structures', text: 'Sheds / Loading dock and any other structures' }, actor(reviewer));
    assert.deepEqual(reset.sectionHeadings, {}, 'the template\'s own text again: reset');
    assert.equal((await prisma.inspection.findUniqueOrThrow({ where: { id } })).sectionHeadings, null, 'stored as none');
    assert.equal((await inspectionsService.getSectionPhotos(garage.id)).name, 'Garage / Carport / Sheds');

    const log = await audits();
    assert.deepEqual(log.map((a) => a.action), ['report.heading.edit', 'report.heading.edit', 'report.heading.reset', 'report.heading.reset']);
    assert.deepEqual(log[0]!.before, { heading: 'Garage / Carport / Sheds' });
    assert.deepEqual(log[0]!.after, { heading: 'Garage and Carport (rear)' });

    // An approved section's heading is locked, as the website shows it: set and reset refused, nothing saved or audited. Reopened: allowed.
    const audited = (await audits()).length;
    await prisma.section.update({ where: { id: garage.id }, data: { reviewStatus: 'APPROVED' } });
    const approved = (e: { statusCode?: number; code?: string }) => e.statusCode === 409 && e.code === 'SECTION_APPROVED';
    await assert.rejects(sectionHeadingsService.setHeading(id, { slot: 'garage_carport_sheds', template: 'Garage / Carport / Sheds', text: 'Garage' }, actor(reviewer)), approved);
    await assert.rejects(sectionHeadingsService.setHeading(id, { slot: 'garage_carport_sheds', template: 'Garage / Carport / Sheds', text: null }, actor(admin)), approved, 'a reset too, an admin too');
    await assert.rejects(sectionHeadingsService.setHeading(id, { slot: 'PART::Sheds / Loading dock and any other structures', template: 'Sheds / Loading dock and any other structures', text: 'Sheds' }, actor(reviewer)), approved, 'a part heading of the approved section');
    assert.equal((await prisma.inspection.findUniqueOrThrow({ where: { id } })).sectionHeadings, null, 'nothing saved');
    assert.equal((await audits()).length, audited, 'nothing audited');
    await sectionHeadingsService.setHeading(id, { slot: 'roof_chimneys', template: 'Roof Covering & Chimneys', text: 'Roof' }, actor(reviewer));
    await prisma.section.update({ where: { id: garage.id }, data: { reviewStatus: 'PENDING' } });
    assert.deepEqual((await sectionHeadingsService.setHeading(id, { slot: 'garage_carport_sheds', template: 'Garage / Carport / Sheds', text: 'Garage' }, actor(reviewer))).sectionHeadings, { roof_chimneys: 'Roof', garage_carport_sheds: 'Garage' }, 'reopened: allowed');

    // With the inspector (returned): the office waits.
    await prisma.inspection.update({ where: { id }, data: { status: 'DRAFT', returnedAt: new Date() } });
    await assert.rejects(sectionHeadingsService.setHeading(id, { slot: 'roof_chimneys', template: 'Roof', text: 'Roof' }, actor(reviewer)), (e: { code?: string }) => e.code === 'WITH_INSPECTOR');
  } finally {
    await prisma.inspection.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { email: { startsWith: `${tag}-` } } });
    await prisma.$disconnect();
  }
});
