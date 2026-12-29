/**
 * The statuses the portal shows and counts, against a real PostgreSQL database: a job through its life (sent, taken, approved, an approval
 * taken back, returned, sent back), the list and the opened inspection agreeing, the reviewers' "still open" counts, and the database
 * filter behind them matching the rule for every combination. Skipped unless TEST_DATABASE_URL points at a scratch database that has had
 * `prisma migrate deploy` run on it (it creates and removes its own rows, tagged by a unique suffix).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.TEST_DATABASE_URL;

test('shown statuses', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async (t) => {
  process.env.DATABASE_URL = url;
  process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
  process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
  const { prisma } = await import('../../lib/prisma');
  const { webService } = await import('./web.service');
  const { assignmentService } = await import('./assignment.service');
  const { returnToInspector } = await import('./returnToInspector.service');
  const { inspectionsService } = await import('../inspections/inspections.service');
  const { shownStatus, SHOWN_APPROVED } = await import('./shownStatus');

  const tag = `st${Date.now()}`;
  const mk = (role: 'ADMIN' | 'REVIEWER' | 'INSPECTOR') => prisma.user.create({ data: { email: `${tag}-${role.toLowerCase()}@example.test`, name: `${tag} ${role}`, role, passwordHash: 'x' } });
  const [admin, reviewer, inspector] = [await mk('ADMIN'), await mk('REVIEWER'), await mk('INSPECTOR')];
  const made: string[] = [];
  const create = async (data: Record<string, unknown>, sections: [string, string][]) => {
    const row = await prisma.inspection.create({ data: {
      inspectorId: inspector.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `VIC-${tag}-${made.length}`, ...data,
      sections: { create: sections.map(([key, reviewStatus], order) => ({ key, name: key, order, reviewStatus: reviewStatus as 'PENDING' })) },
    } as never });
    made.push(row.id);
    return row.id;
  };
  try {
    await t.test('a job through its life: the list and the opened inspection say the same', async () => {
      const id = await create({ status: 'SUBMITTED', submittedAt: new Date() }, [['job-info', 'PENDING'], ['elevations', 'PENDING'], ['fences', 'PENDING']]);
      const seen = async () => {
        const row = (await webService.listInspections(admin, { view: 'summary', limit: 1000 })).inspections.find((x) => x.id === id)!;
        const full = await webService.getInspection(id, admin);
        assert.equal(row.status, full.status);
        return full.status;
      };
      const mine = async () => (await assignmentService.overview(admin)).reviewers.find((r) => r.id === reviewer.id)!;
      assert.equal(await seen(), 'submitted');
      await assignmentService.assign(id, reviewer.id, reviewer);
      assert.equal(await seen(), 'in-review');
      assert.deepEqual([(await mine()).assigned, (await mine()).open], [1, 1]);
      await webService.approveAllSections(id, reviewer);
      assert.equal(await seen(), 'approved');
      assert.deepEqual([(await mine()).assigned, (await mine()).open], [1, 0], 'approved: assigned, not open');
      const fences = await prisma.section.findFirstOrThrow({ where: { inspectionId: id, key: 'fences' } });
      await webService.updateSection(fences.id, { reviewStatus: 'pending' }, reviewer);
      assert.equal(await seen(), 'in-review', 'an approval taken back');
      await returnToInspector(id, reviewer, 'Retake the fence photos');
      assert.equal(await seen(), 'draft');
      assert.ok((await webService.getInspection(id, admin)).returned, 'shown as "Returned to inspector"');
      await inspectionsService.finalize(id, inspector.id);
      assert.equal(await seen(), 'in-review', 'back with the same reviewer');
      // Another reviewer sees the status, not the content.
      const other = { id: '00000000-0000-4000-8000-000000000000', role: 'REVIEWER' };
      const held = (await webService.listInspections(other, { view: 'summary', limit: 1000 })).inspections.find((x) => x.id === id)! as { status: string; restricted?: boolean };
      assert.deepEqual([held.status, held.restricted], ['in-review', true]);
    });

    await t.test('the filter behind the counts picks exactly the inspections the rule calls Approved', async () => {
      const sets: [string, string][][] = [
        [], [['job-info', 'PENDING']], [['job-info', 'APPROVED']],
        [['job-info', 'PENDING'], ['elevations', 'APPROVED']], [['job-info', 'APPROVED'], ['elevations', 'PENDING']],
        [['elevations', 'APPROVED'], ['fences', 'APPROVED']], [['elevations', 'APPROVED'], ['fences', 'REVISION_REQUESTED']], [['elevations', 'PENDING']],
      ];
      const ids: string[] = [];
      for (const status of ['DRAFT', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', 'REJECTED']) {
        for (const sections of sets) ids.push(await create({ status, reviewerId: sections.length % 2 ? reviewer.id : null }, sections));
      }
      const rows = await prisma.inspection.findMany({ where: { id: { in: ids } }, include: { sections: true } });
      const rule = rows.filter((r) => shownStatus(r) === 'APPROVED').map((r) => r.id).sort();
      const filter = (await prisma.inspection.findMany({ where: { AND: [{ id: { in: ids } }, SHOWN_APPROVED] }, select: { id: true } })).map((r) => r.id).sort();
      assert.equal(rows.length, 40);
      assert.ok(rule.length >= 6);
      assert.deepEqual(filter, rule);
    });
  } finally {
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    await prisma.inspection.deleteMany({ where: { id: { in: made } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: [admin.id, reviewer.id, inspector.id] } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
