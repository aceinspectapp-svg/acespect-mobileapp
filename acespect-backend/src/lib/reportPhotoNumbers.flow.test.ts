/**
 * The photo numbers a report printed, kept for the original-photos zip (reportPhotoNumbers.ts), against a real PostgreSQL database.
 * Skipped unless TEST_DATABASE_URL points at a local scratch database that has had `prisma migrate deploy` run on it. It creates its own
 * user and inspection, tagged by a unique suffix, and removes them afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;
const skip = url ? false : 'set TEST_DATABASE_URL to run';
const P = (n: number) => `${String(n).padStart(8, '0')}-2222-4333-8444-555555555555`;

test('made again, the report\'s numbers replace the old ones; a new version keeps its own; a file handed out again puts its own back', { skip }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('./prisma');
  const { latestPrintedPhotoNumbers, reusePrintedPhotoNumbers, savePrintedPhotoNumbers } = await import('./reportPhotoNumbers');
  const tag = `pn${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const inspector = await prisma.user.create({ data: { email: `${tag}@example.test`, name: tag, role: 'INSPECTOR', passwordHash: 'x' } });
  const inspection = await prisma.inspection.create({ data: { inspectorId: inspector.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}`, status: 'IN_REVIEW' } });
  const id = inspection.id;
  try {
    assert.equal(await latestPrintedPhotoNumbers(id), null, 'no report made yet: the zip is laid out as before');

    await savePrintedPhotoNumbers(id, { printed: [P(1), P(2), P(3)], unnumbered: [P(9)] }, 'stamp-a');
    assert.deepEqual(await latestPrintedPhotoNumbers(id), { printed: [P(1), P(2), P(3)], unnumbered: [P(9)] });

    // Edited and made again (same version): replaced, not added.
    await savePrintedPhotoNumbers(id, { printed: [P(3), P(1)], unnumbered: [] }, 'stamp-b');
    assert.deepEqual(await latestPrintedPhotoNumbers(id), { printed: [P(3), P(1)], unnumbered: [] });
    assert.equal(await prisma.reportPhotoNumbers.count({ where: { inspectionId: id } }), 1);

    // The earlier file (stamp a) handed out again while the inspection is back to what it was: its numbers are the latest again.
    await reusePrintedPhotoNumbers(id, 'stamp-a');
    assert.deepEqual((await latestPrintedPhotoNumbers(id))?.printed, [P(1), P(2), P(3)]);
    await reusePrintedPhotoNumbers(id, 'never-made');
    assert.deepEqual((await latestPrintedPhotoNumbers(id))?.printed, [P(1), P(2), P(3)], 'unknown file: nothing changes');

    // Returned and resubmitted (the next version), then approved and made again: that version's numbers are used.
    await prisma.inspection.update({ where: { id }, data: { version: { increment: 1 } } });
    await savePrintedPhotoNumbers(id, { printed: [P(2)], unnumbered: [] }, 'stamp-c');
    assert.deepEqual((await latestPrintedPhotoNumbers(id))?.printed, [P(2)]);
    assert.equal(await prisma.reportPhotoNumbers.count({ where: { inspectionId: id } }), 2, 'one per version');

    // A report that printed no numbers at all: the zip is laid out as before.
    await savePrintedPhotoNumbers(id, { printed: [], unnumbered: [P(1)] }, 'stamp-d');
    assert.equal(await latestPrintedPhotoNumbers(id), null);

    // Deleting the inspection deletes its numbers.
    await prisma.inspection.delete({ where: { id } });
    assert.equal(await prisma.reportPhotoNumbers.count({ where: { inspectionId: id } }), 0);
  } finally {
    await prisma.inspection.deleteMany({ where: { id } });
    await prisma.user.deleteMany({ where: { id: inspector.id } });
    await prisma.$disconnect();
  }
});
