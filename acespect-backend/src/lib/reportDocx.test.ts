import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateRawSync } from 'node:zlib';
import express from 'express';
import type { AddressInfo } from 'node:net';

process.env.DATABASE_URL ||= 'postgresql://x:x@localhost:5432/x';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
// These tests serve their photographs from a small server of their own, so the report asks for them over HTTP (reportPhotoSource.ts).
process.env.REPORT_PHOTOS_VIA_HTTP = '1';

const MISSING_ID = 'aaaaaaaa-2222-4333-8444-555555555555';
const OK_ID = 'bbbbbbbb-2222-4333-8444-555555555555';
const REFUSED_ID = 'cccccccc-2222-4333-8444-555555555555';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

/** word/document.xml out of a .docx (a zip), without a zip library. */
function documentXml(docx: Buffer): string {
  for (let i = 0; i < docx.length - 30; i++) {
    if (docx.readUInt32LE(i) !== 0x04034b50) continue;
    const method = docx.readUInt16LE(i + 8), size = docx.readUInt32LE(i + 18), nameLen = docx.readUInt16LE(i + 26), extra = docx.readUInt16LE(i + 28);
    const name = docx.toString('utf8', i + 30, i + 30 + nameLen);
    const start = i + 30 + nameLen + extra;
    if (name === 'word/document.xml') { const raw = docx.subarray(start, start + size); return (method === 8 ? inflateRawSync(raw) : raw).toString('utf8'); }
  }
  throw new Error('no word/document.xml');
}

/**
 * The docx module reportDocx.ts itself uses. A test's `import('docx')` can load the library's other build (ES module, not CommonJS), a
 * second copy with a Packer of its own -- switching that one's compiler off would leave the Word build's untouched.
 */
async function docxOfTheBuild(): Promise<typeof import('docx')> {
  const { createRequire } = await import('node:module');
  return createRequire(`${process.cwd()}/src/lib/reportDocx.ts`)('docx') as typeof import('docx');
}

/**
 * Runs `fn` as if a later docx kept its compiler where packDocx cannot see it: Packer.compiler is gone, while the library's own
 * Packer.toBuffer still packs (it reaches its compiler the old way, here put back just for that call).
 */
async function withoutCompiler<T>(fn: () => Promise<T>): Promise<T> {
  const { Packer } = await docxOfTheBuild();
  const holder = Packer as unknown as { compiler: unknown; toBuffer: (...a: unknown[]) => Promise<Buffer> };
  const compiler = holder.compiler;
  const toBuffer = holder.toBuffer;
  holder.compiler = undefined;
  holder.toBuffer = (...a: unknown[]) => {
    holder.compiler = compiler;
    try {
      return toBuffer.apply(Packer, a); // the library compiles at once, before its first await
    } finally {
      holder.compiler = undefined;
    }
  };
  try {
    return await fn();
  } finally {
    holder.compiler = compiler;
    holder.toBuffer = toBuffer;
  }
}

async function server() {
  const app = express();
  app.get('/api/v1/media/:id', (req, res) => {
    if (req.params.id === MISSING_ID) return res.status(404).json({ error: { code: 'NOT_FOUND' } });
    if (req.params.id === REFUSED_ID) return res.status(403).end();
    res.type('image/png').send(PNG);
  });
  const s = await new Promise<import('node:http').Server>((resolve) => { const x = app.listen(0, () => resolve(x)); });
  return { base: `http://127.0.0.1:${(s.address() as AddressInfo).port}/api/v1/media`, close: () => s.close() };
}

test('Word: a missing (404) photograph prints "Photograph unavailable" in its place, as the PDF does, and the warning names the photo and the inspection', async (t) => {
  const { __forTests } = await import('./reportDocx');
  const s = await server();
  const warnings: string[] = [];
  t.mock.method(console, 'warn', (m: string) => { warnings.push(String(m)); });
  try {
    const blocks = [
      { k: 'img', src: `${s.base}/${OK_ID}?e=1&s=x`, w: 200, h: 150 },
      { k: 'img', src: `${s.base}/${MISSING_ID}?e=1&s=x`, w: 200, h: 150 },
    ];
    const pictures = await __forTests.loadPictures(blocks, 'token', 'insp-42');
    assert.deepEqual(warnings, [`[report] photograph ${MISSING_ID} is missing (404) in inspection insp-42; it prints as "Photograph unavailable".`]);
    const xml = documentXml(await __forTests.write(blocks, pictures));
    assert.equal((xml.match(/Photograph unavailable/g) ?? []).length, 1);
    assert.equal((xml.match(/<pic:pic\b/g) ?? []).length, 1, 'the photo that is there is still printed');
    assert.ok(!xml.includes('photograph not available'));
    // The box has the photo's size (200 x 150 px -> 3000 x 2250 twips) and the PDF's colours.
    assert.match(xml, /w:w="3000"/);
    assert.match(xml, /w:val="2250" w:hRule="exact"|w:hRule="exact" w:val="2250"/);
    assert.match(xml, /w:fill="FBF3E3"/);
  } finally { s.close(); }
});

