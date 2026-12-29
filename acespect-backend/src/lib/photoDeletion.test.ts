/**
 * Deleting a photo (item 11, modules/web/deletedPhotos.service.ts), the parts that need no database: finding photo links, taking deleted
 * ones out, and the original-photos zip leaving a deleted photo out even when the last report still had a number for it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import JSZip from 'jszip';
import { mediaIdOf, photoIdsIn, removeMediaIds } from '../modules/web/photoEdit';
import { makeOriginalPhotosZip, planByReportNumbers, NOT_IN_REPORT } from '../modules/inspections/photosZip';

const P = (n: number) => `${String(n).padStart(8, '0')}-1111-4222-8333-444444444444`;
const url = (n: number) => `/api/v1/media/${P(n)}`;

test('photo links are found anywhere, signed or not, once each', () => {
  const ids = photoIdsIn({ photos: [url(1), `${url(2)}?e=1&s=x`], answers: { rows: [{ photos: [url(1), url(3)] }] }, text: 'not a link' });
  assert.deepEqual([...ids], [P(1), P(2), P(3)]);
  assert.equal(mediaIdOf(`http://host${url(4).toUpperCase().replace('/API/V1/MEDIA/', '/api/v1/media/')}`), P(4));
  assert.equal(mediaIdOf('/api/v1/media/not-a-uuid'), null);
});

test('deleted links leave every list (strings and { url } records) and the report text, and nothing else changes', () => {
  const value = {
    photos: [url(1), url(2)],
    answers: { a: { photos: [url(2), url(3)] } },
    reportText: `A wall.\n\nPHOTOS::${url(1)},${url(2)}`,
    original: [{ id: P(2), url: url(2), page: 0 }, { id: P(3), url: url(3), page: 1 }],
  };
  const out = removeMediaIds(value, [P(2)]);
  assert.deepEqual(out.photos, [url(1)]);
  assert.deepEqual(out.answers.a.photos, [url(3)]);
  assert.equal(out.reportText, `A wall.\n\nPHOTOS::${url(1)}`);
  assert.deepEqual(out.original.map((p) => p.id), [P(3)]);
  assert.equal(removeMediaIds(value, []), value, 'nothing deleted: the same value');
});

test('the zip by report numbers: a photo deleted since that report is left out (its number with it); excluded photos stay in "Not in report"', () => {
  const sections = [{ name: 'Roof', photoIds: [P(1), P(3), P(4)] }];
  const numbers = { printed: [P(1), P(2), P(3)], unnumbered: [] };
  const { entries } = planByReportNumbers({ ...numbers, deleted: [P(2)] }, sections);
  assert.deepEqual(entries.map((e) => [e.id, e.folder, e.name]), [
    [P(1), null, 'Photo 001 - Roof'],
    [P(3), null, 'Photo 003 - Roof'],
    [P(4), NOT_IN_REPORT, null],
  ]);
  // With nothing deleted: every printed number is there.
  assert.equal(planByReportNumbers(numbers, sections).entries.length, 4);
});

test('the original-photos zip download never contains a deleted photo, also from a report made before it was deleted', async () => {
  const express = (await import('express')).default;
  const fetched: string[] = [];
  const zip = makeOriginalPhotosZip({
    requireAuth: (req: Request, _res: Response, next: NextFunction) => { req.user = { id: 'owner', role: 'ADMIN' } as never; next(); },
    assertCanViewInspection: async () => undefined,
    // As the service gives it: deleted photos already left out (inspections.service getInspectionPhotos; lib/reportPhotoNumbers.ts).
    getInspectionPhotos: async () => ({ jobNo: 'VIC-1', sections: [{ name: 'Roof', photoIds: [P(1), P(3)] }] }),
    fetchOriginalPhoto: async (id: string) => { fetched.push(id); return { body: Readable.from([Buffer.from(id)]), fileName: `${id}.jpg`, original: true }; },
    getReportPhotoNumbers: async () => ({ printed: [P(1), P(2), P(3)], unnumbered: [], deleted: [P(2)] }),
    audit: async () => true,
    logSecurityEvent: (async () => undefined) as never,
  });
  const app = express();
  app.get('/:id/original-photos.zip', zip.access, zip.download);
  const server: Server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  try {
    const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/i/original-photos.zip`, { headers: { authorization: 'Bearer x' } });
    assert.equal(r.status, 200);
    const z = await JSZip.loadAsync(Buffer.from(await r.arrayBuffer()));
    assert.deepEqual(Object.keys(z.files).sort(), ['Photo 001 - Roof.jpg', 'Photo 003 - Roof.jpg'], 'its number is not in the zip');
    assert.deepEqual(fetched, [P(1), P(3)], 'the deleted photo is not even read');
  } finally {
    server.close();
  }
});
