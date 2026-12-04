import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Readable } from 'node:stream';
import type { NextFunction, Request, Response } from 'express';
import JSZip from 'jszip';

process.env.DATABASE_URL ||= 'postgresql://x:x@localhost:5432/x';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

const INSPECTION = '11111111-2222-4333-8444-555555555555';
const USERS: Record<string, { id: string; name: string; email: string }> = {
  ADMIN: { id: 'aaaaaaaa-0000-4000-8000-000000000001', name: 'Ada Admin', email: 'ada@example.test' },
  REVIEWER: { id: 'aaaaaaaa-0000-4000-8000-000000000002', name: 'Rex Reviewer', email: 'rex@example.test' },
  INSPECTOR: { id: 'aaaaaaaa-0000-4000-8000-000000000003', name: 'Ian Inspector', email: 'ian@example.test' },
  CLIENT: { id: 'aaaaaaaa-0000-4000-8000-000000000004', name: 'Cleo Client', email: 'cleo@example.test' },
  FIELD_USER: { id: 'aaaaaaaa-0000-4000-8000-000000000005', name: 'Fay Field', email: 'fay@example.test' },
};

/** A minimal but real Word .docx package. */
async function docx(text: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

interface Row {
  id: string; inspectionId: string; versionNumber: number; blobPath: string; fileName: string; sizeBytes: number; contentType: string; note: string | null;
  uploadedById: string; uploadedAt: Date; replacedAt: Date | null; replacedById: string | null; replacedByUploadId: string | null;
  deletedAt?: Date | null; deletedById?: string | null; supersededAt?: Date | null; fileExpiredAt?: Date | null;
}

/** The real router and rules, with the database, storage, audit trail and sign-in replaced by in-memory fakes. */
async function start(inspection: { jobNo: string | null; inspectionType: string; hasBaseline: boolean } = { jobNo: 'VIC-260105', inspectionType: 'Dilapidation', hasBaseline: false }) {
  const express = (await import('express')).default;
  const { makeFinalReportsRouter } = await import('./finalReports.routes');
  const { planUpload, samePlan } = await import('./finalReports.rules');
  const { ApiError } = await import('../../utils/ApiError');
  const rows: Row[] = [];
  const blobs = new Map<string, Buffer>();
  const events: { action: string; inspectionId?: string | null; target?: { id?: string | null }; before?: unknown; after?: unknown; metadata?: unknown }[] = [];
  const view = (r: Row) => {
    const u = Object.values(USERS).find((x) => x.id === r.uploadedById)!;
    return { ...r, deletedAt: r.deletedAt ?? null, supersededAt: r.supersededAt ?? null, fileExpiredAt: r.fileExpiredAt ?? null, uploadedBy: { id: u.id, name: u.name, email: u.email } };
  };
  const listed = (inspectionId: string) => rows.filter((r) => r.inspectionId === inspectionId && !r.replacedAt && !r.deletedAt);
  const current = (inspectionId: string) => listed(inspectionId).filter((r) => !r.supersededAt && !r.fileExpiredAt);
  const highest = (inspectionId: string) => rows.filter((r) => r.inspectionId === inspectionId).reduce((n, r) => Math.max(n, r.versionNumber), 0);
  const uploadDir = mkdtempSync(join(tmpdir(), 'final-reports-test-'));
  // Stands in for the headless-Chrome render (lib/docxPdf.ts; its own test below): a PDF-looking answer naming the file and the footer.
  const renders: { docx: Buffer; footer: string | null }[] = [];
  const router = makeFinalReportsRouter({
    uploadDir,
    render: async (bytes, opts) => {
      renders.push({ docx: bytes, footer: opts.footer ?? null });
      return Buffer.from(`%PDF-1.7 fake of ${bytes.length} bytes; footer: ${opts.footer ?? 'none'}`);
    },
    requireAuth: (req, _res, next) => {
      const role = String(req.headers['x-test-role'] ?? '');
      if (!USERS[role]) return next(ApiError.unauthorized());
      req.user = { id: USERS[role].id, role };
      next();
    },
    audit: (async (e: (typeof events)[number]) => { events.push(e); return true; }) as never,
    store: {
      put: async (path, filePath) => { blobs.set(path, await readFile(filePath)); },
      putBytes: async (path, bytes) => { blobs.set(path, bytes); },
      get: async (path) => (blobs.has(path) ? { stream: Readable.from(blobs.get(path)!), length: blobs.get(path)!.length } : null),
      discard: async (path) => { blobs.delete(path); },
      remove: async (path) => { blobs.delete(path); },
    },
    repo: {
      assertCanView: async (id) => { if (id !== INSPECTION) throw ApiError.notFound('Inspection not found'); return inspection; },
      listListed: async (id) => listed(id).sort((a, b) => b.versionNumber - a.versionNumber).map(view),
      highestVersion: async (id) => highest(id),
      softDelete: async (id, vid, actorId) => {
        const r = listed(id).find((x) => x.id === vid);
        if (!r) throw ApiError.notFound('That version was not found');
        const wasCurrent = current(id).includes(r);
        Object.assign(r, { deletedAt: new Date(), deletedById: actorId });
        let restored: Row | null = null;
        if (wasCurrent) {
          restored = listed(id).filter((x) => !x.fileExpiredAt && x.versionNumber < r.versionNumber).sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? null;
          if (restored) restored.supersededAt = null;
        }
        return { deleted: view(r), wasCurrent, restored: restored ? view(restored) : null, locked: current(id).length > 0 };
      },
      findVersion: async (id, vid) => { const r = rows.find((x) => x.inspectionId === id && x.id === vid); return r ? view(r) : null; },
      commit: async ({ plan, mode, seenLatest, row }) => {
        const wasLocked = current(row.inspectionId).length > 0;
        if (!samePlan(plan, planUpload(current(row.inspectionId), mode, seenLatest, highest(row.inspectionId)))) throw new ApiError(409, 'changed', 'VERSIONS_CHANGED');
        let replaced: Row | null = null;
        let superseded: Row | null = null;
        if (plan.kind === 'replace') {
          replaced = rows.find((r) => r.id === plan.replaces.id)!;
          Object.assign(replaced, { replacedAt: new Date(), replacedById: row.uploadedById, replacedByUploadId: row.id });
        } else if (current(row.inspectionId)[0]) {
          superseded = current(row.inspectionId)[0]!;
          superseded.supersededAt = new Date();
        }
        const saved: Row = { ...row, versionNumber: plan.versionNumber, uploadedAt: new Date(), replacedAt: null, replacedById: null, replacedByUploadId: null };
        rows.push(saved);
        return { saved: view(saved), replaced: replaced ? view(replaced) : null, superseded: superseded ? view(superseded) : null, wasLocked };
      },
    },
  });
  const app = express();
  app.use('/api/v1/inspections/:id/final-versions', router);
  app.use((err: { statusCode?: number; code?: string; message: string }, _req: Request, res: Response, _next: NextFunction) => {
    res.status(err.statusCode ?? 500).json({ error: { message: err.message, code: err.code } });
  });
  const server: Server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/inspections/${INSPECTION}/final-versions`;

  const send = async (role: string, file: { bytes: Buffer; name: string } | null, fields: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    if (file) form.append('file', new Blob([new Uint8Array(file.bytes)]), file.name);
    return fetch(base, { method: 'POST', body: form, headers: { 'x-test-role': role } });
  };
  const list = async (role = 'ADMIN') => fetch(base, { headers: { 'x-test-role': role } });
  const remove = async (role: string, versionId: string) => fetch(`${base}/${versionId}`, { method: 'DELETE', headers: { 'x-test-role': role } });
  return { base, rows, blobs, events, renders, send, list, remove, uploadDir, close: () => { server.close(); rmSync(uploadDir, { recursive: true, force: true }); } };
}

type ListBody = { latestVersion: number; locked: boolean; unassigned: boolean; versions: { id: string; versionNumber: number; fileName: string; current: boolean; note: string | null; uploadedBy: { name: string; email: string } }[] };

test('ADMIN and REVIEWER may list, upload and download', async () => {
  const s = await start();
  try {
    for (const role of ['ADMIN', 'REVIEWER']) assert.equal((await s.list(role)).status, 200, `${role} list`);
    const up = await s.send('REVIEWER', { bytes: await docx('one'), name: 'Report.docx' });
    assert.equal(up.status, 201);
    const { version } = (await up.json()) as { version: { id: string } };
    for (const role of ['ADMIN', 'REVIEWER']) {
      const res = await fetch(`${s.base}/${version.id}/file`, { headers: { 'x-test-role': role } });
      assert.equal(res.status, 200, `${role} download`);
      assert.match(res.headers.get('content-type') ?? '', /wordprocessingml\.document/);
      assert.match(res.headers.get('content-disposition') ?? '', /attachment; filename="Report\.docx"/);
      assert.match(res.headers.get('cache-control') ?? '', /no-store/);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), await docx('one'));
    }
  } finally { s.close(); }
});

test('INSPECTOR, CLIENT and FIELD_USER get 403 on list, upload and download, and nothing is stored or audited for them', async () => {
  const s = await start();
  try {
    const up = await s.send('ADMIN', { bytes: await docx('one'), name: 'a.docx' });
    const { version } = (await up.json()) as { version: { id: string } };
    const before = { rows: s.rows.length, blobs: s.blobs.size, events: s.events.length };
    for (const role of ['INSPECTOR', 'CLIENT', 'FIELD_USER']) {
      assert.equal((await s.list(role)).status, 403, `${role} list`);
      assert.equal((await s.send(role, { bytes: await docx('x'), name: 'x.docx' }, { mode: 'new', basedOn: '1' })).status, 403, `${role} upload`);
      assert.equal((await fetch(`${s.base}/${version.id}/file`, { headers: { 'x-test-role': role } })).status, 403, `${role} download`);
    }
    assert.deepEqual({ rows: s.rows.length, blobs: s.blobs.size, events: s.events.length }, before);
    assert.equal((await fetch(s.base)).status, 401, 'not signed in');
  } finally { s.close(); }
});

test('first upload is v1 without asking; "Yes" makes v2; "No" replaces v2, keeps the old file marked replaced and audits it', async () => {
  const s = await start();
  try {
    // First upload: no question -- saved as Version 1 even when no choice is sent.
    const first = await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' }, { note: 'First edit' });
    assert.equal(first.status, 201);
    assert.equal(((await first.json()) as { version: { versionNumber: number } }).version.versionNumber, 1);

    // A later upload must say which: without a choice it is refused (the web app asks "Save as a new version?").
    const unanswered = await s.send('ADMIN', { bytes: await docx('v2'), name: 'v2.docx' }, { basedOn: '1' });
    assert.equal(unanswered.status, 409);
    assert.equal(((await unanswered.json()) as { error: { code: string } }).error.code, 'VERSION_CHOICE_REQUIRED');

    // Yes -> Version 2.
    const yes = await s.send('REVIEWER', { bytes: await docx('v2'), name: 'v2.docx' }, { mode: 'new', basedOn: '1', note: 'Second edit' });
    assert.equal(yes.status, 201);
    const v2 = ((await yes.json()) as { version: { id: string; versionNumber: number } }).version;
    assert.equal(v2.versionNumber, 2);
    const v1Row = { ...s.rows.find((r) => r.versionNumber === 1)! };

    // No -> replaces Version 2: same number, new uploader / date / file; the old row and file are kept, marked replaced.
    const no = await s.send('ADMIN', { bytes: await docx('v2b'), name: 'v2-fixed.docx' }, { mode: 'replace', basedOn: '2', note: 'Fixed typo' });
    assert.equal(no.status, 201);
    const body = (await no.json()) as { version: { id: string; versionNumber: number }; replacedId: string };
    assert.equal(body.version.versionNumber, 2);
    assert.equal(body.replacedId, v2.id);

    const old = s.rows.find((r) => r.id === v2.id)!;
    assert.ok(old.replacedAt, 'old v2 marked replaced');
    assert.equal(old.replacedById, USERS.ADMIN!.id);
    assert.equal(old.replacedByUploadId, body.version.id);
    assert.ok(s.blobs.has(old.blobPath), 'the replaced file is still in storage');
    assert.deepEqual(s.rows.find((r) => r.versionNumber === 1), v1Row, 'Version 1 untouched');
    assert.match(s.rows.find((r) => r.id === body.version.id)!.blobPath, new RegExp(`^final-reports/VIC-260105/Pre-Dilapidation-v2-${body.version.id}\\.docx$`));

    const listed = (await (await s.list()).json()) as ListBody;
    assert.equal(listed.latestVersion, 2);
    assert.deepEqual(listed.versions.map((v) => [v.versionNumber, v.fileName, v.current]), [[2, 'v2-fixed.docx', true], [1, 'v1.docx', false]], 'newest first, replaced row hidden');
    assert.equal(listed.versions[0]!.note, 'Fixed typo');
    assert.deepEqual(listed.versions[0]!.uploadedBy, { id: USERS.ADMIN!.id, name: 'Ada Admin', email: 'ada@example.test' });
    assert.equal((await fetch(`${s.base}/${v2.id}/file`, { headers: { 'x-test-role': 'ADMIN' } })).status, 410, 'a replaced version cannot be downloaded');

    const replace = s.events.find((e) => e.action === 'report.final_version.replace')!;
    assert.ok(replace, 'the replacement is audited');
    assert.equal(replace.inspectionId, INSPECTION);
    assert.equal((replace.before as { id: string }).id, v2.id);
    assert.equal((replace.after as { id: string }).id, body.version.id);
  } finally { s.close(); }
});

test('a replace or new version based on an out-of-date list is refused, and its file is not kept', async () => {
  const s = await start();
  try {
    await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' });
    await s.send('ADMIN', { bytes: await docx('v2'), name: 'v2.docx' }, { mode: 'new', basedOn: '1' });
    const blobs = s.blobs.size;
    const stale = await s.send('REVIEWER', { bytes: await docx('x'), name: 'x.docx' }, { mode: 'replace', basedOn: '1' });
    assert.equal(stale.status, 409);
    assert.equal(((await stale.json()) as { error: { code: string } }).error.code, 'VERSIONS_CHANGED');
    assert.equal(s.blobs.size, blobs);
    assert.equal(s.rows.filter((r) => r.replacedAt).length, 0, 'nothing was replaced');
  } finally { s.close(); }
});

test('a non-.docx file and a file over 50 MB are rejected with a clear message', async () => {
  const s = await start();
  try {
    const cases: [string, { bytes: Buffer; name: string }, number][] = [
      ['a PDF', { bytes: Buffer.from('%PDF-1.7 not a word file'), name: 'report.pdf' }, 415],
      ['a PDF renamed .docx', { bytes: Buffer.from('%PDF-1.7 not a word file'), name: 'report.docx' }, 415],
      ['a zip that is not a Word document', { bytes: await (() => { const z = new JSZip(); z.file('a.txt', 'hi'); return z.generateAsync({ type: 'nodebuffer' }); })(), name: 'report.docx' }, 415],
      ['a real .docx named .doc', { bytes: await docx('x'), name: 'report.doc' }, 415],
    ];
    for (const [name, file, status] of cases) {
      const res = await s.send('ADMIN', file);
      assert.equal(res.status, status, name);
      assert.match(((await res.json()) as { error: { message: string } }).error.message, /Only Word \(\.docx\) files/, name);
    }
    const big = await s.send('ADMIN', { bytes: Buffer.alloc(50 * 1024 * 1024 + 1), name: 'big.docx' });
    assert.equal(big.status, 413);
    assert.match(((await big.json()) as { error: { message: string } }).error.message, /larger than 50 MB/);
    assert.equal(s.rows.length, 0);
    assert.equal(s.blobs.size, 0);
    assert.equal(s.events.length, 0);
  } finally { s.close(); }
});

test('each upload, replace and download writes one audit event', async () => {
  const s = await start();
  try {
    await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' });
    await s.send('ADMIN', { bytes: await docx('v2'), name: 'v2.docx' }, { mode: 'new', basedOn: '1' });
    const a = (await (await s.send('REVIEWER', { bytes: await docx('v2b'), name: 'v2b.docx' }, { mode: 'replace', basedOn: '2' })).json()) as { version: { id: string } };
    await fetch(`${s.base}/${a.version.id}/file`, { headers: { 'x-test-role': 'REVIEWER' } }).then((r) => r.arrayBuffer());
    assert.deepEqual(s.events.map((e) => e.action), ['report.final_version.upload', 'report.locked', 'report.final_version.upload', 'report.final_version.replace', 'report.final_version.download']);
    assert.ok(s.events.every((e) => e.inspectionId === INSPECTION));
    assert.equal(s.events[4]!.target?.id, a.version.id);
  } finally { s.close(); }
});

test('the temporary upload files are removed after every request', async () => {
  const s = await start();
  try {
    await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' });
    await s.send('ADMIN', { bytes: Buffer.from('nope'), name: 'x.docx' });
    await s.send('ADMIN', { bytes: Buffer.alloc(50 * 1024 * 1024 + 1), name: 'big.docx' });
    assert.deepEqual(readdirSync(s.uploadDir), []);
  } finally { s.close(); }
});

test('only ADMIN can delete: REVIEWER, INSPECTOR, CLIENT and FIELD_USER get 403 and nothing changes', async () => {
  const s = await start();
  try {
    const v1 = ((await (await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' })).json()) as { version: { id: string } }).version;
    const events = s.events.length;
    for (const role of ['REVIEWER', 'INSPECTOR', 'CLIENT', 'FIELD_USER']) assert.equal((await s.remove(role, v1.id)).status, 403, role);
    assert.equal(s.rows[0]!.deletedAt ?? null, null);
    assert.equal(s.events.length, events);
    assert.equal((await s.remove('ADMIN', v1.id)).status, 200);
  } finally { s.close(); }
});

test('delete: hidden and marked deleted, the file stays, the next newest becomes Current final, numbers are never reused, audited', async () => {
  const s = await start();
  try {
    await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' });
    const v2 = ((await (await s.send('ADMIN', { bytes: await docx('v2'), name: 'v2.docx' }, { mode: 'new', basedOn: '1' })).json()) as { version: { id: string } }).version;
    const res = await s.remove('ADMIN', v2.id);
    assert.equal(res.status, 200);
    const v1Id = s.rows.find((r) => r.versionNumber === 1)!.id;
    assert.deepEqual(await res.json(), { deletedId: v2.id, restoredId: v1Id, locked: true }, 'v1 is the current final again');

    const row = s.rows.find((r) => r.id === v2.id)!;
    assert.ok(row.deletedAt, 'marked deleted');
    assert.equal(row.deletedById, USERS.ADMIN!.id);
    assert.ok(s.blobs.has(row.blobPath), 'the file is kept in storage');

    const listed = (await (await s.list()).json()) as ListBody;
    assert.deepEqual(listed.versions.map((v) => [v.versionNumber, v.current]), [[1, true]], 'v2 hidden; v1 is now Current final');
    assert.equal(listed.latestVersion, 1);
    assert.equal((await fetch(`${s.base}/${v2.id}/file`, { headers: { 'x-test-role': 'ADMIN' } })).status, 410, 'a deleted version cannot be downloaded');
    assert.equal((await s.remove('ADMIN', v2.id)).status, 404, 'cannot be deleted twice');

    // A new version after the delete is Version 3, never Version 2 again.
    const next = await s.send('ADMIN', { bytes: await docx('v3'), name: 'v3.docx' }, { mode: 'new', basedOn: '1' });
    assert.equal(((await next.json()) as { version: { versionNumber: number } }).version.versionNumber, 3);

    const del = s.events.find((e) => e.action === 'report.final_version.delete')!;
    assert.ok(del, 'the delete is audited');
    assert.equal(del.target?.id, v2.id);
    assert.equal((del.before as { id: string }).id, v2.id);
  } finally { s.close(); }
});

test('lock and unlock are audited: the first listed version locks, deleting the last one unlocks; numbers still never reused', async () => {
  const s = await start();
  try {
    const v1 = ((await (await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' })).json()) as { version: { id: string } }).version;
    assert.equal(((await (await s.list()).json()) as ListBody).locked, true);
    const v2 = ((await (await s.send('ADMIN', { bytes: await docx('v2'), name: 'v2.docx' }, { mode: 'new', basedOn: '1' })).json()) as { version: { id: string } }).version;
    await s.remove('ADMIN', v2.id);
    assert.equal(s.events.filter((e) => e.action === 'report.unlocked').length, 0, 'still one version left: still locked');
    await s.remove('ADMIN', v1.id);
    assert.equal(((await (await s.list()).json()) as ListBody).locked, false);
    assert.deepEqual(s.events.filter((e) => e.action.startsWith('report.') && !e.action.startsWith('report.final_version')).map((e) => e.action), ['report.locked', 'report.unlocked']);

    // Everything deleted: the next upload asks nothing, and is Version 3 (1 and 2 are never used again). It locks again.
    const again = await s.send('ADMIN', { bytes: await docx('v3'), name: 'v3.docx' });
    assert.equal(again.status, 201);
    assert.equal(((await again.json()) as { version: { versionNumber: number } }).version.versionNumber, 3);
    assert.equal(s.events.filter((e) => e.action === 'report.locked').length, 2);
  } finally { s.close(); }
});

test('storage path: final-reports/<JOB NUMBER>/<Inspection-Type>-v<n>-<uploadId>.docx', async () => {
  const { finalReportPath, jobFolder, inspectionTypeLabel } = await import('./finalReports.rules');
  const id = INSPECTION;
  const up = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  assert.equal(finalReportPath({ id, jobNo: 'VIC-260105', inspectionType: 'Dilapidation', hasBaseline: false }, 1, up), `final-reports/VIC-260105/Pre-Dilapidation-v1-${up}.docx`);
  assert.equal(finalReportPath({ id, jobNo: 'VIC-260105', inspectionType: 'Dilapidation', hasBaseline: true }, 1, up), `final-reports/VIC-260105/Post-Dilapidation-v1-${up}.docx`, 'pre and post with the same job number stay apart');
  assert.equal(jobFolder('  vic 260105 '), 'VIC-260105', 'trimmed, upper-cased, a space becomes "-"');
  assert.equal(jobFolder('vic/26.01#05'), 'VIC-26-01-05', 'anything but letters, digits and "-" becomes "-"');
  assert.equal(jobFolder('../etc'), '---ETC', 'no path can escape the folder');
  assert.equal(finalReportPath({ id, jobNo: ' vic 260105 ', inspectionType: 'pre_purchase', hasBaseline: false }, 2, up), `final-reports/VIC-260105/Pre-Purchase-v2-${up}.docx`);
  for (const none of [null, '', '   ']) {
    assert.equal(finalReportPath({ id, jobNo: none, inspectionType: 'construction_stage', hasBaseline: false }, 1, up), `final-reports/_Unassigned/${id}/Construction-Stage-v1-${up}.docx`, String(none));
  }
  assert.equal(inspectionTypeLabel('Construction Stage', false), 'Construction-Stage');
});

test('uploads are stored under the job number folder, or _Unassigned/<inspectionId>/ with the list saying so', async () => {
  const withJob = await start({ jobNo: 'vic 260105', inspectionType: 'Dilapidation', hasBaseline: true });
  try {
    await withJob.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' });
    assert.match(withJob.rows[0]!.blobPath, /^final-reports\/VIC-260105\/Post-Dilapidation-v1-[0-9a-f-]{36}\.docx$/);
    assert.equal(((await (await withJob.list()).json()) as ListBody).unassigned, false);
  } finally { withJob.close(); }
  const noJob = await start({ jobNo: null, inspectionType: 'Dilapidation', hasBaseline: false });
  try {
    await noJob.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' });
    assert.match(noJob.rows[0]!.blobPath, new RegExp(`^final-reports/_Unassigned/${INSPECTION}/Pre-Dilapidation-v1-[0-9a-f-]{36}\\.docx$`));
    assert.equal(((await (await noJob.list()).json()) as ListBody).unassigned, true);
  } finally { noJob.close(); }
});

test('only the current final can be downloaded: superseded, replaced, deleted and expired versions are 410 for every role', async () => {
  const s = await start();
  try {
    const ids: Record<string, string> = {};
    const id = async (res: globalThis.Response) => ((await res.json()) as { version: { id: string } }).version.id;
    ids.superseded = await id(await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' }));
    ids.replaced = await id(await s.send('ADMIN', { bytes: await docx('v2'), name: 'v2.docx' }, { mode: 'new', basedOn: '1' }));
    ids.deleted = await id(await s.send('ADMIN', { bytes: await docx('v2b'), name: 'v2b.docx' }, { mode: 'replace', basedOn: '2' }));
    ids.expired = await id(await s.send('ADMIN', { bytes: await docx('v3'), name: 'v3.docx' }, { mode: 'new', basedOn: '2' }));
    ids.current = await id(await s.send('ADMIN', { bytes: await docx('v4'), name: 'v4.docx' }, { mode: 'new', basedOn: '3' }));
    // v2b (superseded by v3) deleted; v3 (superseded by v4) has had its file purged.
    Object.assign(s.rows.find((r) => r.id === ids.deleted)!, { deletedAt: new Date() });
    Object.assign(s.rows.find((r) => r.id === ids.expired)!, { fileExpiredAt: new Date() });

    for (const role of ['ADMIN', 'REVIEWER']) {
      const ok = await fetch(`${s.base}/${ids.current}/file`, { headers: { 'x-test-role': role } });
      assert.equal(ok.status, 200, `${role} current`);
      assert.deepEqual(Buffer.from(await ok.arrayBuffer()), await docx('v4'));
      for (const kind of ['superseded', 'replaced', 'deleted', 'expired']) {
        const res = await fetch(`${s.base}/${ids[kind]}/file`, { headers: { 'x-test-role': role } });
        assert.equal(res.status, 410, `${role} ${kind}`);
        const body = (await res.json()) as { error: { message: string; code: string } };
        assert.equal(body.error.message, 'This version has been superseded. Only the current final report can be downloaded.');
        assert.equal(body.error.code, 'VERSION_SUPERSEDED');
      }
    }
    for (const role of ['INSPECTOR', 'CLIENT', 'FIELD_USER']) assert.equal((await fetch(`${s.base}/${ids.current}/file`, { headers: { 'x-test-role': role } })).status, 403, role);
    assert.equal(s.events.filter((e) => e.action === 'report.final_version.download').length, 2, 'only the two current downloads are audited');

    // The list keeps the history: status per row, the current one marked; replaced and deleted rows are not listed.
    const listed = (await (await s.list()).json()) as { versions: { versionNumber: number; status: string; current: boolean }[]; latestVersion: number; locked: boolean };
    assert.deepEqual(listed.versions.map((v) => [v.versionNumber, v.status]), [[4, 'current'], [3, 'expired'], [1, 'superseded']]);
    assert.equal(listed.latestVersion, 4);
    assert.equal(listed.locked, true);
  } finally { s.close(); }
});

test('"Yes" marks the previous current final superseded; deleting the current final brings it back only if its file still exists', async () => {
  const s = await start();
  try {
    const id = async (res: globalThis.Response) => ((await res.json()) as { version: { id: string } }).version.id;
    const v1 = await id(await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' }));
    const v2 = await id(await s.send('ADMIN', { bytes: await docx('v2'), name: 'v2.docx' }, { mode: 'new', basedOn: '1' }));
    assert.ok(s.rows.find((r) => r.id === v1)!.supersededAt, 'v1 superseded');
    const v3 = await id(await s.send('ADMIN', { bytes: await docx('v3'), name: 'v3.docx' }, { mode: 'new', basedOn: '2' }));

    // v2's file still exists: deleting v3 makes v2 the current final again (supersededAt cleared); still locked.
    const back = (await (await s.remove('ADMIN', v3)).json()) as { restoredId: string | null; locked: boolean };
    assert.deepEqual(back, { deletedId: v3, restoredId: v2, locked: true } as unknown as typeof back);
    assert.equal(s.rows.find((r) => r.id === v2)!.supersededAt, null);
    assert.equal((await fetch(`${s.base}/${v2}/file`, { headers: { 'x-test-role': 'ADMIN' } })).status, 200, 'v2 downloadable again');

    // v1's file has been purged: deleting v2 does not bring v1 back -- the inspection unlocks.
    Object.assign(s.rows.find((r) => r.id === v1)!, { fileExpiredAt: new Date() });
    const none = (await (await s.remove('ADMIN', v2)).json()) as { restoredId: string | null; locked: boolean };
    assert.equal(none.restoredId, null);
    assert.equal(none.locked, false);
    assert.ok(s.rows.find((r) => r.id === v1)!.supersededAt, 'an expired version never becomes current again');
    assert.deepEqual(s.events.filter((e) => e.action === 'report.locked' || e.action === 'report.unlocked').map((e) => e.action), ['report.locked', 'report.unlocked']);
    const listed = (await (await s.list()).json()) as { locked: boolean; latestVersion: number; versions: { versionNumber: number; status: string }[] };
    assert.deepEqual(listed.versions.map((v) => [v.versionNumber, v.status]), [[1, 'expired']]);
    assert.equal(listed.locked, false);
    assert.equal(listed.latestVersion, 0);

    // With no current final the next upload asks nothing and gets a new number (4), and locks again.
    const next = await s.send('ADMIN', { bytes: await docx('v4'), name: 'v4.docx' });
    assert.equal(next.status, 201);
    assert.equal(((await next.json()) as { version: { versionNumber: number } }).version.versionNumber, 4);
  } finally { s.close(); }
});

test('deleting a version that is not the current final leaves the current final and the lock alone', async () => {
  const s = await start();
  try {
    const id = async (res: globalThis.Response) => ((await res.json()) as { version: { id: string } }).version.id;
    const v1 = await id(await s.send('ADMIN', { bytes: await docx('v1'), name: 'v1.docx' }));
    const v2 = await id(await s.send('ADMIN', { bytes: await docx('v2'), name: 'v2.docx' }, { mode: 'new', basedOn: '1' }));
    const res = (await (await s.remove('ADMIN', v1)).json()) as { restoredId: string | null; locked: boolean };
    assert.equal(res.restoredId, null);
    assert.equal(res.locked, true);
    assert.equal((await fetch(`${s.base}/${v2}/file`, { headers: { 'x-test-role': 'ADMIN' } })).status, 200);
    assert.equal(s.events.filter((e) => e.action === 'report.unlocked').length, 0);
  } finally { s.close(); }
});

test('the purge runs only in the 03:00 Melbourne hour (daylight saving included)', async () => {
  const { dailyPurgeTick, melbourneHour } = await import('./finalReports.purge');
  assert.equal(melbourneHour(new Date('2026-11-29T16:30:00Z')), 3, 'AEDT (UTC+11)');
  assert.equal(melbourneHour(new Date('2026-07-01T17:30:00Z')), 3, 'AEST (UTC+10)');
  const runs: unknown[] = [];
  const fake = async (o: unknown) => { runs.push(o); return { skipped: false, apply: true, retentionDays: 30, cutoff: new Date(), files: [], failed: [] }; };
  assert.equal(await dailyPurgeTick(new Date('2026-11-29T15:30:00Z'), fake), null, '02:30 Melbourne: nothing');
  assert.equal(await dailyPurgeTick(new Date('2026-11-29T17:30:00Z'), fake), null, '04:30 Melbourne: nothing');
  assert.ok(await dailyPurgeTick(new Date('2026-11-29T16:30:00Z'), fake), '03:30 Melbourne: runs');
  assert.equal(runs.length, 1);
  assert.equal((runs[0] as { apply: boolean }).apply, true);
});

// ---- Read-only PDF of a version (view.pdf / download.pdf) ----

/** v1 superseded, v2 current (job VIC-260105). */
async function twoVersions(s: Awaited<ReturnType<typeof start>>) {
  const id = async (res: globalThis.Response) => ((await res.json()) as { version: { id: string } }).version.id;
  const v1 = await id(await s.send('ADMIN', { bytes: await docx('first'), name: 'first.docx' }));
  const v2 = await id(await s.send('REVIEWER', { bytes: await docx('second'), name: 'second.docx' }, { mode: 'new', basedOn: '1' }));
  return { v1, v2 };
}
const get = (url: string, role: string) => fetch(url, { headers: { 'x-test-role': role } });

test('PDF view and download: ADMIN and REVIEWER get 200; INSPECTOR, CLIENT and FIELD_USER get 403 and nothing is made', async () => {
  const s = await start();
  try {
    const { v1, v2 } = await twoVersions(s);
    for (const role of ['ADMIN', 'REVIEWER']) {
      for (const v of [v1, v2]) for (const route of ['view.pdf', 'download.pdf']) {
        const res = await get(`${s.base}/${v}/${route}`, role);
        assert.equal(res.status, 200, `${role} ${route}`);
        assert.equal(res.headers.get('content-type'), 'application/pdf');
      }
    }
    const before = { renders: s.renders.length, events: s.events.length };
    for (const role of ['INSPECTOR', 'CLIENT', 'FIELD_USER']) {
      for (const route of ['view.pdf', 'download.pdf']) assert.equal((await get(`${s.base}/${v1}/${route}`, role)).status, 403, `${role} ${route}`);
    }
    assert.deepEqual({ renders: s.renders.length, events: s.events.length }, before);
  } finally { s.close(); }
});

test('an older version: its .docx is still 410, but view.pdf (inline) and download.pdf (attachment, named) are 200 application/pdf', async () => {
  const s = await start();
  try {
    const { v1, v2 } = await twoVersions(s);
    assert.equal((await get(`${s.base}/${v1}/file`, 'ADMIN')).status, 410, 'the old .docx never goes to the browser');
    const view = await get(`${s.base}/${v1}/view.pdf`, 'ADMIN');
    assert.equal(view.status, 200);
    assert.equal(view.headers.get('content-type'), 'application/pdf');
    assert.match(view.headers.get('content-disposition')!, /^inline; filename="VIC-260105-v1-superseded\.pdf"/);
    assert.match(Buffer.from(await view.arrayBuffer()).toString(), /^%PDF/);
    const dl = await get(`${s.base}/${v1}/download.pdf`, 'REVIEWER');
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get('content-disposition')!, /^attachment; filename="VIC-260105-v1-superseded\.pdf"/);
    const cur = await get(`${s.base}/${v2}/download.pdf`, 'ADMIN');
    assert.match(cur.headers.get('content-disposition')!, /^attachment; filename="VIC-260105-v2-current\.pdf"/);
    // The PDF is made from the stored .docx of that version.
    assert.deepEqual(s.renders[0]!.docx, await docx('first'));
  } finally { s.close(); }
});

test('PDF routes: an expired version is 410 on both; replaced and deleted versions stay hidden (404)', async () => {
  const s = await start();
  try {
    const { v1, v2 } = await twoVersions(s);
    Object.assign(s.rows.find((r) => r.id === v1)!, { fileExpiredAt: new Date() });
    for (const route of ['view.pdf', 'download.pdf']) {
      const res = await get(`${s.base}/${v1}/${route}`, 'ADMIN');
      assert.equal(res.status, 410, route);
      assert.equal(((await res.json()) as { error: { code: string } }).error.code, 'VERSION_EXPIRED');
    }
    const id = ((await (await s.send('ADMIN', { bytes: await docx('third'), name: 'third.docx' }, { mode: 'replace', basedOn: '2' })).json()) as { version: { id: string } }).version.id;
    assert.equal((await get(`${s.base}/${v2}/view.pdf`, 'ADMIN')).status, 404, 'replaced');
    await s.remove('ADMIN', id);
    assert.equal((await get(`${s.base}/${id}/view.pdf`, 'ADMIN')).status, 404, 'deleted');
    assert.equal(s.renders.length, 0);
  } finally { s.close(); }
});

test('a locked inspection still serves the PDFs (they never go through the report lock)', async () => {
  const { reportLock, isReportLocked } = await import('../../lib/reportLock');
  const was = reportLock.countListed;
  reportLock.countListed = async () => 1;
  const s = await start();
  try {
    const { v1, v2 } = await twoVersions(s);
    assert.equal(await isReportLocked(INSPECTION), true);
    assert.equal(((await (await s.list()).json()) as ListBody).locked, true);
    for (const v of [v1, v2]) for (const route of ['view.pdf', 'download.pdf']) assert.equal((await get(`${s.base}/${v}/${route}`, 'REVIEWER')).status, 200);
    // The renderer is not the report printer: it neither calls withReportPage nor checks the lock.
    const src = await readFile(join(__dirname, '../../lib/docxPdf.ts'), 'utf8');
    assert.doesNotMatch(src, /withReportPage\(|assertReportUnlocked|requireReportUnlocked|isReportLocked/);
    assert.match(src, /launchReportBrowser\(\)/);
    assert.match(src, /takeTurn\(\)/);
  } finally { s.close(); reportLock.countListed = was; }
});

test('the PDF is cached next to the .docx and reused; superseded and current are cached apart', async () => {
  const { cachedPdfPath, cachedPdfPaths } = await import('./finalReports.rules');
  const s = await start();
  try {
    const { v1, v2 } = await twoVersions(s);
    const docxPath = s.rows.find((r) => r.id === v1)!.blobPath;
    assert.equal(cachedPdfPath(docxPath, true), docxPath.replace(/\.docx$/, '-superseded.pdf'));
    assert.equal(cachedPdfPath(docxPath, false), docxPath.replace(/\.docx$/, '.pdf'));
    assert.deepEqual(cachedPdfPaths('final-reports/X/a-v1-u.docx'), ['final-reports/X/a-v1-u.pdf', 'final-reports/X/a-v1-u-superseded.pdf']);

    const first = Buffer.from(await (await get(`${s.base}/${v1}/view.pdf`, 'ADMIN')).arrayBuffer());
    assert.equal(s.renders.length, 1);
    assert.deepEqual(s.blobs.get(cachedPdfPath(docxPath, true)), first, 'kept in storage, in the same folder as the .docx');
    const again = Buffer.from(await (await get(`${s.base}/${v1}/download.pdf`, 'REVIEWER')).arrayBuffer());
    assert.deepEqual(again, first);
    assert.equal(s.renders.length, 1, 'reused, not made again');
    // Two people at once share one render.
    await Promise.all([get(`${s.base}/${v2}/view.pdf`, 'ADMIN'), get(`${s.base}/${v2}/view.pdf`, 'REVIEWER')]);
    assert.equal(s.renders.length, 2);
    assert.ok(s.blobs.has(cachedPdfPath(s.rows.find((r) => r.id === v2)!.blobPath, false)));
  } finally { s.close(); }
});

test('the purge removes a version\'s cached PDFs with its .docx', async () => {
  const src = await readFile(join(__dirname, 'finalReports.purge.ts'), 'utf8');
  assert.match(src, /await store\.remove\(c\.blobPath\);\s*\/\/[^\n]*\n\s*for \(const pdf of cachedPdfPaths\(c\.blobPath\)\) await store\.remove\(pdf\);/);
  // (finalReports.flow.test.ts runs the real purge against a database and checks all three paths are removed.)
});

test('the superseded footer is on old versions only', async () => {
  const { supersededFooter } = await import('./finalReports.rules');
  const { renderPageHtml } = await import('../../lib/docxPdf');
  const s = await start();
  try {
    const { v1, v2 } = await twoVersions(s);
    s.rows.find((r) => r.id === v1)!.uploadedAt = new Date('2026-11-30T00:49:00Z'); // 11:49 am in Melbourne (daylight saving)
    await get(`${s.base}/${v1}/view.pdf`, 'ADMIN');
    await get(`${s.base}/${v2}/view.pdf`, 'ADMIN');
    assert.equal(s.renders[0]!.footer, 'Superseded version 1 \u2013 uploaded by Ada Admin on 30 Nov 2026, 11:49 am \u2013 not the current final report');
    assert.equal(s.renders[1]!.footer, null, 'the current final has no footer');
    assert.equal(supersededFooter({ versionNumber: 3, uploadedAt: new Date('2026-07-01T02:05:00Z'), uploadedBy: { name: null, email: 'x@example.test' } }),
      'Superseded version 3 \u2013 uploaded by x@example.test on 1 July 2026, 12:05 pm \u2013 not the current final report');
    // Printed by Chrome's own page footer on every printed page, in a strip kept free below the content (never over the report's text).
    const { footerTemplate, FOOTER_MM } = await import('../../lib/docxPdf');
    assert.match(footerTemplate('Superseded version 1 <x>'), /data-superseded-footer=""[^>]*>Superseded version 1 &lt;x&gt;<\/div>$/);
    assert.match(renderPageHtml('Superseded version 1'), new RegExp(`min-height: ${297 - FOOTER_MM}mm`));
    assert.doesNotMatch(renderPageHtml(null), /min-height/);
    const src = await readFile(join(__dirname, '../../lib/docxPdf.ts'), 'utf8');
    assert.match(src, /displayHeaderFooter: !!opts\.footer,/);
    assert.match(renderPageHtml(null, 'VIC-1 <v2>'), /<title>VIC-1 &lt;v2&gt;<\/title>/);
  } finally { s.close(); }
});

test('viewing and downloading a PDF are audited (version, inspection, user)', async () => {
  const s = await start();
  try {
    const { v1 } = await twoVersions(s);
    await get(`${s.base}/${v1}/view.pdf`, 'REVIEWER');
    await get(`${s.base}/${v1}/download.pdf`, 'ADMIN');
    const view = s.events.filter((e) => e.action === 'report.final_version.view');
    const dl = s.events.filter((e) => e.action === 'report.final_version.download_pdf');
    assert.equal(view.length, 1);
    assert.equal(dl.length, 1);
    for (const e of [...view, ...dl]) {
      assert.equal(e.inspectionId, INSPECTION);
      assert.equal(e.target?.id, v1);
      assert.equal((e.metadata as { versionNumber: number }).versionNumber, 1);
      // The user is taken from the request by the audit trail (req.user).
      assert.ok((e as unknown as { req: { user: { id: string } } }).req.user.id);
    }
    assert.equal((view[0] as unknown as { req: { user: { id: string } } }).req.user.id, USERS.REVIEWER!.id);
    assert.equal((dl[0] as unknown as { req: { user: { id: string } } }).req.user.id, USERS.ADMIN!.id);
  } finally { s.close(); }
});