test('Word: a refused photograph link (403) still stops the Word file', async (t) => {
  const { __forTests } = await import('./reportDocx');
  const s = await server();
  t.mock.method(console, 'warn', () => undefined);
  try {
    await assert.rejects(
      __forTests.loadPictures([{ k: 'img', src: `${s.base}/${REFUSED_ID}?e=1&s=x`, w: 10, h: 10 }], 'token', 'insp-42'),
      (e: unknown) => (e as { code?: string }).code === 'REPORT_PHOTOS_FAILED' && String((e as Error).message).includes(REFUSED_ID),
    );
  } finally { s.close(); }
});

/** Each part of a .docx (a zip) with how it is stored: 0 as it is, 8 compressed. */
function zipEntries(docx: Buffer): { name: string; method: number }[] {
  const out: { name: string; method: number }[] = [];
  for (let i = 0; i < docx.length - 30; i++) {
    if (docx.readUInt32LE(i) !== 0x04034b50) continue;
    const nameLen = docx.readUInt16LE(i + 26);
    out.push({ name: docx.toString('utf8', i + 30, i + 30 + nameLen), method: docx.readUInt16LE(i + 8) });
  }
  return out;
}

test('Word: the photographs are stored in the file as they are (they are compressed already), the text is still compressed, and it opens as the same file', async () => {
  const { packDocx } = await import('./reportDocx');
  const { Document, ImageRun, Packer, Paragraph, TextRun } = await import('docx');
  const JSZip = (await import('jszip')).default;
  const make = () => new Document({ sections: [{ children: [
    new Paragraph({ children: [new TextRun('Front fence photographs, see Photographs 1 to 2. '.repeat(40))] }),
    new Paragraph({ children: [new ImageRun({ type: 'png', data: PNG, transformation: { width: 20, height: 20 } })] }),
  ] }] });
  const file = await packDocx(make());
  const parts = zipEntries(file);
  const media = parts.filter((e) => e.name.startsWith('word/media/') && !e.name.endsWith('/'));
  assert.equal(media.length, 1);
  assert.equal(media[0]!.method, 0, 'the photograph is stored as it is');
  assert.equal(parts.find((e) => e.name === 'word/document.xml')?.method, 8, 'the text is compressed');
  assert.match(documentXml(file), /Front fence photographs, see Photographs 1 to 2\./);
  // A zip that reads back with every part the library's own packing has, and the photograph byte for byte.
  const ours = await JSZip.loadAsync(file);
  const theirs = await JSZip.loadAsync(await Packer.toBuffer(make()));
  const names = (z: typeof ours) => Object.keys(z.files).filter((n) => !n.startsWith('word/media/')).sort();
  assert.deepEqual(names(ours), names(theirs));
  assert.deepEqual(await ours.file(media[0]!.name)!.async('nodebuffer'), PNG);
  // The same document, apart from the picture number the library counts up across every file it makes in a process.
  const xml = async (z: typeof ours) => (await z.file('word/document.xml')!.async('string')).replace(/<wp:docPr id="\d+"/g, '<wp:docPr id="n"');
  assert.equal(await xml(ours), await xml(theirs));
});

test('Word: if the library is ever packed differently (no compiler where it is expected), the file is packed by the library itself, as before', async () => {
  const { packDocx, DocxMedia } = await import('./reportDocx');
  const { Document, Paragraph } = await docxOfTheBuild();
  await withoutCompiler(async () => {
    assert.equal(new DocxMedia().swap, false, 'the compiler is really out of reach of the Word build');
    const file = await packDocx(new Document({ sections: [{ children: [new Paragraph('Still a Word file')] }] }));
    assert.match(documentXml(file), /Still a Word file/);
  });
});

// ---- the photographs handed to the library as stand-ins (DocxMedia) ------------------------------------------------------------

