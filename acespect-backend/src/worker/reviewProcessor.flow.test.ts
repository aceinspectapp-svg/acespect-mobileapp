/**
 * What the worker does with the review job of an inspection that was sent in, against a real local PostgreSQL database: it marks the job done,
 * connects to nothing outside, and saves no findings. Skipped unless TEST_DATABASE_URL points at a local scratch database that has had
 * `prisma migrate deploy` run on it. It makes its own inspector and inspection and removes them afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';

const url = process.env.TEST_DATABASE_URL;

test('a review job is marked done: nothing leaves the server, and no findings are made up', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
  if (!/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1)[:/]/.test(url!)) throw new Error('TEST_DATABASE_URL must be a local database');
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('../lib/prisma');
  const { stopQueue } = await import('../lib/queue');
  const { inspectionsService } = await import('../modules/inspections/inspections.service');
  const { processReview } = await import('./reviewProcessor');

  const tag = `rp${Date.now()}`;
  const inspector = await prisma.user.create({ data: { email: `${tag}@example.test`, name: tag, role: 'INSPECTOR', passwordHash: 'x' } });
  const { connect } = net.Socket.prototype;
  try {
    const sent = { inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: tag, address: '1 Test St', suburb: 'x', client: 'x', payload: { note: 'for the office only' }, sections: [] };
    const { id } = (await inspectionsService.submit(inspector.id, sent as never)).inspection;
    const { reviewJob } = await inspectionsService.finalize(id, inspector.id);
    assert.equal(reviewJob.status, 'QUEUED');
    await stopQueue(); // the queue's own database connections would be counted below

    // Every connection this process opens from here on (fetch and http use this too; Prisma reaches the database by its own way).
    const opened: unknown[] = [];
    net.Socket.prototype.connect = function (this: net.Socket, ...args: unknown[]) {
      opened.push(args);
      return Reflect.apply(connect, this, args) as net.Socket;
    } as typeof connect;
    await processReview({ id: 'test', data: { reviewJobId: reviewJob.id, inspectionId: id, version: reviewJob.version } });
    assert.deepEqual(opened, []);

    const job = await prisma.reviewJob.findUniqueOrThrow({ where: { id: reviewJob.id }, include: { results: true } });
    assert.deepEqual([job.status, job.attempts, job.error, !!job.startedAt, !!job.finishedAt], ['DONE', 1, null, true, true]);
    assert.deepEqual(job.results, []);
    const after = await prisma.inspection.findUniqueOrThrow({ where: { id }, include: { reviewSummary: true } });
    assert.deepEqual([after.status, after.reviewSummary], ['SUBMITTED', null]);
  } finally {
    net.Socket.prototype.connect = connect;
    await stopQueue().catch(() => undefined);
    await prisma.inspection.deleteMany({ where: { inspectorId: inspector.id } });
    await prisma.user.delete({ where: { id: inspector.id } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
