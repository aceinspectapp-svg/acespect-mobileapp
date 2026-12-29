/**
 * Deleting a photo (item 11, photoDeletion.ts), the parts that need no database: finding photo links, taking deleted ones out, where a
 * deleted file goes in Egnyte (it is moved, never deleted), and the original-photos zip leaving a deleted photo out even when the last
 * report still had a number for it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { NextFunction, Request, Response } from 'express';
import JSZip from 'jszip';
import { DELETED_FOLDER, deletedPathFor, moveStoredPhoto, photoIdOf, photoIdsIn, withoutPhotos } from './photoDeletion';
import { makeOriginalPhotosZip, planByReportNumbers, NOT_IN_REPORT } from '../modules/inspections/photosZip';
import type { EgnyteFs } from './egnyteJobFolders';

const P = (n: number) => `${String(n).padStart(8, '0')}-1111-4222-8333-444444444444`;
const url = (n: number) => `/api/v1/media/${P(n)}`;

test('photo links are found anywhere, signed or not, once each', () => {
  const ids = photoIdsIn({ photos: [url(1), `${url(2)}?e=1&s=x`], answers: { rows: [{ photos: [url(1), url(3)] }] }, text: 'not a link' });
  assert.deepEqual([...ids], [P(1), P(2), P(3)]);
  assert.equal(photoIdOf(`http://host${url(4).toUpperCase().replace('/API/V1/MEDIA/', '/api/v1/media/')}`), P(4));
  assert.equal(photoIdOf('/api/v1/media/not-a-uuid'), null);
});

test('withoutPhotos drops deleted links from every list (strings and { url } records), and nothing else', () => {
  const value = {
    photos: [url(1), url(2)],
    answers: { a: { photos: [url(2), url(3)] }, note: url(2) },
    original: [{ id: P(2), url: url(2), page: 0 }, { id: P(3), url: url(3), page: 1 }],
  };
  const out = withoutPhotos(value, new Set([P(2)]));
  assert.deepEqual(out.photos, [url(1)]);
  assert.deepEqual(out.answers.a.photos, [url(3)]);
  assert.equal(out.answers.note, url(2), 'a link outside a list is left alone');
  assert.deepEqual(out.original.map((p) => p.id), [P(3)]);
  assert.equal(withoutPhotos(value, new Set()), value, 'nothing deleted: the same value');
});

test('a deleted file goes to the job folder\'s "Deleted photos", keeping its section folder and name', () => {
  const job = '/Shared/Jobs/VIC-26-2000 to 2099/VIC-26-2156';
  assert.equal(deletedPathFor(`${job}/roof_chimneys/12.jpg`, job), `${job}/${DELETED_FOLDER}/roof_chimneys/12.jpg`);
  assert.equal(deletedPathFor(`${job}/roof_chimneys/12.jpg`, `${job}/`), `${job}/${DELETED_FOLDER}/roof_chimneys/12.jpg`);
  assert.equal(deletedPathFor('/Shared/Other/12.jpg', job), null, 'not in the job folder: not moved');
  assert.equal(deletedPathFor(`${job}/${DELETED_FOLDER}/roof_chimneys/12.jpg`, job), null, 'already there');
});

/** A pretend Egnyte: folders and files by path. */
function fakeFs(files: string[]) {
  const have = new Set(files);
  const folders = new Set<string>();
  const calls: string[] = [];
  const fs: EgnyteFs = {
    async list(path) {
      const inside = [...have].filter((f) => f.startsWith(`${path}/`) && !f.slice(path.length + 1).includes('/')).map((f) => f.slice(path.length + 1));
      return { folders: [], files: inside };
    },
    async createFolder(path) { folders.add(path); calls.push(`mkdir ${path}`); },
    async move(from, to) {
      if (!have.has(from)) throw new Error(`no ${from}`);
      have.delete(from); have.add(to); calls.push(`mv ${from} -> ${to}`);
    },
    async deleteFolder() { throw new Error('nothing is ever deleted'); },
  };
  return { fs, have, folders, calls };
}

test('moving a stored photo moves its report copy and its full-quality original, and deletes nothing; moving back restores both', async () => {
  const job = '/Shared/Jobs/VIC-1';
  const f = fakeFs([`${job}/roof/12.jpg`, `${job}/roof/12-original.heic`, `${job}/roof/120.jpg`, `${job}/roof/120-original.jpg`]);
  const to = deletedPathFor(`${job}/roof/12.jpg`, job)!;
  await moveStoredPhoto(f.fs, `${job}/roof/12.jpg`, to, job);
  assert.deepEqual([...f.have].sort(), [`${job}/${DELETED_FOLDER}/roof/12-original.heic`, `${job}/${DELETED_FOLDER}/roof/12.jpg`, `${job}/roof/120-original.jpg`, `${job}/roof/120.jpg`]);
  assert.deepEqual([...f.folders], [`${job}/${DELETED_FOLDER}`, `${job}/${DELETED_FOLDER}/roof`]);
  await moveStoredPhoto(f.fs, to, `${job}/roof/12.jpg`, `${job}/roof`);
  assert.deepEqual([...f.have].sort(), [`${job}/roof/12-original.heic`, `${job}/roof/12.jpg`, `${job}/roof/120-original.jpg`, `${job}/roof/120.jpg`]);
});

test('the zip by report numbers: a photo deleted since that report is left out (its number with it); excluded photos stay in "Not in report"', () => {
  const sections = [{ name: 'Roof', photoIds: [P(1), P(3), P(4)] }];
  const numbers = { printed: [P(1), P(2), P(3)], unnumbered: [] };
  const { entries } = planByReportNumbers(numbers, sections, new Set([P(2)]));
  assert.deepEqual(entries.map((e) => [e.id, e.folder, e.name]), [
    [P(1), null, 'Photo 001 - Roof'],
    [P(3), null, 'Photo 003 - Roof'],
    [P(4), NOT_IN_REPORT, null],
  ]);
  // Without the deleted set (as before): every printed number is there.
  assert.equal(planByReportNumbers(numbers, sections).entries.length, 4);
});

test('the original-photos zip download never contains a deleted photo, also from a report made before it was deleted', async () => {
  const express = (await import('express')).default;
  const fetched: string[] = [];
  const zip = makeOriginalPhotosZip({
    requireAuth: (req: Request, _res: Response, next: NextFunction) => { req.user = { id: 'owner', role: 'ADMIN' } as never; next(); },
    assertCanViewInspection: async () => undefined,
    // As the service gives it: deleted photos already left out (inspections.service getInspectionPhotos).
    getInspectionPhotos: async () => ({ jobNo: 'VIC-1', sections: [{ name: 'Roof', photoIds: [P(1), P(3)] }] }),
    fetchOriginalPhoto: async (id: string) => { fetched.push(id); return { body: Readable.from([Buffer.from(id)]), fileName: `${id}.jpg`, original: true }; },
    getReportPhotoNumbers: async () => ({ printed: [P(1), P(2), P(3)], unnumbered: [] }),
    deletedAmong: async (ids: string[]) => new Set(ids.filter((id) => id === P(2))),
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
