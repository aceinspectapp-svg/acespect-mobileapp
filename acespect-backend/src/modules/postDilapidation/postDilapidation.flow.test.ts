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
import sharp from 'sharp';
import { sampleReport, testReport } from './testFixtures';

const url = process.env.TEST_DATABASE_URL;

test('the office prepares a post-dilapidation from its prior report and sends it to an inspector; nobody else can', { skip: url ? false : 'set TEST_DATABASE_URL to run' }, async () => {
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
  const { signMediaLinks } = await import('../../lib/mediaLinks');

  const tag = `pd${Date.now()}`;
  const roles = { admin: 'ADMIN', cs: 'CLIENT_SERVICES', rev: 'REVIEWER', rev2: 'REVIEWER', a: 'INSPECTOR', off: 'INSPECTOR' } as const;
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
  const form = (file: Buffer | string | null, fields: Record<string, string> = {}, name = 'V250001 report.pdf', type = 'application/pdf') => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.append(k, v);
    if (file) f.append('file', new Blob([typeof file === 'string' ? file : new Uint8Array(file)], { type }), name);
    return f;
  };
  const O = '/post-dilapidation/originals';
  const pdf = await sampleReport();
  const picture = await sharp({ create: { width: 320, height: 200, channels: 3, background: 'green' } }).png().toBuffer();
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
    assert.deepEqual([first.status, first.originalJobNo, first.client, first.address, first.jobNo], ['draft', 'V250001', 'Example Builders', '12 Sample Street, Testville Vic. 3000', `${tag}-1`]);
    assert.ok(first.sections.length >= 4 && first.photoCount > 0, 'broken into its sections, with its photos');
    const waiting = await line(id);
    assert.deepEqual([waiting?.jobNo, waiting?.status, waiting?.originalJobNo, waiting?.jobCount], [`${tag}-1`, 'draft', 'V250001', 0]);
    assert.equal('sections' in waiting!, false, 'a line of a list does not carry the report');

    // ── the office only: every way of adding or preparing one ──
    const zero = '00000000-0000-4000-8000-000000000000';
    const routes: [string, string, unknown?][] = [
      ['GET', '/post-dilapidation/preparing'], ['GET', O], ['GET', `${O}/${id}`], ['PATCH', `${O}/${id}`, { client: 'X' }], ['DELETE', `${O}/${id}`],
      ['POST', O, form(pdf, { jobNo: 'X' })], ['POST', `${O}/${id}/file`, form(pdf)], ['POST', `${O}/from-inspection`, { inspectionId: zero }], ['POST', `${O}/from-report`, { reportId: id }], ['POST', `${O}/${id}/site-picture`, form(picture, {}, 'site.png', 'image/png')],
      ['POST', `${O}/${id}/jobs`, { inspectorId: u.a.id, jobNo: 'X' }], ['POST', `/review/inspections/${zero}/create-post-dilapidation`, { inspectorId: u.a.id }],
    ];
    for (const who of ['rev', 'a'] as const) for (const [method, path, body] of routes) assert.equal((await call(who, method, path, body)).status, 403, `${who} ${method} ${path}`);
    assert.deepEqual([(await line(id))?.status, (await line(id))?.client], ['draft', 'Example Builders'], 'and nothing changed');
    // Client Services does all of it, like an admin, except sending a submitted inspection on from the review page.
    for (const [method, path] of routes) {
      const r = await (method === 'GET' ? call('cs', method, path) : call('cs', method, path.replace(id, zero), {}));
      assert.equal(r.status === 403, path.startsWith('/review/'), `${method} ${path}: ${r.status}`);
    }
    const theirs = (await call('cs', 'POST', O, form(pdf, { jobNo: `${tag}-cs`, propertyType: 'Residential House' }))).body.original as Json;
    reports.push(theirs.id);
    await read(theirs.id);
    assert.equal((await call('cs', 'PATCH', `${O}/${theirs.id}`, { checked: true })).body.original.status, 'checked');
    const byThem = await call('cs', 'POST', `${O}/${theirs.id}/jobs`, { inspectorId: u.a.id, jobNo: `${tag}-cs` });
    assert.equal(byThem.status, 201);
    inspections.push(byThem.body.job.id);
    assert.equal((await call('cs', 'PATCH', `/post-dilapidation/jobs/${byThem.body.job.id}`, { propertyType: 'Apartment' })).status, 200);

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
    // "Choose another file": the same new inspection, read again. What was added for the job is not about the file.
    const extras = { clientConcerns: 'The cracks next to the front door.', scopeChanges: 'The rear fence was added to the scope.' };
    assert.deepEqual((await call('admin', 'PATCH', `${O}/${bad.id}`, { meta: { extras } })).body.original.meta, { extras });
    assert.equal((await call('admin', 'POST', `${O}/${bad.id}/file`, form('nope', {}, 'b.pdf'))).status, 400);
    assert.equal((await read(bad.id)).status, 'failed', 'a refused file changes nothing');
    const again = await call('admin', 'POST', `${O}/${bad.id}/file`, form(pdf, {}, 'right one.pdf'));
    assert.deepEqual([again.status, again.body.original.status, again.body.original.message], [202, 'processing', null]);
    assert.equal(code(await call('admin', 'POST', `${O}/${bad.id}/file`, form(pdf))), 'STILL_READING');
    const own = await testReport(({ page, body }) => { page(); body('Dilapidation Report'); }, { Title: 'ACE SPECT \u2014 Review Portal' });
    const made = (await call('admin', 'POST', O, form(own, { jobNo: `${tag}-own` }, 'Report.pdf'))).body.original as Json;
    reports.push(made.id);
    const refused = await read(made.id);
    assert.equal(refused.status, 'failed');
    assert.match(refused.message, /^This PDF is a report that was made in this app/, 'said plainly, not as a fault of the file');
    const fixed = await read(bad.id);
    assert.deepEqual([fixed.status, fixed.jobNo, fixed.propertyType, fixed.originalJobNo, fixed.pdfName], ['draft', `${tag}-2`, 'Residential House', 'V250001', 'right one.pdf']);
    assert.deepEqual([fixed.meta.extras, fixed.meta.scope], [extras, first.meta.scope]);

    // Nothing was found in a file: once it is public assets, choosing it again reads it in another way.
    const letter = await testReport(({ page, body }) => { page(); body('A letter to the council.'); });
    const none = (await call('admin', 'POST', O, form(letter, { jobNo: `${tag}-none`, propertyType: 'Apartment' }, 'letter.pdf'))).body.original as Json;
    reports.push(none.id);
    assert.match((await read(none.id)).message, /^No sections were found in this PDF\. It may be a scan/);
    assert.match((await call('admin', 'PATCH', `${O}/${none.id}`, { propertyType: 'Commercial Properties' })).body.original.message, /It may be a scan/);
    assert.match((await call('admin', 'PATCH', `${O}/${none.id}`, { propertyType: 'Public Assets', sections: [] })).body.original.message, /Choose the file again: it is then read as a report of public assets\.$/);

    // ── the wrong property type was chosen: changed on the page that checks the report ──
    const keys = (r: Json) => (r.sections as Json[]).map((s) => s.app?.key as string | undefined);
    const house = ['driveway', 'elevations', 'internal_areas'];
    assert.ok(house.every((k) => keys(first).includes(k)), `matched to the app's sections for a building: ${keys(first)}`);
    const street = (await call('admin', 'PATCH', `${O}/${id}`, { propertyType: 'Public Assets' })).body.original as Json;
    assert.deepEqual([street.propertyType, street.jobNo, keys(street).filter(Boolean)], ['Public Assets', `${tag}-1`, []], 'no section of a house is offered as one of a street');
    assert.equal((await line(id))?.propertyType, 'Public Assets');
    assert.equal((await call('admin', 'PATCH', `${O}/${id}`, { propertyType: 'Castle' })).status, 400);
    assert.equal((await call('admin', 'PATCH', `${O}/${id}`, { jobNo: ' ' })).status, 400);
    const renamed = (await call('admin', 'PATCH', `${O}/${id}`, { jobNo: ` ${tag}-1x `, client: 'Example Builders' })).body.original as Json;
    assert.deepEqual([renamed.jobNo, renamed.propertyType], [`${tag}-1x`, 'Public Assets']);
    // What is changed on the page at the same time is kept.
    const own1 = structuredClone(first.sections) as Json[];
    own1[0]!.title = 'Driveway to the rear';
    const back = (await call('admin', 'PATCH', `${O}/${id}`, { sections: own1, jobNo: `${tag}-1`, propertyType: 'Commercial Properties' })).body.original as Json;
    assert.deepEqual([back.propertyType, back.jobNo, back.sections[0].title, keys(back)], ['Commercial Properties', `${tag}-1`, 'Driveway to the rear', keys(first)], 'matched again');
    assert.equal(back.originalPropertyType, null, 'a PDF does not say of which type it is');

    // ── checked, then sent ──
    const send = (jobNo: string, inspectorId = u.a.id, more: Json = {}) => call('admin', 'POST', `${O}/${id}/jobs`, { inspectorId, jobNo, ...more });
    assert.equal((await send(`${tag}-1`)).status, 400, 'not before it was checked');
    const sections = structuredClone(first.sections) as Json[];
    sections[0]!.title = 'Driveway, corrected';
    sections[0]!.obscuredBy = 'parked cars'; // a field of its own on reports read before: the words are in the paragraph
    const checked = await call('admin', 'PATCH', `${O}/${id}`, { sections, checked: true });
    assert.deepEqual([checked.status, checked.body.original.status, checked.body.original.sections[0].title], [200, 'checked', 'Driveway, corrected']);
    assert.equal('obscuredBy' in checked.body.original.sections[0], false);
    const pages = (r: Json) => (r.sections as Json[]).map((s) => (s.paragraphs as Json[]).map((p) => p.page as number));
    assert.ok(pages(first).flat().every((n) => n > 0));
    assert.deepEqual(pages(checked.body.original), pages(first), 'where each stands in the PDF is kept, for comparing the two');
    // The picture of the site (Public Assets): stored at once, part of the report once the page is saved with it.
    assert.equal((await call('admin', 'POST', `${O}/${id}/site-picture`, form(null, { x: '1' }))).status, 400);
    assert.deepEqual([(await call('admin', 'POST', `${O}/${id}/site-picture`, form('no picture', {}, 'a.jpg', 'image/jpeg')))].map((r) => [r.status, code(r)]), [[422, 'PHOTO_UNREADABLE']]);
    assert.equal((await call('admin', 'POST', `${O}/${zero}/site-picture`, form(picture, {}, 'site.png', 'image/png'))).status, 404);
    const site = await call('admin', 'POST', `${O}/${id}/site-picture`, form(picture, {}, 'site.png', 'image/png'));
    assert.equal(site.status, 201);
    assert.match(site.body.picture.url, /^\/api\/v1\/media\/[0-9a-f-]{36}\?e=/, 'with a link the page can show');
    assert.equal((await fetch(new URL(site.body.picture.url, base))).status, 200);
    const withSite = await call('admin', 'PATCH', `${O}/${id}`, { meta: { ...checked.body.original.meta, siteImages: [site.body.picture] } });
    assert.deepEqual([withSite.status, withSite.body.original.meta.siteImages.length], [200, 1]);
    const kept = (await prisma.baselineReport.findUniqueOrThrow({ where: { id } })).meta as Json;
    assert.deepEqual([kept.siteImages[0].url, kept.scope], [`/api/v1/media/${site.body.picture.id}`, first.meta.scope], 'kept without the signature of the link, beside the rest');
    assert.equal((await line(id))?.status, 'checked', 'still to be sent');
    // ── what the office adds for this job: further concerns of the client, changes to the scope ──
    const meta = withSite.body.original.meta as Json;
    const saveMeta = async (m: Json) => (await call('admin', 'PATCH', `${O}/${id}`, { meta: m })).body.original.meta as Json;
    const added = { clientConcerns: 'Doors that stick.\nWater under the sink.', scopeChanges: 'The garage is added to the scope.' };
    const before = await saveMeta({ ...meta, extras: { clientConcerns: ` ${added.clientConcerns}\n`, scopeChanges: added.scopeChanges } });
    assert.deepEqual([before.extras, before.jobExtras], [added, undefined]);
    assert.deepEqual((await saveMeta(meta)).extras, added, 'a page that does not know the boxes does not empty them');
    assert.deepEqual((await saveMeta({ ...meta, extras: { clientConcerns: ' ', scopeChanges: '' } })).extras, undefined, 'emptied by the office');
    await saveMeta({ ...meta, extras: added });
    assert.equal((await send(`${tag}-1`, u.rev.id)).status, 400, 'a reviewer is not an inspector');
    assert.equal((await send(`${tag}-1`, u.off.id)).status, 400, 'nor one whose account is off');
    // Pressed twice at the same moment: one job.
    const both = await Promise.all([send(`${tag}-1`), send(`${tag}-1`)]);
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 409]);
    assert.equal(code(both.find((r) => r.status === 409)!), 'ALREADY_SENT');
    assert.match(both.find((r) => r.status === 409)!.body.error.message, new RegExp(`${tag}-1 was already sent to ${tag} a`));
    const job = await prisma.inspection.findFirstOrThrow({ where: { baselineReportId: id } });
    inspections.push(job.id);
    assert.equal(code(await call('admin', 'PATCH', `${O}/${id}`, { propertyType: 'Apartment' })), 'ALREADY_SENT', 'the page that checks the report was open until now');
    assert.equal((await call('admin', 'PATCH', `${O}/${id}`, { jobNo: `${tag}-1`, propertyType: 'Commercial Properties', owner: 'The owner' })).status, 200, 'the same ones change nothing');
    assert.deepEqual([job.inspectionType, job.propertyType, job.jobNo, job.client, job.address, job.status, job.inspectorId], ['Dilapidation', 'Commercial Properties', `${tag}-1`, 'Example Builders', '12 Sample Street, Testville Vic. 3000', 'DRAFT', u.a.id]);
    assert.equal(await line(id), undefined, 'no longer to prepare');
    assert.equal(code(await call('admin', 'POST', `${O}/${id}/file`, form(pdf))), 'ALREADY_SENT');
    assert.equal((await call('admin', 'DELETE', `${O}/${id}`)).status, 400);

    // The inspector has it under Assigned Jobs, with the prior report as it was checked.
    const assigned = ((await call('a', 'GET', '/inspections/assigned')).body.jobs as Json[]).find((j) => j.id === job.id);
    assert.deepEqual([assigned?.jobNo, assigned?.baselineReport?.originalJobNo], [`${tag}-1`, 'V250001']);
    const onPhone = async (jobId: string) => (await call('a', 'GET', `/inspections/${jobId}/baseline-report`)).body.original as Json;
    assert.equal((await onPhone(job.id)).sections[0].title, 'Driveway, corrected');
    // With what was added for it; the prior report's page then has it with the job.
    assert.deepEqual([(await onPhone(job.id)).meta.extras, (await onPhone(job.id)).meta.jobExtras, (await onPhone(job.id)).meta.scope], [added, undefined, first.meta.scope]);
    assert.deepEqual([(await read(id)).meta.extras, (await read(id)).meta.jobExtras], [undefined, { [job.id]: added }]);
    const late = await saveMeta(before);
    assert.deepEqual([late.extras, late.jobExtras], [undefined, { [job.id]: added }], 'saved by a page that was opened before it was sent');
    // ── it was sent with the wrong type: changed until the inspector has started it ──
    const J = `/post-dilapidation/jobs/${job.id}`;
    for (const who of ['rev', 'a'] as const) assert.equal((await call(who, 'PATCH', J, { propertyType: 'Apartment' })).status, 403);
    assert.equal((await call('admin', 'PATCH', J, { propertyType: 'Castle' })).status, 400);
    assert.equal((await call('admin', 'PATCH', `/post-dilapidation/jobs/${zero}`, { propertyType: 'Apartment' })).status, 404);
    const typeOf = async () => [(await prisma.inspection.findUniqueOrThrow({ where: { id: job.id } })).propertyType, (await read(id)).propertyType];
    assert.deepEqual((await read(id)).jobs.map((j: Json) => [j.jobNo, j.propertyType, j.started]), [[`${tag}-1`, 'Commercial Properties', false]]);
    assert.equal((await call('admin', 'PATCH', J, { propertyType: 'Apartment' })).status, 200);
    assert.deepEqual(await typeOf(), ['Apartment', 'Apartment']);
    assert.equal((await onPhone(job.id)).jobPropertyType, 'Apartment', 'a phone that has the job already is told with the prior report');
    assert.equal(((await call('a', 'GET', '/inspections/assigned')).body.jobs as Json[]).find((j) => j.id === job.id)?.propertyType, 'Apartment');
    // The phone sends the type it was opened with, with every save: the office's stays.
    const saved = await call('a', 'PUT', `/inspections/${job.id}/sync`, { inspectionType: 'Dilapidation', propertyType: 'Commercial Properties', jobNo: `${tag}-1`, section: { key: 'pd_description', name: 'Description and Overview', status: 'partial', answers: {} } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(await typeOf(), ['Apartment', 'Apartment']);
    assert.equal(code(await call('admin', 'PATCH', J, { propertyType: 'Commercial Properties' })), 'OPENED', 'started: no longer');
    assert.deepEqual((await read(id)).jobs.map((j: Json) => j.started), [true]);
    await prisma.section.deleteMany({ where: { inspectionId: job.id } });
    await prisma.inspection.update({ where: { id: job.id }, data: { propertyType: 'Commercial Properties' } });

    // Another job compared with the same report has its own, or none.
    const others2: string[] = [];
    for (const [jobNo, more] of [[`${tag}-5`, { extras: { clientConcerns: '', scopeChanges: 'Only the front.' } }], [`${tag}-6`, { extras: { clientConcerns: '', scopeChanges: '' } }], [`${tag}-7`, {}]] as const) {
      const r = await send(jobNo, u.a.id, more);
      assert.equal(r.status, 201);
      others2.push(r.body.job.id);
      inspections.push(r.body.job.id);
    }
    assert.deepEqual(await Promise.all([job.id, ...others2].map(async (j) => (await onPhone(j)).meta.extras)), [added, { scopeChanges: 'Only the front.' }, undefined, undefined]);
    // Changed by the office afterwards: that job has the change, the others stay as they were.
    const changed = await saveMeta({ ...late, jobExtras: { [job.id]: { ...added, scopeChanges: 'The garage and the shed are added to the scope.' } } });
    assert.deepEqual(changed.jobExtras, { [job.id]: { ...added, scopeChanges: 'The garage and the shed are added to the scope.' }, [others2[0]!]: { scopeChanges: 'Only the front.' } });
    assert.equal((await onPhone(job.id)).meta.extras.scopeChanges, 'The garage and the shed are added to the scope.');
    assert.deepEqual((await saveMeta({ ...changed, jobExtras: { [others2[0]!]: {} } })).jobExtras, { [job.id]: changed.jobExtras[job.id] });

    // ── in the lists it is a Dilapidation that says what it is compared with ──
    const prior = { id, jobNo: 'V250001', dateText: first.originalDateText };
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
    assert.deepEqual([original.meta.extras.clientConcerns, 'jobExtras' in original.meta], [added.clientConcerns, false], 'and sees what was added for this job');
    const plain = await prisma.inspection.create({ data: { inspectorId: u.a.id, inspectionType: 'Dilapidation', propertyType: 'Residential House', jobNo: `${tag}-plain`, status: 'DRAFT' } });
    inspections.push(plain.id);
    assert.equal((await listed('admin', plain.id))?.priorReport, null);

    // ── "It was done in this app, or uploaded before" ──
    // The website sends what the inspection's report prints: only its report page knows the sentences and their headings.
    const link = `/api/v1/media/${site.body.picture.id}`;
    const part = (text: string, kind: string, photos: string[] = []): Json => ({ id: crypto.randomUUID(), text, kind, photoRefs: [], photos: photos.map((u) => ({ id: u.split('/').pop()!, url: signMediaLinks(u), page: 0 })) });
    const area = (group: string, title: string, paragraphs: Json[]): Json => ({ id: crypto.randomUUID(), group, title, notInspected: false, photos: [], pages: [], paragraphs });
    const report = {
      originalJobNo: `${tag}-1`, originalDateText: 'Monday, 3 June 2024', originalInspector: 'As printed', client: 'Example Builders', address: '12 Sample Street', owner: null,
      meta: { reportDateText: '6 June 2024', scope: 'The project works are next door.\n\nThe scope for inspection is external.' },
      sections: [
        area('EXTERNAL', ' Fences ', [part('The front fence is in fair condition. Sections were obscured by vegetation. ', 'overview'), part('At the gate there is a crack.', 'item', [link])]),
        // Inside, under a heading of its own, with the floor below the area: as a Commercial report has it.
        { ...area('OFFICES AND STAFF FACILITIES', 'Study', [part('There was no access to the study due to a locked door.', 'overview')]), band: 'INTERNAL', level: 'Ground Floor', levelBelow: true },
      ],
    };
    const prepared = { inspectionId: job.id, jobNo: `${tag}-3`, propertyType: 'Commercial Properties' };
    const fromApp = await call('admin', 'POST', `${O}/from-inspection`, { ...prepared, report });
    assert.equal(fromApp.status, 201);
    reports.push(fromApp.body.original.id);
    assert.deepEqual([fromApp.body.original.status, fromApp.body.original.source, fromApp.body.original.jobNo, fromApp.body.original.originalJobNo], ['draft', 'app', `${tag}-3`, `${tag}-1`]);
    assert.equal((await read(fromApp.body.original.id)).originalPropertyType, 'Commercial Properties', 'the type the prior inspection itself was done as');
    const asSent = await prisma.baselineReport.findUniqueOrThrow({ where: { id: fromApp.body.original.id } });
    const parts = asSent.sections as Json[];
    assert.deepEqual(parts.map((s) => [s.title, s.paragraphs[0].text, s.notInspected, s.app]), [
      ['Fences', 'The front fence is in fair condition. Sections were obscured by vegetation.', false, { key: 'fences' }],
      ['Study', 'There was no access to the study due to a locked door.', true, { key: 'pool_spa' }],
    ]);
    assert.deepEqual([parts[1]!.band, parts[1]!.level, parts[1]!.levelBelow], ['INTERNAL', 'Ground Floor', true]);
    assert.deepEqual(parts.map((s) => s.paragraphs.map((p: Json) => p.kind)), [['overview', 'item'], ['not_inspected']], 'the parts keep their kinds; no access is no access');
    assert.deepEqual([parts[0]!.paragraphs[1].photos[0].url, asSent.photoCount], [link, 1], 'the photo itself, not a link that runs out');
    assert.deepEqual([asSent.originalInspector, asSent.originalDateText, (asSent.meta as Json).reportDateText], ['As printed', 'Monday, 3 June 2024', '6 June 2024']);
    // A page opened before the website sent the report: told to reload, never given the text with the app's own marks in it.
    const old = await call('admin', 'POST', `${O}/from-inspection`, prepared);
    assert.deepEqual([old.status, old.body.error.message], [400, 'This page is out of date. Reload it, then choose the inspection again.']);
    assert.equal((await call('admin', 'POST', `${O}/from-inspection`, { ...prepared, report: { sections: [area('EXTERNAL', 'Fences', [part('x', 'heading')])] } })).status, 400);
    assert.equal((await call('admin', 'POST', `${O}/from-inspection`, { inspectionId: plain.id, jobNo: 'X', report })).status, 400, 'only one that was submitted');
    assert.equal((await call('admin', 'POST', `${O}/from-inspection`, { inspectionId: zero, jobNo: 'X', report })).status, 404);
    const copy = await call('admin', 'POST', `${O}/from-report`, { reportId: id, jobNo: `${tag}-4`, propertyType: 'Apartment' });
    assert.equal(copy.status, 201);
    reports.push(copy.body.original.id);
    const used = await read(copy.body.original.id);
    assert.deepEqual([used.status, used.jobNo, used.propertyType, used.originalJobNo, used.sections[0].title, used.jobCount], ['draft', `${tag}-4`, 'Apartment', 'V250001', 'Driveway, corrected', 0], 'with the corrections already made');
    assert.deepEqual([used.meta.extras, used.meta.jobExtras, used.meta.scope], [undefined, undefined, first.meta.scope], 'but not what was added for its jobs');
    assert.deepEqual([(await read(id)).status, (await read(id)).jobCount], ['checked', 4], 'the first one is as it was');
    // The list says of each what the report itself is of, whatever type of property it was used for.
    const mistaken = await call('admin', 'POST', `${O}/from-report`, { reportId: id, jobNo: `${tag}-8`, propertyType: 'Public Assets' });
    const ofStreet = await prisma.baselineReport.create({ data: { source: 'pdf', status: 'draft', propertyType: 'Residential House', sections: [area('EXTERNAL', 'Party wall', []), area('Part A: Frontage to project site', 'Footpaths and Crossovers', [])] } });
    const ofBuilding = await prisma.baselineReport.create({ data: { source: 'pdf', status: 'draft', propertyType: 'Public Assets', sections: [area('PARTY WALLS', 'Party wall', []), area('PARTITION WALLS', 'PART A', [])] } });
    reports.push(mistaken.body.original.id, ofStreet.id, ofBuilding.id);
    const offered = (await call('admin', 'GET', O)).body.originals as Json[];
    assert.deepEqual([id, mistaken.body.original.id, ofStreet.id, ofBuilding.id].map((x) => offered.find((o) => o.id === x)).map((o) => [o?.propertyType, o?.street]), [
      ['Apartment', false], ['Public Assets', false], ['Residential House', true], ['Public Assets', false],
    ]);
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
    for (const action of ['property_type_changed', 'original_uploaded', 'original_replaced', 'original_checked', 'job_created', 'original_from_inspection', 'original_reused', 'original_deleted']) assert.ok(trail.some((e) => e.action === `post_dilapidation.${action}`), action);
    assert.ok(trail.some((e) => e.message === `Prior report uploaded for post-dilapidation for ${tag}-1: V250001 report.pdf`), JSON.stringify(trail.map((e) => e.message)));
  } finally {
    server.close();
    await drainAudit();
    const rows = await prisma.baselineReport.findMany({ where: { id: { in: reports } }, select: { pdfUrl: true, sections: true, meta: true } });
    const media = [...new Set(JSON.stringify(rows).match(/\/api\/v1\/media\/([0-9a-f-]{36})/g)?.map((m) => m.split('/').pop()!) ?? [])];
    await prisma.inspection.deleteMany({ where: { OR: [{ id: { in: inspections } }, { baselineReportId: { in: reports } }] } });
    await prisma.baselineReport.deleteMany({ where: { id: { in: reports } } });
    await prisma.photo.deleteMany({ where: { id: { in: media } } });
    await prisma.user.deleteMany({ where: { id: { in: Object.values(u).map((x) => x.id) } } }).catch(() => undefined);
    await prisma.$disconnect();
  }
});
