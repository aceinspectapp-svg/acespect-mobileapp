/**
 * "New inspection" on the office's Inspections page, through the real app (routes, sign-in, roles, Prisma, audit trail, mail outbox) against
 * a real local PostgreSQL database: the office makes a job and sends it to an inspector, changes or cancels it until they open it, and the
 * inspector carries on with it on the phone or the website. Skipped unless TEST_DATABASE_URL points at a scratch database that has had
 * `prisma migrate deploy` run on it. It makes its own users and inspections and removes them afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

test('the office makes an inspection and sends it to an inspector', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async (t) => {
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
  const { drainAudit } = await import('../../lib/auditTrail');

  const tag = `oj${Date.now()}`;
  const roles = { admin: 'ADMIN', cs: 'CLIENT_SERVICES', rev: 'REVIEWER', a: 'INSPECTOR', b: 'INSPECTOR', off: 'INSPECTOR', qc: 'INSPECTOR' } as const;
  type Who = keyof typeof roles;
  const u = Object.fromEntries(await Promise.all(Object.entries(roles).map(async ([k, role]) => [k, await prisma.user.create({
    data: { email: `${tag}-${k}@example.test`, name: `${tag} ${k}`, role, houspectAccess: k !== 'qc', isActive: k !== 'off' },
  })]))) as Record<Who, { id: string; email: string; name: string }>;
  const token = (who: Who) => signAccessToken({ sub: u[who].id, role: roles[who], tv: 0 }, 15);
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Json = Record<string, any>;
  const call = async (who: Who, method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, {
      method,
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
      headers: { Authorization: `Bearer ${token(who)}`, ...(body !== undefined && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
    });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : {}) as Json };
  };
  const code = (r: { body: Json }) => r.body.error?.code as string | undefined;
  const digits = String(Date.now()).slice(-6);
  const job = (over: Json = {}): Json => ({ typeId: 'pre_purchase', propertyId: 'residential_house', jobNo: digits, client: `${tag} client`, address: '1 Test St, Richmond VIC 3121', date: '2026-12-30', inspectorId: u.a.id, ...over });
  /** Makes one and returns it as the admin gets it. */
  const make = async (over: Json = {}): Promise<Json> => {
    const r = await call('admin', 'POST', '/web/inspections', job(over));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    return r.body.inspection as Json;
  };
  const row = (id: string) => prisma.inspection.findUnique({ where: { id }, include: { sections: { orderBy: { order: 'asc' } } } });
  const mine = async (who: Who, id: string) => ((await call(who, 'GET', '/inspections/in-progress')).body.inspections as Json[]).find((i) => i.id === id);
  const listed = async (who: Who, id: string) => ((await call(who, 'GET', '/web/inspections?view=summary')).body.inspections as Json[]).find((i) => i.id === id);
  const change = (id: string, over: Json = {}, who: Who = 'admin') => {
    const { typeId: _t, propertyId: _p, ...details } = job(over);
    return call(who, 'PATCH', `/web/inspections/${id}/office-job`, { ...details, ...(over.typeId ? { typeId: over.typeId, propertyId: over.propertyId } : {}) });
  };
  const cancel = (id: string, who: Who = 'admin') => call(who, 'DELETE', `/web/inspections/${id}/office-job`);
  const lastMail = () => outbox[outbox.length - 1]!;
  const section = (over: Json = {}) => ({ key: 'driveway', name: 'Driveway', icon: '', order: 2, status: 'complete', reportText: 'Driveway text', fields: {}, answers: { condition: 'good' }, photos: [], damages: [], ...over });

  try {
    await t.test('only the office can', async () => {
      for (const who of ['rev', 'a'] as const) assert.equal((await call(who, 'POST', '/web/inspections', job())).status, 403, who);
      assert.equal(await prisma.inspection.count({ where: { client: `${tag} client` } }), 0, 'nothing was made');
      const made = await make();
      for (const who of ['rev', 'a'] as const) {
        assert.equal((await change(made.id, { client: 'Someone else' }, who)).status, 403, who);
        assert.equal((await cancel(made.id, who)).status, 403, who);
      }
      assert.equal((await row(made.id))!.client, `${tag} client`);
    });

    await t.test('Client Services makes, changes and cancels them like an admin', async () => {
      outbox.length = 0;
      const sent = await call('cs', 'POST', '/web/inspections', job({ typeId: 'construction_stage', stageId: 'slab', jobNo: '990005' }));
      assert.equal(sent.status, 201, JSON.stringify(sent.body));
      const made = sent.body.inspection as Json;
      assert.deepEqual([made.jobNo, made.officeJob.byId, (await row(made.id))!.preparedById], ['V990005', u.cs.id, u.cs.id]);
      assert.ok(lastMail().text.includes(`${tag} cs has sent you a new inspection`), lastMail().text);
      // Theirs, an admin's and an inspector's own are all in their list; an admin changes theirs and the other way round.
      const own = await prisma.inspection.create({ data: { inspectorId: u.a.id, client: `${tag} client`, status: 'APPROVED', jobNo: 'V990006' } });
      const byAdmin = await make({ jobNo: '990007' });
      for (const id of [made.id, own.id, byAdmin.id]) assert.ok(await listed('cs', id), id);
      assert.equal((await change(byAdmin.id, { jobNo: '990007', client: 'Changed by Client Services' }, 'cs')).status, 200);
      assert.equal((await change(made.id, { jobNo: '990005', client: 'Changed by the admin' })).status, 200);
      assert.equal((await cancel(byAdmin.id, 'cs')).status, 200);
      // One of the app's own inspections can be the prior report of a post-dilapidation: it is read in full for that.
      assert.equal((await call('cs', 'GET', `/web/inspections/${own.id}`)).status, 200);
      // The newest published forms, not the ones an inspector once accepted: the wording of a report and the start of a job number come from them.
      const form = { inspectionType: 'dilapidation', propertyType: 'residential_house', sectionKey: `${tag}-form` };
      const publish = (version: number) => prisma.inspectionTemplate.create({ data: { ...form, name: 'Test only', version, status: 'PUBLISHED', fields: [], createdById: u.admin.id } });
      const version = async (who: Who) => (await call(who, 'GET', `/templates/active/dilapidation/residential_house/${form.sectionKey}`)).body.template.version as number;
      await publish(1);
      assert.deepEqual([await version('cs'), await version('a')], [1, 1]);
      await publish(2);
      assert.deepEqual([await version('cs'), await version('a')], [2, 1]);
      await prisma.templateAcceptance.deleteMany({ where: { sectionKey: form.sectionKey } });
      await prisma.inspectionTemplate.deleteMany({ where: form });
      // The people a job can be given to, and who printed reports name: as a reviewer gets them, without sign-in details.
      const people = (await call('cs', 'GET', '/web/users')).body.users as Json[];
      assert.ok(people.some((p) => p.id === u.a.id) && people.every((p) => !('lastSignInAt' in p)));
      assert.ok(((await call('cs', 'GET', '/review/inspectors')).body.inspectors as Json[]).some((p) => p.id === u.a.id));
      await prisma.inspection.delete({ where: { id: own.id } });
    });

    await t.test('and reaches nothing else of the website: no reviewing, no assigning, no users, no templates', async () => {
      const { webRouter } = await import('./web.routes');
      const { adminUsersRouter } = await import('../adminUsers/adminUsers.routes');
      const { reviewRouter } = await import('../review/review.routes');
      const { auditRouter } = await import('../audit/audit.routes');
      const id = '00000000-0000-4000-8000-000000000000';
      const routesOf = (prefix: string, router: unknown) => (router as { stack: { route?: { path: string; methods: Record<string, boolean> } }[] }).stack
        .flatMap((l) => (l.route ? Object.keys(l.route.methods).map((m) => `${m.toUpperCase()} ${prefix}${l.route!.path}`) : []));
      const all = [...routesOf('/web', webRouter), ...routesOf('/admin/users', adminUsersRouter), ...routesOf('/review', reviewRouter)];
      const allowed = new Set([
        'GET /web/users', 'GET /web/inspections', 'POST /web/inspections', 'PATCH /web/inspections/:id/office-job', 'DELETE /web/inspections/:id/office-job',
        'GET /web/inspections/:id', 'GET /web/inspections/:id/original-report', 'GET /web/inspections/:id/previous-stage', 'GET /review/jobs/:id', 'GET /review/inspectors',
      ]);
      assert.ok(all.length > 50 && [...allowed].every((r) => all.includes(r)), all.join('\n'));
      const reached: string[] = [];
      for (const r of all) {
        const [method, path] = r.split(' ') as [string, string];
        if ((await call('cs', method, path.replace(/:\w+/g, id), method === 'GET' ? undefined : {})).status !== 403) reached.push(r);
      }
      assert.deepEqual(reached.sort(), [...allowed].sort());
      const admins = routesOf('/audit', auditRouter).filter((r) => /export|report|verify/.test(r));
      assert.ok(admins.length);
      for (const r of admins) assert.equal((await call('cs', r.split(' ')[0]!, r.split(' ')[1]!.replace(/:\w+/g, id), r.startsWith('GET') ? undefined : {})).status, 403, r);
      for (const path of ['/templates', `/templates/${id}`]) assert.equal((await call('cs', 'GET', path)).status, 403, path);
    });

    await t.test('every type and property type, with Job Information filled in and nothing else', async () => {
      const kinds: [string, string, string, string, string?][] = [
        ['dilapidation', 'residential_house', 'Dilapidation', 'Residential House'], ['dilapidation', 'apartment', 'Dilapidation', 'Apartment'],
        ['dilapidation', 'commercial_properties', 'Dilapidation', 'Commercial Properties'], ['dilapidation', 'public_assets', 'Dilapidation', 'Public Assets'],
        ['pre_purchase', 'apartment', 'Pre-Purchase', 'Apartment'], ['pre_purchase', 'commercial_properties', 'Pre-Purchase', 'Commercial Properties'],
        ['construction_stage', 'residential_house', 'Construction Stage', 'Residential House', 'pre_pour'], ['construction_stage', 'apartment', 'Construction Stage', 'Apartment', 'slab'],
        ['investigations', 'residential_house', 'Investigations', 'Residential House'], ['investigations', 'apartment', 'Investigations', 'Apartment'], ['investigations', 'commercial_properties', 'Investigations', 'Commercial Properties'],
      ];
      for (const [i, [typeId, propertyId, type, property, stageId]] of kinds.entries()) {
        outbox.length = 0;
        const typed = `${digits}${10 + i}`;
        const made = await make({ typeId, propertyId, jobNo: typed, ...(stageId ? { stageId } : {}) });
        const r = (await row(made.id))!;
        const jobNo = `${stageId ? 'V' : 'VIC-'}${typed}`;
        assert.deepEqual([r.inspectionType, r.propertyType, r.jobNo, r.client, r.address, r.suburb, r.date.toISOString().slice(0, 10)], [type, property, jobNo, `${tag} client`, '1 Test St, Richmond VIC 3121', null, '2026-12-30']);
        assert.deepEqual([r.status, r.inspectorId, r.preparedById, r.openedAt, r.submittedFromPhoneAt, r.saveNumber, r.lastSavedDevice], ['DRAFT', u.a.id, u.admin.id, null, null, 1, null]);
        const answers = {
          jobNumber: jobNo, clientName: `${tag} client`, inspectionAddress: '1 Test St, Richmond VIC 3121', inspectionDate: '2026-12-30',
          assignedInspector: stageId ? `${tag[0]!.toUpperCase()}A` : `${tag} a`, ...(stageId ? { constructionStage: stageId } : {}),
        };
        assert.deepEqual(r.sections.map((s) => [s.key, s.name, s.status, s.answers, s.fields]), [['job-info', 'Job Information', 'PARTIAL', answers, answers]]);
        assert.deepEqual([outbox.length, lastMail().to], [1, u.a.email]);
        assert.match(lastMail().subject, new RegExp(`New inspection for you: ${jobNo}`));
        assert.ok(lastMail().text.includes(`Inspection: ${type}, ${property}${stageId === 'pre_pour' ? ', Pre-Pour' : stageId === 'slab' ? ', Slab Down' : ''}\n`), lastMail().text);
      }
    });

    await t.test('wrong combinations, missing details and unavailable inspectors are refused', async () => {
      const before = await prisma.inspection.count({ where: { client: `${tag} client` } });
      const refused: [Json, string | undefined][] = [
        [{ propertyId: 'public_assets' }, 'BAD_KIND'], [{ typeId: 'investigations', propertyId: 'public_assets' }, 'BAD_KIND'],
        [{ typeId: 'construction_stage', propertyId: 'commercial_properties', stageId: 'slab' }, 'BAD_KIND'], [{ typeId: 'construction_stage' }, 'BAD_KIND'], [{ stageId: 'slab' }, 'BAD_KIND'],
        [{ typeId: 'post_dilapidation' }, 'BAD_REQUEST'], [{ typeId: 'construction_stage', stageId: 'roof' }, 'BAD_REQUEST'],
        [{ jobNo: ' ' }, 'BAD_REQUEST'], [{ jobNo: 'VIC-' }, 'JOB_NUMBER_REQUIRED'], [{ client: '' }, 'BAD_REQUEST'], [{ address: '  ' }, 'BAD_REQUEST'], [{ date: '2026-02-30' }, 'BAD_DATE'],
        [{ inspectorId: u.rev.id }, 'BAD_INSPECTOR'], [{ inspectorId: u.off.id }, 'BAD_INSPECTOR'], [{ inspectorId: u.qc.id }, 'BAD_INSPECTOR'], [{ inspectorId: '00000000-0000-4000-8000-000000000000' }, 'BAD_INSPECTOR'], [{ inspectorId: '' }, 'BAD_REQUEST'],
      ];
      for (const [over, why] of refused) {
        const r = await call('admin', 'POST', '/web/inspections', job(over));
        assert.deepEqual([r.status, code(r)], [400, why], JSON.stringify(over));
      }
      assert.equal(await prisma.inspection.count({ where: { client: `${tag} client` } }), before, 'nothing was made');
    });

    await t.test('the same job is not sent twice, nor its number used for another; the stages of one building share it', async () => {
      const first = await make({ jobNo: 'V990001', address: '2 Same St' });
      const again = await call('admin', 'POST', '/web/inspections', job({ jobNo: '990001', address: '2 same st' }));
      assert.deepEqual([again.status, code(again), again.body.error.details.inspectionId], [409, 'ALREADY_SENT', first.id]);
      const pair = await Promise.all([1, 2].map(() => call('admin', 'POST', '/web/inspections', job({ jobNo: '990002' }))));
      assert.deepEqual(pair.map((r) => r.status).sort(), [201, 409], 'pressed twice at once');
      // (Using it again once an admin approves it: modules/jobNumbers/jobNumbers.flow.test.ts.)
      const other = await call('admin', 'POST', '/web/inspections', job({ jobNo: 'v 990001', address: '4 Same St' }));
      assert.deepEqual([other.status, code(other), other.body.error.details.places.map((p: Json) => p.id)], [409, 'NUMBER_USED', [first.id]]);
      assert.match(other.body.error.message, /^VIC-990001 has already been used: Pre-Purchase, 2 Same St, .* client\. To use it again, an admin has to approve it\./);
      const stage = { typeId: 'construction_stage', jobNo: '990003', address: '2 Same St' };
      await make({ ...stage, stageId: 'slab' });
      await make({ ...stage, stageId: 'framework' });
      assert.equal(code(await call('admin', 'POST', '/web/inspections', job({ ...stage, stageId: 'slab' }))), 'ALREADY_SENT');
      assert.equal(code(await call('admin', 'POST', '/web/inspections', job({ ...stage, stageId: 'slab', inspectorId: u.b.id }))), 'NUMBER_USED', 'the same stage for another inspector');
    });

    await t.test('who sees it, and how it is marked', async () => {
      const dated = await make({ jobNo: '990011' });
      const undated = await make({ jobNo: '990012', date: null });
      const mark = (i: Json | undefined) => i && [i.status, i.officeJob];
      assert.deepEqual(mark(await listed('admin', dated.id)), ['draft', { byId: u.admin.id, notStarted: true, dateSet: true, stageId: null }]);
      assert.deepEqual(mark(await listed('a', undated.id)), ['draft', { byId: u.admin.id, notStarted: true, dateSet: false, stageId: null }]);
      assert.deepEqual([dated.officeJob.dateSet, undated.officeJob.dateSet], [true, false], 'the same in full');
      const staged = await make({ typeId: 'construction_stage', stageId: 'lock_up', jobNo: '990013' });
      assert.deepEqual([staged.officeJob.stageId, (await listed('admin', staged.id))?.officeJob.stageId], ['lock_up', 'lock_up']);
      assert.equal(await listed('rev', dated.id), undefined, 'reviewers do not see an inspection before it is sent for review');
      assert.equal(await listed('b', dated.id), undefined);
      assert.equal((await call('b', 'GET', `/web/inspections/${dated.id}`)).status, 404);
      const onPhone = await mine('a', dated.id);
      assert.deepEqual([onPhone?.newFromOffice, onPhone?.jobNo, onPhone?.date, onPhone?.sections, onPhone?.assignmentId], [true, 'VIC-990011', '2026-12-30', 0, null]);
      assert.deepEqual([onPhone?.stageId, (await mine('a', staged.id))?.stageId], [null, 'lock_up'], 'two stages of one job have the same number');
      assert.equal(await mine('b', dated.id), undefined);
      // Looking at it, the admin has not opened it for the inspector.
      assert.equal((await call('admin', 'GET', `/web/inspections/${dated.id}`)).status, 200);
      assert.equal((await row(dated.id))!.openedAt, null);
      // Not a problem to look into, however long it waits; one its inspector opened and left empty is.
      await prisma.inspection.update({ where: { id: dated.id }, data: { createdAt: new Date(Date.now() - 5 * 24 * 3600 * 1000) } });
      const flagged = async () => ((await call('admin', 'GET', '/web/submission-health')).body.flagged as Json[]).some((f) => f.id === dated.id);
      assert.equal(await flagged(), false);
      await prisma.inspection.update({ where: { id: dated.id }, data: { openedAt: new Date(Date.now() - 2 * 24 * 3600 * 1000) } });
      assert.equal(await flagged(), true);
    });

    await t.test('until its inspector opens it, the office can change it', async () => {
      const made = await make({ typeId: 'construction_stage', stageId: 'framework', jobNo: '990021' });
      outbox.length = 0;
      assert.equal((await change(made.id, { jobNo: 'V990021' })).status, 200);
      assert.equal(outbox.length, 0, 'nothing changed: nobody is told');
      assert.equal((await row(made.id))!.saveNumber, 1);

      const changed = await change(made.id, { jobNo: '990022', client: 'New client', address: '9 New St, Kew', date: null });
      assert.equal(changed.status, 200);
      assert.deepEqual([changed.body.inspection.jobNo, changed.body.inspection.officeJob], ['V990022', { byId: u.admin.id, notStarted: true, dateSet: false, stageId: 'framework' }]);
      const r = (await row(made.id))!;
      assert.deepEqual([r.jobNo, r.client, r.address, r.date.getTime(), r.saveNumber], ['V990022', 'New client', '9 New St, Kew', r.createdAt.getTime(), 2]);
      assert.deepEqual(r.sections.map((s) => s.answers), [{ jobNumber: 'V990022', clientName: 'New client', inspectionAddress: '9 New St, Kew', assignedInspector: `${tag[0]!.toUpperCase()}A`, constructionStage: 'framework' }], 'the stage stays');
      assert.deepEqual(r.sections.map((s) => s.fields), r.sections.map((s) => s.answers));
      assert.deepEqual([outbox.length, lastMail().to], [1, u.a.email]);
      assert.match(lastMail().subject, /changed the details of V990022/);
      assert.match(lastMail().text, /it was V990021/);
      assert.match(lastMail().text, /Not set: it is the day you start/);

      // Another inspector: both are told, and only the new one has it.
      outbox.length = 0;
      const given = await change(made.id, { jobNo: '990022', client: 'New client', address: '9 New St, Kew', date: null, inspectorId: u.b.id });
      assert.equal(given.status, 200);
      assert.deepEqual(outbox.map((m) => [m.to, m.subject]), [[u.a.email, '[ACE SPECT] V990022 was given to another inspector'], [u.b.email, '[ACE SPECT] New inspection for you: V990022']]);
      assert.equal(await mine('a', made.id), undefined);
      assert.ok(await mine('b', made.id));
      assert.equal((await call('a', 'GET', `/inspections/${made.id}/continue`)).status, 403, 'nor from an old list');
      assert.equal((await row(made.id))!.openedAt, null);
      assert.equal(((await row(made.id))!.sections[0]!.answers as Json).assignedInspector, `${tag[0]!.toUpperCase()}B`);
      for (const bad of [{ inspectorId: u.off.id }, { jobNo: 'V' }, { date: '2026-02-30' }]) assert.equal((await change(made.id, bad)).status, 400, JSON.stringify(bad));
      await drainAudit();
      const trail = await prisma.auditEvent.findMany({ where: { inspectionId: made.id, action: { startsWith: 'inspection.office_' } }, orderBy: { occurredAt: 'asc' }, select: { action: true, actorId: true } });
      assert.deepEqual(trail, ['inspection.office_create', 'inspection.office_change', 'inspection.office_change'].map((action) => ({ action, actorId: u.admin.id })));
    });

    await t.test('also what kind of inspection it is: picked wrong, put right', async () => {
      const made = await make({ typeId: 'dilapidation', propertyId: 'residential_house', jobNo: '990025' });
      outbox.length = 0;
      const same = { jobNo: '990025' };
      const street = await change(made.id, { ...same, typeId: 'dilapidation', propertyId: 'public_assets' });
      assert.deepEqual([street.status, street.body.inspection.type, street.body.inspection.propertyType, street.body.reportFreed], [200, 'Dilapidation', 'Public Assets', false]);
      assert.match(lastMail().subject, /changed the details of VIC-990025/);
      assert.ok(lastMail().text.includes('Inspection: Dilapidation, Public Assets\n'), lastMail().text);
      const onPhone = await mine('a', made.id);
      assert.deepEqual([onPhone?.inspectionType, onPhone?.propertyType, onPhone?.newFromOffice], ['Dilapidation', 'Public Assets', true]);
      // To a construction stage: the number has that form's start, and Job Information asks for initials and the stage.
      const stage = { ...same, typeId: 'construction_stage', propertyId: 'apartment' };
      for (const bad of [stage, { ...stage, stageId: 'roof' }, { ...stage, propertyId: 'public_assets', stageId: 'slab' }, { ...same, typeId: 'pre_purchase', propertyId: 'public_assets' }]) assert.equal((await change(made.id, bad)).status, 400, JSON.stringify(bad));
      const staged = await change(made.id, { ...stage, stageId: 'slab' });
      assert.deepEqual([staged.status, staged.body.inspection.jobNo, staged.body.inspection.officeJob.stageId], [200, 'V990025', 'slab']);
      assert.deepEqual((await row(made.id))!.sections.map((s) => [s.key, (s.answers as Json).constructionStage, (s.answers as Json).assignedInspector]), [['job-info', 'slab', `${tag[0]!.toUpperCase()}A`]]);
      // The previous stage's report that was uploaded for it is for that stage only.
      const f = new FormData();
      for (const [k, v] of Object.entries({ target: 'slab', clientText: '1. The garage door sticks.', inspectionId: made.id })) f.append(k, v);
      const report = (await call('admin', 'POST', '/previous-stage/reports', f)).body.report as Json;
      assert.equal(report.linkedInspectionId, made.id);
      const linkedTo = async () => (await prisma.previousStageReport.findUniqueOrThrow({ where: { id: report.id } })).linkedInspectionId;
      assert.deepEqual([(await change(made.id, { ...stage, propertyId: 'residential_house', stageId: 'slab' })).body.reportFreed, await linkedTo()], [false, made.id], 'another property type: it stays');
      assert.deepEqual([(await change(made.id, { ...stage, stageId: 'framework' })).body.reportFreed, await linkedTo()], [true, null]);
      // A page that was open before this could be changed sends no type: it stays what it is.
      assert.deepEqual([(await change(made.id, { ...same, client: 'Another client' })).status, (await row(made.id))!.inspectionType, (await listed('admin', made.id))?.officeJob.stageId], [200, 'Construction Stage', 'framework']);
      await prisma.previousStageReport.delete({ where: { id: report.id } });
      // Opened: no longer.
      assert.equal((await call('a', 'GET', `/inspections/${made.id}/continue`)).status, 200);
      assert.equal(code(await change(made.id, { ...same, typeId: 'dilapidation', propertyId: 'apartment' })), 'OPENED');
      assert.equal((await row(made.id))!.inspectionType, 'Construction Stage');
    });

    await t.test('or cancel it', async () => {
      const made = await make({ jobNo: '990031' });
      outbox.length = 0;
      assert.deepEqual((await cancel(made.id)).body, { cancelled: true });
      assert.equal(await row(made.id), null);
      assert.equal(await prisma.section.count({ where: { inspectionId: made.id } }), 0);
      assert.deepEqual(outbox.map((m) => [m.to, m.subject]), [[u.a.email, '[ACE SPECT] VIC-990031 was cancelled']]);
      assert.deepEqual([(await cancel(made.id)).status, (await change(made.id)).status], [404, 404]);
      assert.equal((await call('a', 'GET', `/inspections/${made.id}/continue`)).status, 404);
      await drainAudit();
      const kept = await prisma.auditEvent.findFirst({ where: { inspectionId: made.id, action: 'inspection.office_cancel' } });
      assert.equal((kept?.before as Json).address, '1 Test St, Richmond VIC 3121', 'what it was stays in the record');
    });

    await t.test('once opened on the phone it is the inspector’s: no change, no cancelling, and Discard keeps it', async () => {
      const made = await make({ jobNo: '990041', date: null });
      const got = await call('a', 'GET', `/inspections/${made.id}/continue`);
      assert.equal(got.status, 200);
      assert.deepEqual([got.body.inspection.jobNo, got.body.inspection.saveNumber, got.body.inspection.sections.map((s: Json) => [s.key, s.answers.clientName, 'inspectionDate' in s.answers])], ['VIC-990041', 1, [['job-info', `${tag} client`, false]]]);
      assert.equal(got.body.inspection.fromOffice, true, 'the phone asks for no removal when its copy is discarded');
      const opened = (await row(made.id))!.openedAt;
      assert.ok(opened);
      outbox.length = 0;
      for (const r of [await change(made.id, { client: 'Too late' }), await cancel(made.id)]) {
        assert.deepEqual([r.status, code(r)], [409, 'OPENED']);
        assert.match(r.body.error.message, new RegExp(`${tag} a has already opened this job`));
      }
      assert.deepEqual([(await row(made.id))!.client, outbox.length], [`${tag} client`, 0]);
      // Opened, but nothing done yet: still marked new for the inspector, no longer changeable for the office.
      assert.deepEqual([(await mine('a', made.id))?.newFromOffice, (await listed('admin', made.id))?.officeJob.notStarted], [true, false]);

      // The phone saves Job Information and a section, as it does for any inspection.
      const top = { inspectionType: 'Pre-Purchase', propertyType: 'Residential House', jobNo: 'VIC-990041', address: '1 Test St, Richmond VIC 3121', client: `${tag} client`, date: '2026-12-31', deviceId: 'phone-1' };
      assert.equal((await call('a', 'PUT', `/inspections/${made.id}/sync`, { ...top, baseSaveNumber: 1, section: section() })).status, 200);
      const saved = (await row(made.id))!;
      assert.deepEqual([saved.date.toISOString().slice(0, 10), saved.saveNumber, saved.openedAt?.getTime()], ['2026-12-31', 2, opened!.getTime()]);
      assert.deepEqual([(await mine('a', made.id))?.newFromOffice, (await listed('admin', made.id))?.officeJob], [false, null], 'now an inspection like any other');

      const discard = await call('a', 'POST', `/inspections/${made.id}/discard`, { baseSaveNumber: 2, deviceId: 'phone-1' });
      assert.deepEqual([discard.status, code(discard)], [409, 'ASSIGNMENT']);
      assert.match(discard.body.error.message, /assigned by the office: only the copy on the phone was removed/);
      assert.deepEqual((await row(made.id))!.sections.map((s) => s.key), ['job-info', 'driveway'], 'the office’s job is still there, with what was saved');

      // Submitted from the phone, moved to review by the admin.
      const sent = await call('a', 'POST', '/inspections/submit', { ...top, id: made.id, baseSaveNumber: 2, sections: [{ ...section({ key: 'job-info', name: 'Job Information', order: 1, answers: saved.sections[0]!.answers, fields: saved.sections[0]!.answers }) }, section()] });
      assert.equal(sent.status, 201, JSON.stringify(sent.body));
      assert.ok((await row(made.id))!.submittedFromPhoneAt);
      assert.equal((await call('admin', 'POST', `/web/inspections/${made.id}/move-to-review`)).status, 200);
      assert.equal((await listed('rev', made.id))?.status, 'submitted');
    });

    await t.test('opened at the very moment the office changes or cancels it: one of the two happens, never half of each', async () => {
      const jobs = await Promise.all(Array.from({ length: 24 }, (_, i) => make({ jobNo: `9900${80 + i}`, address: `${i} Race St` })));
      const seen = new Set<string>();
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      // For the first pair the inspector is first, for the last pair the office; in between the opening starts a little later each time.
      for (const [i, j] of jobs.entries()) {
        const cancelling = i % 2 === 1;
        const pair = Math.floor(i / 2);
        const opening = () => call('a', 'GET', `/inspections/${j.id}/continue`);
        const acting = () => (cancelling ? cancel(j.id) : change(j.id, { jobNo: `9900${80 + i}`, client: 'Changed', address: `${i} Race St` }));
        const first = pair === 0 ? opening() : null;
        const act = first ? first.then(acting) : acting();
        const open = first ?? (pair === 11 ? act : wait(pair * 2)).then(opening);
        const [opened, done] = await Promise.all([open, act]);
        const after = await row(j.id);
        seen.add(`${cancelling ? 'cancel' : 'change'} ${done.status}`);
        if (done.status !== 200) {
          assert.deepEqual([done.status, code(done), opened.status, opened.body.inspection.client, after!.client], [409, 'OPENED', 200, `${tag} client`, `${tag} client`], 'refused: the inspector has it as it was');
        } else if (cancelling) {
          assert.deepEqual([opened.status, after], [404, null], 'cancelled: there is nothing to open');
        } else {
          assert.deepEqual([opened.status, opened.body.inspection.client, after!.client], [200, 'Changed', 'Changed'], 'changed first: the inspector gets the new details');
          assert.equal((opened.body.inspection.sections as Json[])[0]!.answers.clientName, 'Changed');
        }
      }
      assert.deepEqual([...seen].sort(), ['cancel 200', 'cancel 409', 'change 200', 'change 409'], 'both came first at some point');
    });

    await t.test('or opened on the website, where what is put right in Job Information is what the lists and the report show', async () => {
      const made = await make({ jobNo: '990051', date: null });
      const page = await call('a', 'GET', `/web/inspections/${made.id}`);
      assert.deepEqual([page.status, page.body.inspection.officeJob.notStarted], [200, false]);
      assert.deepEqual([code(await change(made.id)), code(await cancel(made.id))], ['OPENED', 'OPENED']);
      const answers = { ...(page.body.inspection.sections as Json[])[0]!.answers, inspectionDate: '2027-01-04', inspectionAddress: '1A Test St, Richmond VIC 3121', clientName: 'Corrected' };
      const info = { key: 'job-info', name: 'Job Information', icon: '', order: 0, status: 'complete', reportText: '', fields: { clientName: 'Corrected' }, answers, photos: [], damages: [] };
      assert.equal((await call('a', 'PATCH', `/inspections/${made.id}`, { sections: [info], baseSaveNumber: 1 })).status, 200);
      const r = (await row(made.id))!;
      assert.deepEqual([r.jobNo, r.address, r.client, r.date.toISOString().slice(0, 10), r.lastSavedDevice], ['VIC-990051', '1A Test St, Richmond VIC 3121', 'Corrected', '2027-01-04', 'web']);
      // Emptied by mistake: the details stay as they were.
      assert.equal((await call('a', 'PATCH', `/inspections/${made.id}`, { sections: [{ ...info, answers: { ...answers, inspectionDate: '', inspectionAddress: ' ', jobNumber: '' } }], baseSaveNumber: 2 })).status, 200);
      const kept = (await row(made.id))!;
      assert.deepEqual([kept.jobNo, kept.address, kept.date.toISOString().slice(0, 10)], ['VIC-990051', '1A Test St, Richmond VIC 3121', '2027-01-04']);
    });

    await t.test('the previous stage’s report is tied to the job at once, and freed if the job is cancelled', async () => {
      const slab = await make({ typeId: 'construction_stage', stageId: 'slab', jobNo: '990061' });
      const upload = (inspectionId: string, target = 'slab') => {
        const f = new FormData();
        f.append('target', target);
        f.append('clientText', '1. The garage door sticks.\n2. Crack in the porch.');
        f.append('inspectionId', inspectionId);
        return call('admin', 'POST', '/previous-stage/reports', f);
      };
      assert.equal((await upload(slab.id, 'framework')).status, 400, 'for another stage');
      const other = await make({ jobNo: '990062' });
      assert.equal((await upload(other.id)).status, 400, 'not a construction stage');
      const made = await upload(slab.id);
      assert.equal(made.status, 202, JSON.stringify(made.body));
      const report = made.body.report as Json;
      assert.equal(report.linkedInspectionId, slab.id);
      assert.equal((await upload(slab.id)).status, 409, 'one report for a job');
      assert.deepEqual((await call('admin', 'GET', `/previous-stage/reports/${report.id}`)).body.report.linkedJob, { id: slab.id, jobNo: 'V990061', address: '1 Test St, Richmond VIC 3121', status: 'DRAFT', inspector: `${tag} a` });

      // Its inspector gets it once it is checked, and is not asked "is this your job?". Given to another inspector, it goes along.
      const look = async (who: Who) => call(who, 'GET', `/inspections/${slab.id}/previous-stage?stage=slab`);
      assert.deepEqual((await look('a')).body, { state: 'none' });
      assert.equal((await call('admin', 'PATCH', `/previous-stage/reports/${report.id}`, { checked: true })).status, 200);
      assert.deepEqual([(await look('a')).body.state, (await look('a')).body.report.clientIssues.length], ['linked', 2]);
      assert.equal((await change(slab.id, { jobNo: '990061', inspectorId: u.b.id })).status, 200);
      assert.deepEqual([(await look('b')).body.state, (await look('a')).status], ['linked', 404]);
      assert.equal((await prisma.previousStageReport.findUnique({ where: { id: report.id } }))?.linkedInspectorId, u.b.id);

      assert.equal((await cancel(slab.id)).status, 200);
      const freed = (await prisma.previousStageReport.findUnique({ where: { id: report.id } }))!;
      assert.deepEqual([freed.linkedInspectionId, freed.linkedInspectorId, freed.linkedAt, freed.status, freed.declinedBy], [null, null, null, 'checked', []]);
      assert.equal((await upload(slab.id)).status, 400, 'the job is gone');
    });

    await t.test('an inspection the office did not make is not changed or cancelled here', async () => {
      const own = await prisma.inspection.create({ data: { inspectorId: u.a.id, client: `${tag} client`, status: 'DRAFT' } });
      for (const r of [await change(own.id), await cancel(own.id)]) assert.deepEqual([r.status, code(r)], [409, 'NOT_OFFICE_JOB']);
      assert.ok(await row(own.id));
      assert.equal((await call('a', 'GET', `/web/inspections/${own.id}`)).body.inspection.officeJob, null);
      assert.equal((await row(own.id))!.openedAt, null);
    });

    await t.test('one an inspector starts on the website is not "sent from phone", and can be continued on the phone', async () => {
      const start = (over: Json) => call('a', 'POST', '/inspections/submit', { inspectionType: 'Pre-Purchase', propertyType: 'Apartment', jobNo: `VIC-99007${over.n}`, address: '7 Web St', suburb: 'Kew', client: `${tag} client`, date: '2026-12-30', sections: [section({ status: 'pending', answers: undefined, reportText: '' })], ...over.more });
      const web = await start({ n: 1, more: { deviceId: 'web' } });
      const phone = await start({ n: 2, more: { deviceId: 'phone-1' } });
      const old = await start({ n: 3, more: {} });
      const ids = [web, phone, old].map((r) => { assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.inspectionId as string; });
      assert.deepEqual(await Promise.all(ids.map(async (id) => !!(await row(id))!.submittedFromPhoneAt)), [false, true, true], 'an older app does not say which device it is');
      const listedOnPhone = await mine('a', ids[0]!);
      assert.deepEqual([listedOnPhone?.lastSavedFrom, listedOnPhone?.newFromOffice], ['web', false]);
      assert.equal(await mine('a', ids[1]!), undefined);
      assert.equal((await call('a', 'GET', `/inspections/${ids[0]}/continue`)).status, 200);
      // Its suburb is on its own, so its address is not taken from Job Information.
      const info = { key: 'job-info', name: 'Job Information', icon: '', order: 0, status: 'complete', reportText: '', fields: {}, answers: { inspectionAddress: '7 Web St, Kew', inspectionDate: '2027-01-05' }, photos: [], damages: [] };
      assert.equal((await call('a', 'PATCH', `/inspections/${ids[0]}`, { sections: [info] })).status, 200);
      const r = (await row(ids[0]!))!;
      assert.deepEqual([r.address, r.suburb, r.date.toISOString().slice(0, 10)], ['7 Web St', 'Kew', '2026-12-30']);
    });
  } finally {
    server.close();
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    const people = Object.values(u).map((x) => x.id);
    const made = (await prisma.inspection.findMany({ where: { inspectorId: { in: people } }, select: { id: true } })).map((i) => i.id);
    await prisma.previousStageReport.deleteMany({ where: { createdById: { in: [u.admin.id, u.cs.id] } } });
    await prisma.reviewJob.deleteMany({ where: { inspectionId: { in: made } } });
    await prisma.inspection.deleteMany({ where: { id: { in: made } } });
    await drainAudit();
    await prisma.templateAcceptance.deleteMany({ where: { inspectorId: { in: people } } });
    await prisma.user.deleteMany({ where: { id: { in: people } } });
    await prisma.$disconnect();
  }
});
