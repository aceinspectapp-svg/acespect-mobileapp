import test from 'node:test';
import assert from 'node:assert/strict';
import { reportClientNameFrom, typedClientName } from './jobInfoClient';

// The client name in the PDF and Word footers is the one the first page prints (Job Information, else the inspection's client).

test('the footer prints the Job Information client name, as the first page does', () => {
  assert.equal(reportClientNameFrom({ clientName: 'Jane Citizen (edited)' }, 'Jane Citizen'), 'Jane Citizen (edited)');
  assert.equal(reportClientNameFrom({}, 'Jane Citizen'), 'Jane Citizen', 'not answered: the inspection\'s client');
  assert.equal(reportClientNameFrom(null, 'Jane Citizen'), 'Jane Citizen', 'no Job Information section');
  assert.equal(reportClientNameFrom({ clientName: null }, 'Jane Citizen'), 'Jane Citizen');
  assert.equal(reportClientNameFrom({ clientName: '' }, 'Jane Citizen'), '', 'cleared on the first page: cleared in the footer too (it then shows "—")');
  assert.equal(reportClientNameFrom({ clientName: ['A', 'B'] }, null), 'A, B');
  assert.equal(reportClientNameFrom(undefined, null), '');
});

test('only a typed client name is copied to the inspection (a blank one keeps the inspection\'s client)', () => {
  assert.equal(typedClientName({ clientName: '  Acme Pty Ltd ' }), 'Acme Pty Ltd');
  for (const f of [{}, { clientName: '' }, { clientName: '   ' }, { clientName: null }, null, { clientName: 3 }]) assert.equal(typedClientName(f), null);
});

const url = process.env.TEST_DATABASE_URL;
test('saving Job Information keeps the inspection\'s client the same; the report prints that name in the footer', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('../../lib/prisma');
  const { syncClientFromJobInfo } = await import('./jobInfoClient');
  const { inspectionsService } = await import('./inspections.service');
  const { webService } = await import('../web/web.service');
  const tag = `jc${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const user = await prisma.user.create({ data: { email: `${tag}@example.test`, name: tag, role: 'ADMIN', passwordHash: 'x' } });
  const inspection = await prisma.inspection.create({ data: {
    inspectorId: user.id, inspectionType: 'Pre-Purchase', propertyType: 'Residential House', jobNo: `VIC-${tag}`, status: 'IN_REVIEW', client: 'Old Name',
    sections: { create: [{ key: 'job-info', name: 'Job Information', order: 0, fields: { clientName: 'Old Name' } }] },
  }, include: { sections: true } });
  try {
    assert.equal(await inspectionsService.reportClientName(inspection.id, 'Old Name'), 'Old Name');
    // The reviewer edits the client name on the website.
    await webService.updateSection(inspection.sections[0]!.id, { fields: { clientName: 'New Name Pty Ltd' } } as never, user as never);
    assert.equal((await prisma.inspection.findUniqueOrThrow({ where: { id: inspection.id } })).client, 'New Name Pty Ltd', 'lists and search follow');
    assert.equal(await inspectionsService.reportClientName(inspection.id, 'Old Name'), 'New Name Pty Ltd', 'the footer prints what the first page prints');
    // Cleared: the inspection keeps its client.
    await prisma.section.update({ where: { id: inspection.sections[0]!.id }, data: { fields: { clientName: '' } } });
    await prisma.$transaction((tx) => syncClientFromJobInfo(tx, inspection.id));
    assert.equal((await prisma.inspection.findUniqueOrThrow({ where: { id: inspection.id } })).client, 'New Name Pty Ltd');
    // The inspector's phone saves Job Information (background save) with an edited client name: the inspection follows.
    const { syncSectionSchema } = await import('./inspections.schemas');
    const { randomUUID } = await import('node:crypto');
    const draftId = randomUUID();
    const save = (clientName: string, topClient: string) => inspectionsService.syncSection(user.id, draftId, syncSectionSchema.parse({
      inspectionType: 'Pre-Purchase', propertyType: 'Residential House', jobNo: `VIC-${tag}-2`, client: topClient,
      section: { key: 'job-info', name: 'Job Information', icon: '', order: 0, status: 'complete', reportText: '', fields: { clientName }, answers: { clientName }, photos: [], damages: [] },
    }));
    await save('Phone Edited Name', 'Name When Assigned');
    assert.equal((await prisma.inspection.findUniqueOrThrow({ where: { id: draftId } })).client, 'Phone Edited Name');
    await prisma.inspection.deleteMany({ where: { id: draftId } });
  } finally {
    await prisma.inspection.deleteMany({ where: { id: inspection.id } });
    await prisma.user.deleteMany({ where: { id: user.id } });
    await prisma.$disconnect();
  }
});