/** A JPEG-looking photo of `size` bytes (the Word build only reads its first bytes to know the kind). */
function jpeg(size: number, seed: number): Buffer {
  const b = Buffer.alloc(size);
  for (let i = 0; i < size; i++) b[i] = (i * 31 + seed * 97 + (i >> 7)) & 0xff;
  b[0] = 0xff; b[1] = 0xd8;
  return b;
}

/** Every picture of a Word file, in the order the document shows them: its bytes, its part's kind and its size on the page. */
async function picturesInOrder(file: Buffer): Promise<{ bytes: Buffer; ext: string; cx: string; cy: string }[]> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(file);
  const xml = await zip.file('word/document.xml')!.async('string');
  const rels = await zip.file('word/_rels/document.xml.rels')!.async('string');
  const target = new Map([...rels.matchAll(/Id="([^"]+)"[^>]*Target="([^"]+)"|Target="([^"]+)"[^>]*Id="([^"]+)"/g)].map((m) => [m[1] ?? m[4]!, m[2] ?? m[3]!]));
  const out: { bytes: Buffer; ext: string; cx: string; cy: string }[] = [];
  for (const m of xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>[\s\S]*?r:embed="([^"]+)"/g)) {
    const path = `word/${target.get(m[3]!)}`;
    out.push({ bytes: await zip.file(path)!.async('nodebuffer'), ext: path.slice(path.lastIndexOf('.') + 1), cx: m[1]!, cy: m[2]! });
  }
  return out;
}

/** The file with each picture's part name, relationship and picture number made the same, to compare two files' structure. */
async function shape(file: Buffer): Promise<{ parts: string[]; xml: string; rels: string; types: string }> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(file);
  const media = Object.keys(zip.files).filter((n) => n.startsWith('word/media/') && !n.endsWith('/'));
  const plain = (s: string) => media.reduce((t, n, i) => t.split(n.slice('word/'.length)).join(`media/picture${i}`), s).replace(/<wp:docPr id="\d+"/g, '<wp:docPr id="n"');
  return {
    parts: Object.keys(zip.files).map((n) => (n.startsWith('word/media/') ? 'word/media/*' : n)),
    xml: plain(await zip.file('word/document.xml')!.async('string')),
    rels: plain(await zip.file('word/_rels/document.xml.rels')!.async('string')),
    types: await zip.file('[Content_Types].xml')!.async('string'),
  };
}

const PHOTO_BLOCKS = (n: number) => {
  const pictures = new Map<string, unknown>();
  const blocks: unknown[] = [];
  const add = (src: string, data: Buffer, kind: 'jpg' | 'png', w: number, h: number) => {
    pictures.set(src, { data, kind });
    blocks.push({ k: 'para', runs: [{ t: `Photograph ${blocks.length + 1}` }], align: 'left', bg: null, box: null, before: 0, after: 0, indent: 0 });
    blocks.push({ k: 'img', src, w, h });
  };
  for (let i = 0; i < n; i++) add(`https://x.test/api/v1/media/${i}`, jpeg(4000 + i * 13, i), 'jpg', 200 + i, 150 + (i % 5));
  add('https://x.test/api/v1/media/png', PNG, 'png', 40, 40);
  // The same photograph twice, at two sizes, inside a table too.
  blocks.push({ k: 'img', src: 'https://x.test/api/v1/media/0', w: 90, h: 60 });
  blocks.push({ k: 'table', width: 600, rows: [{ border: null, cells: [{ w: 300, bg: null, blocks: [{ k: 'img', src: 'https://x.test/api/v1/media/3', w: 280, h: 210 }] }, { w: 300, bg: null, blocks: [{ k: 'para', runs: [{ t: 'Rear left' }], align: 'left', bg: null, box: null, before: 0, after: 0, indent: 0 }] }] }] });
  return { blocks, pictures };
};

test('Word: photographs given as stand-ins come out as the same pictures, in the same order and sizes, in a file of the same structure as before', async () => {
  const { __forTests, DocxMedia } = await import('./reportDocx');
  const { blocks, pictures } = PHOTO_BLOCKS(12);
  const media = new DocxMedia();
  assert.equal(media.swap, true, 'the library compiler is there, so the stand-ins are used');
  const fast = await __forTests.write(blocks, pictures, media);
  const before = await __forTests.write(blocks, pictures, new DocxMedia(false)); // the photos given to the library as they are
  const got = await picturesInOrder(fast);
  const want = await picturesInOrder(before);
  assert.equal(got.length, 15);
  assert.deepEqual(got.map((p) => [p.ext, p.cx, p.cy, p.bytes.length]), want.map((p) => [p.ext, p.cx, p.cy, p.bytes.length]));
  got.forEach((p, i) => assert.ok(p.bytes.equals(want[i]!.bytes), `picture ${i + 1} is the photograph itself`));
  assert.deepEqual(await shape(fast), await shape(before));
  // Stored as they are, never compressed again; and no stand-in left anywhere.
  const media_ = zipEntries(fast).filter((e) => e.name.startsWith('word/media/') && !e.name.endsWith('/'));
  assert.ok(media_.length && media_.every((e) => e.method === 0));
  for (const p of got) assert.ok(!(p.bytes.length === 40 && /^[0-9a-f]{40}$/.test(p.bytes.toString('latin1'))));
});

