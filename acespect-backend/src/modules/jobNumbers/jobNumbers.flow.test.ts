/**
 * Points 20 and 21: a job number that has been used is shown and refused, and may be used again once another admin approves it. Through the real
 * app (routes, sign-in, roles, Prisma, audit trail, mail outbox) against a real local PostgreSQL database. Skipped unless TEST_DATABASE_URL
 * points at a scratch database that has had `prisma migrate deploy` run on it. It makes its own users, inspections and prior reports, and
 * removes them afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';

const url = process.env.TEST_DATABASE_URL;

test('a job number that has been used', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async (t) => {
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

  const tag = `jn${Date.now()}`;
  const roles = { admin: 'ADMIN', boss: 'ADMIN', cs: 'CLIENT_SERVICES', cs2: 'CLIENT_SERVICES', rev: 'REVIEWER', a: 'INSPECTOR', b: 'INSPECTOR' } as const;
  type Who = keyof typeof roles;
  const u = Object.fromEntries(await Promise.all(Object.entries(roles).map(async ([k, role]) => [k, await prisma.user.create({
    data: { email: `${tag}-${k}@example.test`, name: `${tag} ${k}`, role, houspectAccess: true, isActive: true },
  })]))) as Record<Who, { id: string; email: string; name: string }>;
  const token = (who: Who) => signAccessToken({ sub: u[who].id, role: roles[who], tv: 0 }, 15);
  const server: Server = await new Promise((resolve) => { const s = createApp().listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type Json = Record<string, any>;
  const call = async (who: Who, method: string, path: string, body?: unknown) => {
    const r = await fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${token(who)}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) } });
    const text = await r.text();
    return { status: r.status, body: (text ? JSON.parse(text) : {}) as Json };
  };
  const code = (r: { body: Json }) => r.body.error?.code as string | undefined;
  // Numbers nobody else has: the last digits of the clock, then two for each place they are used at.
  const no = (n: number) => `${String(Date.now()).slice(0, 2)}${tag.slice(-6)}${10 + n}`;
  const client = `${tag} client`;
  const job = (n: number, over: Json = {}): Json => ({ typeId: 'pre_purchase', propertyId: 'residential_house', jobNo: no(n), client, address: '1 Test St, Richmond VIC 3121', date: null, inspectorId: u.a.id, ...over });
  const send = (who: Who, n: number, over: Json = {}) => call(who, 'POST', '/web/inspections', job(n, over));
  const make = async (n: number, over: Json = {}, who: Who = 'admin'): Promise<Json> => { const r = await send(who, n, over); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.inspection as Json; };
  const check = async (n: number | string, over: Json = {}, who: Who = 'cs') => {
    const r = await call(who, 'GET', `/job-numbers/check?${new URLSearchParams({ jobNo: typeof n === 'string' ? n : no(n), ...over })}`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body;
  };
  const ask = (who: Who, body: Json) => call(who, 'POST', '/job-numbers/requests', body);
  const asks = async (who: Who, body: Json): Promise<Json> => { const r = await ask(who, body); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.request as Json; };
  const decide = (who: Who, id: string, approve: boolean, note = '') => call(who, 'POST', `/job-numbers/requests/${id}/decide`, { approve, note });
  const list = async (who: Who) => ((await call(who, 'GET', '/job-numbers/requests')).body.requests as Json[]).filter((r) => r.askedBy.startsWith(tag));
  const rowsOf = (n: number) => prisma.inspection.findMany({ where: { client, jobNo: { endsWith: no(n) } }, orderBy: { createdAt: 'asc' } });
  const subjects = () => outbox.filter((m) => m.to.startsWith(tag)).map((m) => [m.to.slice(tag.length + 1).split('@')[0], m.subject.replace('[ACE SPECT] ', '')]);
  const prior = (n: number, over: Json = {}) => prisma.baselineReport.create({
    data: { source: 'pdf', status: 'checked', jobNo: `V${no(n)}`, propertyType: 'Public Assets', originalJobNo: null, client, address: '9 Sample Rd, Kew', pdfName: 'x.pdf', createdById: u.cs.id, sections: [], meta: {}, ...over },
  });

  try {
    await t.test('only the office: others are not told where a number is used, and cannot ask or answer', async () => {
      const id = '00000000-0000-4000-8000-000000000000';
      for (const who of ['rev', 'a'] as const) {
        for (const [method, path, body] of [['GET', `/check?jobNo=${no(1)}`], ['GET', '/requests'], ['POST', '/requests', {}], ['POST', `/requests/${id}/decide`, { approve: true }], ['DELETE', `/requests/${id}`]] as const) {
          assert.equal((await call(who, method, `/job-numbers${path}`, body)).status, 403, `${who} ${method} ${path}`);
        }
      }
      assert.equal((await fetch(`${base}/job-numbers/requests`)).status, 401);
      for (const bad of [{}, { kind: 'new' }, { kind: 'post', reportId: id }, { kind: 'change', inspectionId: id }, { kind: 'other' }]) assert.equal((await ask('cs', bad)).status, 400, JSON.stringify(bad));
      assert.equal((await decide('boss', id, true)).status, 404);
      assert.equal((await call('cs', 'DELETE', `/job-numbers/requests/${id}`)).status, 404);
    });

    await t.test('where it is used: inspections however the number is written, one being prepared, and a prior report that was uploaded', async () => {
      assert.deepEqual(await check(1), { places: [], needsApproval: false, request: null });
      const first = await make(1, { client: client });
      for (const typed of [`V${no(1)}`, `vic ${no(1)}`, no(1)]) assert.deepEqual((await check(typed)).places.map((p: Json) => p.id), [first.id], typed);
      for (const typed of [`${no(1)}-B`, no(1).slice(0, -1), '', 'VIC-']) assert.deepEqual(await check(typed), { places: [], needsApproval: false, request: null }, typed);
      const { places, needsApproval } = await check(1);
      assert.equal(needsApproval, true);
      assert.deepEqual(places, [{ kind: 'inspection', id: first.id, jobNo: `VIC-${no(1)}`, type: 'Pre-Purchase', propertyType: 'Residential House', stageId: null, client, address: '1 Test St, Richmond VIC 3121', status: 'draft', returned: false, preparing: null }]);
      assert.deepEqual((await check(1, { inspectionId: first.id })).places, [], 'its own number');
      const named = await make(1, { jobNo: `B-${no(1)}` });
      for (const typed of [`B-${no(1)}`, `VB-${no(1)}`, `VIC-B-${no(1)}`]) assert.deepEqual((await check(typed)).places.map((p: Json) => p.id), [named.id], typed);
      // An inspector's own one counts too, with its suburb and where it stands.
      const own = await prisma.inspection.create({ data: { inspectorId: u.b.id, client, jobNo: `V${no(1)}`, status: 'DRAFT', returnedAt: new Date(), address: '5 Own St', suburb: 'Kew', inspectionType: 'Dilapidation', propertyType: 'Apartment' } });
      assert.deepEqual((await check(1)).places.map((p: Json) => [p.id, p.address, p.returned]), [[own.id, '5 Own St, Kew', true], [first.id, '1 Test St, Richmond VIC 3121', false]], 'newest first');
      // A post-dilapidation that is being prepared, and the number its prior report had.
      const being = await prior(2, { status: 'draft', originalJobNo: `V${no(3)}` });
      assert.deepEqual((await check(2)).places.map((p: Json) => [p.kind, p.id, p.type, p.propertyType, p.status, p.preparing]), [['preparing', being.id, 'Dilapidation', 'Public Assets', 'draft', 'draft']]);
      assert.deepEqual(await check(2, { reportId: being.id }), { places: [], needsApproval: false, request: null }, 'its own number');
      assert.deepEqual((await check(3, { reportId: being.id })).places.map((p: Json) => [p.kind, p.jobNo, p.status]), [['prior', `V${no(3)}`, null]], 'the new inspection does not have the number of the prior one');
      await prisma.inspection.delete({ where: { id: own.id } });
      await prisma.baselineReport.delete({ where: { id: being.id } });
      assert.deepEqual((await check(2)).places, [], 'deleted: free again');
    });

    await t.test('the stages of one building share their number', async () => {
      const stage = { typeId: 'construction_stage', stageId: 'slab' };
      const slab = await make(4, stage);
      const other = await check(4, { stageId: 'framework', address: '1 Test Street, Richmond' });
      assert.deepEqual([other.needsApproval, other.places.map((p: Json) => [p.id, p.stageId])], [false, [[slab.id, 'slab']]], 'named, and nothing to approve');
      for (const [why, over] of [['the same stage', { stageId: 'slab', address: '1 Test St' }], ['another building', { stageId: 'framework', address: '3 Hill St' }], ['another type', { address: '1 Test St' }]] as const) assert.equal((await check(4, over)).needsApproval, true, why);
      const frame = await make(4, { ...stage, stageId: 'framework', address: '1 Test Street, Richmond' });
      // Made into something else, it is a second use after all; corrected otherwise, it keeps the number it has.
      const change = (over: Json) => call('admin', 'PATCH', `/web/inspections/${frame.id}/office-job`, job(4, { ...stage, stageId: 'framework', address: '1 Test Street, Richmond', ...over }));
      assert.equal(code(await change({ typeId: 'pre_purchase', stageId: null })), 'NUMBER_USED');
      assert.equal(code(await change({ stageId: 'slab' })), 'NUMBER_USED');
      assert.equal((await change({ client: `${client}` , date: '2027-01-05' })).status, 200);
      assert.equal((await change({ stageId: 'lock_up' })).status, 200);
    });

    await t.test('a used number is refused however the job is made, and two at the same moment do not both get it', async () => {
      await make(5);
      for (const who of ['admin', 'cs'] as const) {
        const r = await send(who, 5, { typeId: 'dilapidation', propertyId: 'apartment', address: '7 Other St' });
        assert.deepEqual([r.status, code(r), r.body.error.details.places.length], [409, 'NUMBER_USED', 1]);
      }
      const free = await make(6);
      const moved = await call('admin', 'PATCH', `/web/inspections/${free.id}/office-job`, job(5, { address: '1 Test St, Richmond VIC 3121' }));
      assert.deepEqual([moved.status, code(moved)], [409, 'NUMBER_USED']);
      assert.equal((await prisma.inspection.findUniqueOrThrow({ where: { id: free.id } })).jobNo, `VIC-${no(6)}`);
      const report = await prior(5);
      const post = await call('cs', 'POST', `/post-dilapidation/originals/${report.id}/jobs`, { inspectorId: u.a.id, jobNo: `V${no(5)}` });
      assert.deepEqual([post.status, code(post)], [409, 'NUMBER_USED']);
      assert.equal(await prisma.inspection.count({ where: { baselineReportId: report.id } }), 0);
      await prisma.baselineReport.delete({ where: { id: report.id } });
      const pair = await Promise.all([send('admin', 7, { address: '1 First St' }), send('cs', 7, { address: '2 Second St', jobNo: `v${no(7)}` })]);
      assert.deepEqual([pair.map((r) => r.status).sort(), (await rowsOf(7)).length], [[201, 409], 1]);
    });

    await t.test('a new job: asked for, approved by another admin, and sent in that moment by the one who asked', async () => {
      const used = await make(8);
      outbox.length = 0;
      const wanted = job(8, { typeId: 'dilapidation', propertyId: 'public_assets', address: '8 Kerb St', inspectorId: u.b.id });
      const asked = await asks('cs', { kind: 'new', reason: ' The second visit. ', job: wanted });
      assert.deepEqual([asked.status, asked.jobNo, asked.type, asked.propertyType, asked.address, asked.inspector, asked.reason, asked.askedBy, asked.mine, asked.mayDecide, asked.places.map((p: Json) => p.id)],
        ['pending', `VIC-${no(8)}`, 'Dilapidation', 'Public Assets', '8 Kerb St', `${tag} b`, 'The second visit.', `${tag} cs`, true, false, [used.id]]);
      assert.equal((await rowsOf(8)).length, 1, 'nothing is made yet');
      assert.deepEqual(subjects().sort(), [['admin', `Approve job number VIC-${no(8)}?`], ['boss', `Approve job number VIC-${no(8)}?`]]);
      assert.match(outbox.at(-1)!.text, /cs wants to use job number VIC-\d+ again, for Dilapidation, Public Assets, .* client, 8 Kerb St\.\n\nIt is already used in: VIC-\d+, Pre-Purchase, Residential House, 1 Test St, Richmond VIC 3121\.\n\nTheir reason: The second visit\./);

      // Every admin sees it, Client Services only what they asked for themselves. Neither they nor the inspector can approve it.
      assert.deepEqual([(await list('boss')).map((r) => [r.id, r.mayDecide, r.places.length]), (await list('cs')).map((r) => [r.id, r.mayDecide]), (await list('cs2')).length], [[[asked.id, true, 1]], [[asked.id, false]], 0]);
      const refused = await decide('cs', asked.id, true);
      assert.deepEqual([refused.status, code(refused), refused.body.error.message], [403, 'NOT_YOURS_TO_DECIDE', 'You asked for this yourself: another admin has to approve it.']);
      assert.equal((await decide('cs2', asked.id, true)).body.error.message, 'Only an admin can approve a job number.');

      outbox.length = 0;
      const done = await decide('boss', asked.id, true, 'Fine.');
      assert.equal(done.status, 200, JSON.stringify(done.body));
      const made = await prisma.inspection.findUniqueOrThrow({ where: { id: done.body.inspectionId } });
      assert.deepEqual([made.jobNo, made.inspectionType, made.propertyType, made.address, made.inspectorId, made.preparedById, made.status], [`VIC-${no(8)}`, 'Dilapidation', 'Public Assets', '8 Kerb St', u.b.id, u.cs.id, 'DRAFT']);
      assert.deepEqual(subjects(), [['b', `New inspection for you: VIC-${no(8)}`], ['cs', `Job number VIC-${no(8)} was approved`]]);
      assert.match(outbox[0]!.text, new RegExp(`${tag} cs has sent you a new inspection`));
      assert.match(outbox[1]!.text, new RegExp(`${tag} boss has approved using job number .* again, for Dilapidation, Public Assets, .*\\n\\nTheir note: Fine\\.\\n\\nThe job was sent to ${tag} b\\.`));
      // Answered: gone from the admins' list. The one who asked sees the answer until they put it away.
      assert.deepEqual([(await list('boss')).length, (await list('cs')).map((r) => [r.status, r.decidedBy, r.note, r.inspectionId])], [0, [['approved', `${tag} boss`, 'Fine.', made.id]]]);
      assert.equal(code(await decide('admin', asked.id, true)), 'ANSWERED');
      assert.equal((await call('cs2', 'DELETE', `/job-numbers/requests/${asked.id}`)).status, 404, 'not theirs to put away');
      assert.equal((await call('cs', 'DELETE', `/job-numbers/requests/${asked.id}`)).status, 200);
      assert.equal((await list('cs')).length, 0);
      // The job has its number now: other changes of it need nobody, and a third job needs an approval of its own.
      assert.equal((await call('cs', 'PATCH', `/web/inspections/${made.id}/office-job`, { ...wanted, address: '10 Kerb St' })).status, 200);
      assert.equal(code(await send('cs', 8, { address: '12 Kerb St' })), 'NUMBER_USED');
    });

    await t.test('declined: nothing is made, and the one who asked is told why', async () => {
      await make(9);
      const asked = await asks('cs', { kind: 'new', reason: '', job: job(9, { address: '9 Other St' }) });
      outbox.length = 0;
      assert.equal((await decide('admin', asked.id, false, 'Use a new number.')).status, 200);
      assert.equal((await rowsOf(9)).length, 1);
      assert.deepEqual(subjects(), [['cs', `Job number VIC-${no(9)} was declined`]]);
      assert.match(outbox[0]!.text, /Their note: Use a new number\.\n\nUse another number, or talk to them\./);
      assert.deepEqual((await list('cs')).map((r) => [r.status, r.note]), [['declined', 'Use a new number.']]);
      assert.equal(code(await send('cs', 9, { address: '9 Other St' })), 'NUMBER_USED', 'still refused');
      await call('cs', 'DELETE', `/job-numbers/requests/${asked.id}`);
    });

    await t.test('an admin needs another admin too', async () => {
      await make(10);
      const asked = await asks('admin', { kind: 'new', job: job(10, { address: '10 Other St' }) });
      assert.deepEqual([(await decide('admin', asked.id, true)).status, (await rowsOf(10)).length], [403, 1]);
      assert.deepEqual([(await list('admin')).map((r) => [r.mine, r.mayDecide]), (await list('boss')).map((r) => [r.mine, r.mayDecide])], [[[true, false]], [[false, true]]]);
      assert.equal((await decide('boss', asked.id, true)).status, 200);
      assert.equal((await rowsOf(10)).length, 2);
      await call('admin', 'DELETE', `/job-numbers/requests/${asked.id}`);
    });

    await t.test('answered by two admins at the same moment: one job', async () => {
      await make(11);
      const asked = await asks('cs', { kind: 'new', job: job(11, { address: '11 Other St' }) });
      const both = await Promise.all([decide('admin', asked.id, true), decide('boss', asked.id, true)]);
      assert.deepEqual([both.map((r) => r.status).sort(), (await rowsOf(11)).length], [[200, 409], 2]);
      await call('cs', 'DELETE', `/job-numbers/requests/${asked.id}`);
    });

    await t.test('what cannot be made is not asked for, and an approval that cannot be carried out leaves it waiting', async () => {
      const first = await make(12);
      assert.equal(code(await ask('cs', { kind: 'new', job: job(12) })), 'ALREADY_SENT', 'the very same job');
      assert.equal(code(await ask('cs', { kind: 'new', job: job(13) })), 'NUMBER_FREE');
      assert.equal(code(await ask('cs', { kind: 'new', job: job(12, { inspectorId: u.rev.id }) })), 'BAD_INSPECTOR');
      assert.equal(code(await ask('cs', { kind: 'new', job: job(12, { propertyId: 'public_assets' }) })), 'BAD_KIND');
      const asked = await asks('cs', { kind: 'new', job: job(12, { address: '12 Other St', inspectorId: u.b.id }) });
      await prisma.user.update({ where: { id: u.b.id }, data: { isActive: false } });
      assert.equal(code(await decide('boss', asked.id, true)), 'BAD_INSPECTOR');
      assert.deepEqual([(await list('boss')).map((r) => r.status), (await rowsOf(12)).length], [['pending'], 1]);
      await prisma.user.update({ where: { id: u.b.id }, data: { isActive: true } });
      // Asked again for the same job, by then corrected: it takes the place of the first. For another job it is a second request.
      const again = await asks('cs', { kind: 'new', job: job(12, { address: '12 other st', client: `${client}`, inspectorId: u.a.id }) });
      const second = await asks('cs', { kind: 'new', job: job(12, { address: '14 Other St' }) });
      assert.deepEqual((await list('boss')).map((r) => r.id).sort(), [again.id, second.id].sort());
      assert.equal(code(await decide('boss', asked.id, true)), 'NOT_FOUND');
      // Withdrawn by the one who asked; the other is approved though the first job is gone by then.
      assert.equal((await call('cs', 'DELETE', `/job-numbers/requests/${again.id}`)).status, 200);
      assert.equal((await call('admin', 'DELETE', `/web/inspections/${first.id}/office-job`)).status, 200);
      assert.deepEqual((await list('boss')).map((r) => [r.id, r.places.length]), [[second.id, 0]]);
      assert.equal((await decide('boss', second.id, true)).status, 200);
      assert.deepEqual((await rowsOf(12)).map((r) => r.address), ['14 Other St']);
      await call('cs', 'DELETE', `/job-numbers/requests/${second.id}`);
    });

    await t.test('a job that is changed to a used number: changed when it is approved', async () => {
      await make(14);
      const mine = await make(15, {}, 'cs');
      const body = (over: Json = {}) => ({ kind: 'change', inspectionId: mine.id, job: job(14, { address: '15 Long St', ...over }) });
      const asked = await asks('cs', body());
      assert.deepEqual([asked.kind, asked.inspectionId, (await check(14, { inspectionId: mine.id })).request?.id], ['change', mine.id, asked.id]);
      assert.equal((await prisma.inspection.findUniqueOrThrow({ where: { id: mine.id } })).jobNo, `VIC-${no(15)}`);
      assert.equal((await decide('boss', asked.id, true)).status, 200);
      const now = await prisma.inspection.findUniqueOrThrow({ where: { id: mine.id } });
      assert.deepEqual([now.jobNo, now.address, now.preparedById], [`VIC-${no(14)}`, '15 Long St', u.cs.id]);
      assert.equal((await check(14, { inspectionId: mine.id })).needsApproval, false);
      await call('cs', 'DELETE', `/job-numbers/requests/${asked.id}`);

      // Changed by somebody else before it was answered: it was asked of the job as it was.
      const other = await make(16, {}, 'cs');
      const waits = await asks('cs', { kind: 'change', inspectionId: other.id, job: job(14, { address: '16 Long St' }) });
      assert.equal((await call('admin', 'PATCH', `/web/inspections/${other.id}/office-job`, job(16, { address: '18 Long St' }))).status, 200);
      assert.deepEqual([(await list('boss')).length, code(await decide('boss', waits.id, true))], [0, 'NOT_FOUND']);
      // Opened by its inspector before it was answered: it can only be declined.
      const late = await asks('cs', { kind: 'change', inspectionId: other.id, job: job(14, { address: '16 Long St' }) });
      assert.equal((await call('a', 'GET', `/inspections/${other.id}/continue`)).status, 200);
      assert.equal(code(await decide('boss', late.id, true)), 'OPENED');
      assert.equal((await decide('boss', late.id, false)).status, 200);
      await call('cs', 'DELETE', `/job-numbers/requests/${late.id}`);
      // Cancelled: what was asked for it goes with it.
      const gone = await make(17, {}, 'cs');
      await asks('cs', { kind: 'change', inspectionId: gone.id, job: job(14, { address: '17 Long St' }) });
      assert.equal((await call('cs', 'DELETE', `/web/inspections/${gone.id}/office-job`)).status, 200);
      assert.equal((await list('boss')).length, 0);
    });

    await t.test('a post-dilapidation: the number is approved, then it is sent from its page, once', async () => {
      await make(18);
      const report = await prior(18);
      const P = `/post-dilapidation/originals/${report.id}`;
      const sendIt = (jobNo = `V${no(18)}`) => call('cs', 'POST', `${P}/jobs`, { inspectorId: u.a.id, jobNo });
      const state = async () => { const c = await check(18, { reportId: report.id }); return [c.needsApproval, c.request?.status ?? null]; };
      assert.deepEqual(await state(), [true, null]);
      const asked = await asks('cs', { kind: 'post', reportId: report.id, jobNo: `V${no(18)}`, reason: 'Same street' });
      assert.deepEqual([asked.type, asked.propertyType, asked.address, asked.reportId, asked.inspector], ['Dilapidation', 'Public Assets', '9 Sample Rd, Kew', report.id, null]);
      assert.deepEqual([await state(), code(await sendIt())], [[true, 'pending'], 'NUMBER_USED']);
      // Given another number: nobody has to answer any more. Back again, it is asked again.
      assert.equal((await call('cs', 'PATCH', P, { jobNo: `V${no(19)}` })).status, 200);
      assert.equal((await list('boss')).length, 0);
      assert.equal((await call('cs', 'PATCH', P, { jobNo: `V${no(18)}` })).status, 200);
      const again = await asks('cs', { kind: 'post', reportId: report.id, jobNo: `V${no(18)}` });
      assert.equal((await decide('boss', again.id, false, 'Why?')).status, 200);
      assert.deepEqual([await state(), code(await sendIt())], [[true, 'declined'], 'NUMBER_USED']);
      const third = await asks('cs', { kind: 'post', reportId: report.id, jobNo: `V${no(18)}` });
      const before = await prisma.inspection.count({ where: { client } });
      const yes = await decide('admin', third.id, true);
      assert.deepEqual([yes.status, yes.body.inspectionId, await prisma.inspection.count({ where: { client } })], [200, null, before], 'only the number is approved');
      assert.deepEqual([await state(), (await list('cs')).filter((r) => r.status === 'approved').map((r) => r.reportId)], [[false, 'approved'], [report.id]]);
      // Another prior report with the same number has nothing from it.
      const other = await prior(18);
      assert.equal(code(await call('cs', 'POST', `/post-dilapidation/originals/${other.id}/jobs`, { inspectorId: u.a.id, jobNo: `V${no(18)}` })), 'NUMBER_USED');
      const sent = await sendIt();
      assert.equal(sent.status, 201, JSON.stringify(sent.body));
      assert.deepEqual([(await prisma.jobNumberRequest.findUniqueOrThrow({ where: { id: third.id } })).inspectionId, (await list('cs')).filter((r) => r.status === 'approved').length], [sent.body.job.id, 0], 'used, and no longer in the list');
      assert.equal(code(await sendIt()), 'ALREADY_SENT');
      assert.equal(code(await ask('cs', { kind: 'post', reportId: report.id, jobNo: `V${no(18)}` })), 'ALREADY_SENT', 'nothing an approval could change');
      for (const r of await list('cs')) await call('cs', 'DELETE', `/job-numbers/requests/${r.id}`);
      assert.equal((await call('cs', 'DELETE', `/post-dilapidation/originals/${other.id}`)).status, 200);
    });

    await t.test('it is all in the audit log, and somebody with requests is switched off rather than deleted', async () => {
      await drainAudit();
      const trail = await prisma.auditEvent.findMany({ where: { actorId: { in: Object.values(u).map((x) => x.id) }, action: { startsWith: 'job_number.' } }, select: { action: true, actorId: true, jobNo: true, message: true, inspectionId: true }, orderBy: { occurredAt: 'asc' } });
      assert.deepEqual([...new Set(trail.map((e) => e.action))].sort(), ['job_number.approved', 'job_number.declined', 'job_number.requested', 'job_number.withdrawn']);
      const yes = trail.find((e) => e.action === 'job_number.approved' && e.jobNo === `VIC-${no(8)}`)!;
      assert.deepEqual([yes.actorId, yes.message, !!yes.inspectionId], [u.boss.id, `Using VIC-${no(8)} again was approved. ${tag} cs had asked for it`, true]);
      await make(20);
      const waits = await asks('cs2', { kind: 'new', job: job(20, { address: '20 Other St' }) });
      assert.equal(code(await call('admin', 'DELETE', `/admin/users/${u.cs2.id}`)), 'USER_HAS_RECORDS');
      await call('cs2', 'DELETE', `/job-numbers/requests/${waits.id}`);
    });
  } finally {
    server.close();
    await (await import('../../lib/queue')).stopQueue().catch(() => undefined);
    const people = Object.values(u).map((x) => x.id);
    await drainAudit();
    await prisma.jobNumberRequest.deleteMany({ where: { askedById: { in: people } } });
    await prisma.inspection.deleteMany({ where: { inspectorId: { in: people } } });
    await prisma.baselineReport.deleteMany({ where: { createdById: { in: people } } });
    await prisma.templateAcceptance.deleteMany({ where: { inspectorId: { in: people } } });
    await prisma.user.deleteMany({ where: { id: { in: people } } });
    await prisma.$disconnect();
  }
});
