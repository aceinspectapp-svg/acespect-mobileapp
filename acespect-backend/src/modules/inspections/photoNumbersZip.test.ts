import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import JSZip from 'jszip';

process.env.DATABASE_URL ||= 'postgresql://x:x@localhost:5432/x';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);

// "Download all original photos" named by the numbers the report printed (lib/reportPhotoNumbers.ts, photosZip.ts).

const INSPECTION = 'aaaaaaaa-2222-4333-8444-555555555555';
const id = (n: number) => `${String(n).padStart(8, '0')}-2222-4333-8444-555555555555`;
const media = (n: number) => `http://localhost:4000/api/v1/media/${id(n)}?e=1&s=x`;

// Three sections. Each photo's stored name is its capture number on the phone (1.jpg, 3.jpg, 87.jpg ...): numbers 2, 4-86 were deleted
// photos, so they no longer exist. In capture order, which is not the report's order.
const SECTIONS = [
  { name: 'Description & Overview', photoIds: [id(1), id(2)] },
  { name: 'Driveway', photoIds: [id(3), id(4), id(5)] },
  { name: 'Formwork & Measurements', photoIds: [id(6), id(7), id(8)] },
];
const STORED: Record<string, string> = { [id(1)]: '1.jpg', [id(2)]: '3.jpg', [id(3)]: '87.jpg', [id(4)]: '88.heic', [id(5)]: '90.jpg', [id(6)]: '5.jpg', [id(7)]: '91.jpg', [id(8)]: '92.jpg' };

async function start(getReportPhotoNumbers?: (inspectionId: string) => Promise<unknown>) {
  const express = (await import('express')).default;
  const { makeOriginalPhotosZip } = await import('./photosZip');
  const { notFound } = await import('../../middleware/errorHandler');
  const deps = {
    requireAuth: (req: Request, _res: Response, next: NextFunction) => { req.user = { id: 'owner', role: 'ADMIN' }; next(); },
    assertCanViewInspection: async () => undefined,
    getInspectionPhotos: async () => ({ jobNo: 'V260134', sections: SECTIONS }),
    fetchOriginalPhoto: async (photo: string) => (STORED[photo] ? { body: Readable.from([Buffer.from(`bytes-of-${photo}`)]), fileName: STORED[photo]!, original: true } : null),
    ...(getReportPhotoNumbers ? { getReportPhotoNumbers } : {}),
    audit: async () => undefined,
    logSecurityEvent: async () => undefined,
  };
  const zip = makeOriginalPhotosZip(deps as never);
  const app = express();
  app.get('/:id/original-photos.zip', zip.access, zip.download);
  app.use(notFound);
  const server: Server = await new Promise((resolve) => { const s = app.listen(0, () => resolve(s)); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const files = async () => {
    const r = await fetch(`${base}/${INSPECTION}/original-photos.zip`, { headers: { authorization: 'Bearer x' } });
    assert.equal(r.status, 200);
    const z = await JSZip.loadAsync(Buffer.from(await r.arrayBuffer()));
    const out: Record<string, string> = {};
    for (const [name, f] of Object.entries(z.files)) if (!f.dir) out[name] = await f.async('string');
    return out;
  };
  return { files, close: () => server.close() };
}

test('the numbers are read from the photographs as the report page shows them', async () => {
  const { numbersFromCells } = await import('../../lib/reportPhotoNumbers');
  const got = numbersFromCells([
    { src: media(1), caption: null }, // the front photo: shown without a number
    { src: media(3), caption: 'Photo 1' },
    { src: media(6), caption: ' Photo 2 ' },
    { src: null, caption: 'Photo 3' }, // "Photograph unavailable": its number is kept, with no photo
    { src: media(5), caption: 'Photo 4' },
    { src: media(3), caption: 'Photo 5' }, // the same photograph printed again under another number
    { src: '/houspect-logo.png', caption: null },
  ]);
  assert.deepEqual(got.printed, [id(3), id(6), '', id(5), id(3)]);
  assert.deepEqual(got.unnumbered, [id(1)]);
});

test('with the report\'s numbers: one flat order matching the report, named by number and section; the rest keep their names', async () => {
  // The report printed (after a reviewer reordered and left photos out): Formwork's 91 first, then the Driveway, then Formwork again.
  const numbers = { printed: [id(7), id(3), id(4), id(6), id(7)], unnumbered: [id(1)] };
  const s = await start(async (inspection) => (inspection === INSPECTION ? numbers : null));
  try {
    const files = await s.files();
    assert.deepEqual(Object.keys(files).sort(), [
      'In report without a number/1.jpg',
      'Not in report/3.jpg',
      'Not in report/90.jpg',
      'Not in report/92.jpg',
      'Photo 001 - Formwork & Measurements.jpg',
      'Photo 002 - Driveway.jpg',
      'Photo 003 - Driveway.heic', // its own type of file is kept
      'Photo 004 - Formwork & Measurements.jpg',
      'Photo 005 - Formwork & Measurements.jpg',
    ]);
    // Each number holds the photograph printed above that number in the report.
    assert.equal(files['Photo 001 - Formwork & Measurements.jpg'], `bytes-of-${id(7)}`);
    assert.equal(files['Photo 002 - Driveway.jpg'], `bytes-of-${id(3)}`);
    assert.equal(files['Photo 003 - Driveway.heic'], `bytes-of-${id(4)}`);
    assert.equal(files['Photo 004 - Formwork & Measurements.jpg'], `bytes-of-${id(6)}`);
    assert.equal(files['Photo 005 - Formwork & Measurements.jpg'], `bytes-of-${id(7)}`);
    assert.equal(files['Not in report/90.jpg'], `bytes-of-${id(5)}`);
  } finally { s.close(); }
});

test('padded to the last number\'s digits (at least 3), and a number the report could not show is listed', async () => {
  const { planByReportNumbers } = await import('./photosZip');
  const many = Array.from({ length: 1200 }, (_, i) => id(1000 + i));
  const plan = planByReportNumbers({ printed: [...many.slice(0, 11), '', ...many.slice(12)], unnumbered: [] }, [{ name: 'Roof', photoIds: many }]);
  assert.equal(plan.entries[0]!.name, 'Photo 0001 - Roof');
  assert.equal(plan.entries[10]!.name, 'Photo 0011 - Roof');
  assert.equal(plan.entries[11]!.name, 'Photo 0013 - Roof');
  assert.deepEqual(plan.unreadNumbers, [12]);
  assert.equal(plan.entries.find((e) => e.id === many[11])!.folder, 'Not in report');
  const small = planByReportNumbers({ printed: [id(3)], unnumbered: [] }, SECTIONS);
  assert.equal(small.entries[0]!.name, 'Photo 001 - Driveway');
});

test('a report made before the numbers were kept: the zip is exactly as before', async () => {
  for (const s of [await start(), await start(async () => null), await start(async () => { throw new Error('database down'); })]) {
    try {
      const files = await s.files();
      assert.deepEqual(Object.keys(files), [
        '01 Description & Overview/1.jpg',
        '01 Description & Overview/3.jpg',
        '02 Driveway/87.jpg',
        '02 Driveway/88.heic',
        '02 Driveway/90.jpg',
        '03 Formwork & Measurements/5.jpg',
        '03 Formwork & Measurements/91.jpg',
        '03 Formwork & Measurements/92.jpg',
      ]);
    } finally { s.close(); }
  }
});