test('Word: the same photograph shown twice is stored once and shown twice; a PNG stays a PNG and a JPEG a JPEG', async () => {
  const { __forTests } = await import('./reportDocx');
  const { blocks, pictures } = PHOTO_BLOCKS(4);
  const file = await __forTests.write(blocks, pictures);
  const parts = zipEntries(file).filter((e) => e.name.startsWith('word/media/') && !e.name.endsWith('/')).map((e) => e.name);
  assert.equal(parts.length, 5, '4 JPEGs and 1 PNG, each once');
  assert.equal(parts.filter((n) => n.endsWith('.png')).length, 1);
  assert.equal(parts.filter((n) => n.endsWith('.jpg')).length, 4);
  const shown = await picturesInOrder(file);
  assert.equal(shown.length, 7);
  assert.ok(shown[5]!.bytes.equals(shown[0]!.bytes) && shown[5]!.cx !== shown[0]!.cx, 'photo 1 again, smaller');
  assert.ok(shown[6]!.bytes.equals(shown[3]!.bytes), 'photo 4 again, in the table');
  assert.ok(shown[4]!.bytes.equals(PNG) && shown[4]!.ext === 'png');
  const JSZip = (await import('jszip')).default;
  const types = await (await JSZip.loadAsync(file)).file('[Content_Types].xml')!.async('string');
  assert.match(types, /ContentType="image\/png" Extension="png"/);
  assert.match(types, /ContentType="image\/jpeg" Extension="jpg"/);
});

test('Word: a stand-in with no photograph to put in its place fails the file, and so does a photograph that found no place', async () => {
  const { packDocx, DocxMedia } = await import('./reportDocx');
  const { Document, ImageRun, Paragraph } = await import('docx');
  const { createHash } = await import('node:crypto');
  const photo = jpeg(3000, 1);
  // A picture whose bytes are a stand-in no DocxMedia knows of.
  const stray = Buffer.from(createHash('sha1').update(photo).digest('hex'), 'latin1');
  const one = (data: Buffer) => new Document({ sections: [{ children: [new Paragraph({ children: [new ImageRun({ type: 'jpg', data, transformation: { width: 20, height: 20 } })] })] }] });
  await assert.rejects(packDocx(one(stray), new DocxMedia()), /has no photograph to put in its place/);
  // A photograph given to the media but never put in the document.
  const media = new DocxMedia();
  const standIn = media.data(photo, 'jpg');
  media.data(jpeg(3000, 2), 'jpg');
  await assert.rejects(packDocx(one(standIn), media), /1 photograph\(s\) did not find their place/);
});

test('Word: with no library compiler (the library packs the file itself) the real photographs go in, never stand-ins', async () => {
  const { __forTests, packDocx, DocxMedia } = await import('./reportDocx');
  const { Document, ImageRun, Paragraph } = await docxOfTheBuild();
  const { blocks, pictures } = PHOTO_BLOCKS(4);
  const expected = await picturesInOrder(await __forTests.write(blocks, pictures, new DocxMedia(false)));
  const swapping = new DocxMedia(); // made while the compiler was there
  const standIn = swapping.data(jpeg(3000, 5), 'jpg');
  await withoutCompiler(async () => {
    const media = new DocxMedia();
    assert.equal(media.swap, false);
    const file = await __forTests.write(blocks, pictures, media);
    const got = await picturesInOrder(file);
    assert.equal(got.length, 7);
    assert.equal(expected.length, 7);
    got.forEach((p, i) => assert.ok(p.bytes.equals(expected[i]!.bytes), `picture ${i + 1} is the photograph itself`));
    // Stand-ins made before the compiler went: refused rather than written as they are.
    await assert.rejects(packDocx(new Document({ sections: [{ children: [new Paragraph({ children: [new ImageRun({ type: 'jpg', data: standIn, transformation: { width: 20, height: 20 } })] })] }] }), swapping), /cannot be packed here/);
  });
});
