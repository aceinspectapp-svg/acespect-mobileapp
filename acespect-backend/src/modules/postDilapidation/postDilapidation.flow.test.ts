/**
 * Preparing a post-dilapidation ("New inspection" on the admin's Inspections page), through the real app (routes, sign-in, roles, Prisma)
 * against a real local PostgreSQL database: the prior report is uploaded and broken into parts, checked, and sent to an inspector. Skipped
 * unless TEST_DATABASE_URL points at a scratch database that has had `prisma migrate deploy` run on it. Files are kept in the database (no
 * storage configured). It makes its own users and inspections and removes them, and its files, afterwards.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { sampleReport } from './testFixtures';

const url = process.env.TEST_DATABASE_URL;

test('an admin prepares a post-dilapidation from its prior report and sends it to an inspector; nobody else can', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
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

  const tag = `pd${Date.now()}`;
  const roles = { admin: 'ADMIN', rev: 'REVIEWER', rev2: 'REVIEWER', a: 'INSPECTOR', off: 'INSPECTOR' } as const;
  type Who = keyof typeof roles;
  const u = Object.fromEntries(await Promise.all(Object.entries(roles).map(async ([k, role]) => [k, await prisma.user.create({ data: { email: `${tag}-${k}@example.test`, name: `${tag} ${k}`, role, houspectAccess: true, passwordHash: 'x', isActive: k !== 'off' } })]))) as Record<Who, { id: string; name: string }>;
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
  const form = (file: Buffer | string | null, fields: Record<string, string> = {}, name = 'V240848 report.pdf', type = 'application/pdf') => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    if (file) f.append('file', new Blob([typeof file === 'string' ? file : new Uint8Array(file)], { type }), name);
    return f;
  };
  const O = '/post-dilapidation/originals';
  const pdf = await sampleReport();
  const reports: string[] = [];
  const inspections: string[] = [];
  /** The report once it has been read. */
  const read = async (id: string): Promise<Json> => {
    for (let i = 0; i < 80; i++) {
      const r = (await call('admin', 'GET', `${O}/${id}`)).body.original as Json;
      if (r.status !== 'processing') return r;
      await new Promise((r2) => setTimeout(r2, 250));
    }
    throw new Error('the report was never read');
  };
  const line = async (id: string): Promise<Json | undefined> => ((await call('admin', 'GET', '/post-dilapidation/preparing')).body.preparing as Json[]).find((p) => p.id === id);
  const listed = async (who: Who, id: string): Promise<Json | undefined> => ((await call(who, 'GET', '/web/inspections?view=summary&limit=1000')).body.inspections as Json[]).find((i) => i.id === id);

  try {
    // ── "Yes: upload the prior report" ──
    const up = await call('admin', 'POST', O, form(pdf, { jobNo: ` ${tag}-1 `, propertyType: 'Commercial Properties' }));
    assert.equal(up.status, 202);
    const id = up.body.original.id as string;
    reports.push(id);
    assert.deepEqual([up.body.original.status, up.body.original.jobNo, up.body.original.propertyType], ['processing', `${tag}-1`, 'Commercial Properties']);
    const first = await read(id);
    assert.deepEqual([first.status, first.originalJobNo, first.client, first.address, first.jobNo], ['draft', 'V240848', 'Fulton Hogan', '243 Albert Road, Warragul Vic. 3820', `${tag}-1`]);
    assert.ok(first.sections.length >= 4 && first.photoCount > 0, 'broken into its sections, with its photos');
    const waiting = await line(id);
    assert.deepEqual([waiting?.jobNo, waiting?.status, waiting?.originalJobNo, waiting?.jobCount], [`${tag}-1`, 'draft', 'V240848', 0]);
    assert.equal('sections' in waiting!, false, 'a line of a list does not carry the report');

    // ── admins only: every way of adding or preparing one ──
    const zero = '00000000-0000-4000-8000-000000000000';
    const routes: [string, string, unknown?][] = [
      ['GET', '/post-dilapidation/preparing'], ['GET', O], ['GET', `${O}/${id}`], ['PATCH', `${O}/${id}`, { client: 'X' }], ['DELETE', `${O}/${id}`],
      ['POST', O, form(pdf, { jobNo: 'X' })], ['POST', `${O}/${id}/file`, form(pdf)], ['POST', `${O}/from-inspection`, { inspectionId: zero }], ['POST', `${O}/from-report`, { reportId: id }],
      ['POST', `${O}/${id}/jobs`, { inspectorId: u.a.id, jobNo: 'X' }], ['POST', `/review/inspections/${zero}/create-post-dilapidation`, { inspectorId: u.a.id }],
    ];
    for (const who of ['rev', 'a'] as const) for (const [method, path, body] of routes) assert.equal((await call(who, method, path, body)).status, 403, `${who} ${method} ${path}`);
    assert.deepEqual([(await line(id))?.status, (await line(id))?.client], ['draft', 'Fulton Hogan'], 'and nothing changed');

    // ── not a PDF, and a PDF that cannot be read ──
    assert.equal((await call('admin', 'POST', O, form(null, { jobNo: 'X' }))).status, 400);
    assert.equal((await call('admin', 'POST', O, form('hello', {}, 'notes.txt', 'text/plain'))).status, 400);
    assert.equal((await call('admin', 'POST', O, form('not really', {}, 'a.pdf'))).status, 400);
    const bad = (await call('admin', 'POST', O, form('%PDF-1.7 but nothing else in it', { jobNo: `${tag}-2`, propertyType: 'Residential House' }, 'broken.pdf'))).body.original as Json;
    reports.push(bad.id);
    const failed = await read(bad.id);
    assert.equal(failed.status, 'failed');
    assert.match(failed.message, /could not be read/i);
    assert.deepEqual([(await line(bad.id))?.status, (await line(bad.id))?.jobNo], ['failed', `${tag}-2`]);
    assert.equal((await call('admin', 'PATCH', `${O}/${bad.id}`, { checked: true })).status, 400, 'a file that was not read cannot be checked');
    // "Choose another file": the same new inspection, read again.
    assert.equal((await call('admin', 'POST', `${O}/${bad.id}/file`, form('nope', {}, 'b.pdf'))).status, 400);
    assert.equal((await read(bad.id)).status, 'failed', 'a refused file changes nothing');
    const again = await call('admin', 'POST', `${O}/${bad.id}/file`, form(pdf, {}, 'right one.pdf'));
    assert.deepEqual([again.status, again.body.original.status, again.body.original.message], [202, 'processing', null]);
    assert.equal(code(await call('admin', 'POST', `${O}/${bad.id}/file`, form(pdf))), 'STILL_READING');
    const fixed = await read(bad.id);
    assert.deepEqual([fixed.status, fixed.jobNo, fixed.propertyType, fixed.originalJobNo, fixed.pdfName], ['draft', `${tag}-2`, 'Residential House', 'V240848', 'right one.pdf']);

    // ── checked, then sent ──
    const send = (jobNo: string, inspectorId = u.a.id, more: Json = {}) => call('admin', 'POST', `${O}/${id}/jobs`, { inspectorId, jobNo, ...more });
    assert.equal((await send(`${tag}-1`)).status, 400, 'not before it was checked');
    const sections = structuredClone(first.sections) as Json[];
    sections[0]!.title = 'Driveway, corrected';
    const checked = await call('admin', 'PATCH', `${O}/${id}`, { sections, checked: true });
    assert.deepEqual([checked.status, checked.body.original.status, checked.body.original.sections[0].title], [200, 'checked', 'Driveway, corrected']);
    assert.equal((await line(id))?.status, 'checked', 'still to be sent');
    assert.equal((await send(`${tag}-1`, u.rev.id)).status, 400, 'a reviewer is not an inspector');
    assert.equal((await send(`${tag}-1`, u.off.id)).status, 400, 'nor one whose account is off');
    // Pressed twice at the same moment: one job.
    const both = await Promise.all([send(`${tag}-1`), send(`${tag}-1`)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    assert.equal(code(both.find((r) => r.status === 409)!), 'ALREADY_SENT');
    assert.match(both.find((r) => r.status === 409)!.body.error.message, new RegExp(`${tag}-1 was already sent to ${tag} a`));
    const job = await prisma.inspection.findFirstOrThrow({ where: { baselineReportId: id } });
    inspections.push(job.id);
    assert.deepEqual([job.inspectionType, job.propertyType, job.jobNo, job.client, job.address, job.status, job.inspectorId], ['Dilapidation', 'Commercial Properties', `${tag}-1`, 'Fulton Hogan', '243 Albert Road, Warragul Vic. 3820', 'DRAFT', u.a.id]);
    assert.equal(await line(id), undefined, 'no longer to prepare');
    assert.equal(code(await call('admin', 'POST', `${O}/${id}/file`, form(pdf))), 'ALREADY_SENT');
    assert.equal((await call('admin', 'DELETE', `${O}/${id}`)).status, 400);

    // The inspector has it under Assigned Jobs, with the prior report as it was checked.
    const assigned = ((await call('a', 'GET', '/inspections/assigned')).body.jobs as Json[]).find((j) => j.id === job.id);
    assert.deepEqual([assigned?.jobNo, assigned?.baselineReport?.originalJobNo], [`${tag}-1`, 'V240848']);
    assert.equal((await call('a', 'GET', `/inspections/${job.id}/baseline-report`)).body.original.sections[0].title, 'Driveway, corrected');

    // ── in the lists it is a Dilapidation that says what it is compared with ──
    const prior = { id, jobNo: 'V240848', dateText: first.originalDateText };
    const row = await listed('admin', job.id);
    assert.deepEqual([row?.type, row?.status, row?.priorReport], ['Dilapidation', 'draft', prior]);
    assert.equal(await listed('rev', job.id), undefined, 'a reviewer sees it once it is sent for review');
    await prisma.inspection.update({ where: { id: job.id }, data: { status: 'SUBMITTED', submittedAt: new Date(), reviewerId: u.rev.id } });
    assert.deepEqual((await listed('rev', job.id))?.priorReport, prior);
    const others = await listed('rev2', job.id);
    assert.deepEqual([others?.restricted, others?.priorReport], [true, { id: null, jobNo: null, dateText: null }], 'held by another reviewer: only that it is one');
    const full = (await call('rev', 'GET', `/web/inspections/${job.id}`)).body.inspection as Json;
    assert.deepEqual(full.priorReport, prior);
    const original = (await call('rev', 'GET', `/web/inspections/${job.id}/original-report`)).body.original as Json;
    assert.match(original.pdfUrl, /^\/api\/v1\/media\/[0-9a-f-]+\?/, 'its reviewer can open the prior report itself');
    const plain = await prisma.inspection.create({ data: { inspectorId: u.a.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `${tag}-plain`, status: 'DRAFT' } });
    inspections.push(plain.id);
    assert.equal((await listed('admin', plain.id))?.priorReport, null);

    // ── "It was done in this app, or uploaded before" ──
    const fromApp = await call('admin', 'POST', `${O}/from-inspection`, { inspectionId: job.id, jobNo: `${tag}-3`, propertyType: 'Commercial Properties' });
    assert.equal(fromApp.status, 201);
    reports.push(fromApp.body.original.id);
    assert.deepEqual([fromApp.body.original.status, fromApp.body.original.source, fromApp.body.original.jobNo, fromApp.body.original.originalJobNo], ['draft', 'app', `${tag}-3`, `${tag}-1`]);
    assert.equal((await call('admin', 'POST', `${O}/from-inspection`, { inspectionId: plain.id, jobNo: 'X' })).status, 400, 'only one that was submitted');
    const copy = await call('admin', 'POST', `${O}/from-report`, { reportId: id, jobNo: `${tag}-4`, propertyType: 'Apartment' });
    assert.equal(copy.status, 201);
    reports.push(copy.body.original.id);
    const used = await read(copy.body.original.id);
    assert.deepEqual([used.status, used.jobNo, used.propertyType, used.originalJobNo, used.sections[0].title, used.jobCount], ['draft', `${tag}-4`, 'Apartment', 'V240848', 'Driveway, corrected', 0], 'with the corrections already made');
    assert.deepEqual([(await read(id)).status, (await read(id)).jobCount], ['checked', 1], 'the first one is as it was');
    // Sent under another number than planned: the number it was sent with is kept.
    await call('admin', 'PATCH', `${O}/${used.id}`, { checked: true });
    const other = await call('admin', 'POST', `${O}/${used.id}/jobs`, { inspectorId: u.a.id, jobNo: `${tag}-4b` });
    assert.equal(other.status, 201);
    inspections.push(other.body.job.id);
    assert.deepEqual([(await read(used.id)).jobNo, (await prisma.inspection.findUniqueOrThrow({ where: { id: other.body.job.id } })).propertyType], [`${tag}-4b`, 'Apartment']);

    // ── given up ──
    assert.equal((await call('admin', 'DELETE', `${O}/${bad.id}`)).status, 200);
    assert.equal(await line(bad.id), undefined);
    await drainAudit();
    const trail = (await prisma.auditEvent.findMany({ where: { actorId: u.admin.id, action: { startsWith: 'post_dilapidation.' } }, select: { action: true, message: true } }));
    for (const action of ['original_uploaded', 'original_replaced', 'original_checked', 'job_created', 'original_from_inspection', 'original_reused', 'original_deleted']) assert.ok(trail.some((e) => e.action === `post_dilapidation.${action}`), action);
    assert.ok(trail.some((e) => e.message === `Prior report uploaded for post-dilapidation for ${tag}-1: V240848 report.pdf`), JSON.stringify(trail.map((e) => e.message)));
  } finally {
    server.close();
    await drainAudit();
    const rows = await prisma.baselineReport.findMany({ where: { id: { in: reports } }, select: { pdfUrl: true, sections: true } });
    const media = [...new Set(JSON.stringify(rows).match(/\/api\/v1\/media\/([0-9a-f-]{36})/g)?.map((m) => m.split('/').pop()!) ?? [])];
    await prisma.inspection.deleteMany({ where: { OR: [{ id: { in: inspections } }, { baselineReportId: { in: reports } }] } });
    await prisma.baselineReport.deleteMany({ where: { id: { in: reports } } });
    await prisma.photo.deleteMany({ where: { id: { in: media } } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(u).map((x) => x.id) } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
