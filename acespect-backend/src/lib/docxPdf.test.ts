/**
 * The real render (headless Chrome + docx-preview). Skipped unless DOCX_PDF_RENDER_TEST=1, since it needs a local Chrome (puppeteer's).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

process.env.DATABASE_URL ||= 'postgresql://x:x@localhost:5432/x';
process.env.JWT_ACCESS_SECRET ||= 'x'.repeat(32);
process.env.JWT_REFRESH_SECRET ||= 'y'.repeat(32);
const skip = process.env.DOCX_PDF_RENDER_TEST === '1' ? false : 'set DOCX_PDF_RENDER_TEST=1 to run (needs a local Chrome)';

/** A picture in the Word file: `name` in word/media, shown `cm` wide. */
type Picture = { name: string; bytes: Buffer; widthCm: number; heightCm: number };

const drawing = (p: Picture, i: number) => {
  const cx = Math.round(p.widthCm * 360000), cy = Math.round(p.heightCm * 360000);
  return `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${i + 1}" name="p${i}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${i + 1}" name="p${i}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="img${i}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"/></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
};

async function docx(text: string, pictures: Picture[] = []): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/_rels/document.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${pictures.map((p, i) => `<Relationship Id="img${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${p.name}"/>`).join('')}</Relationships>`);
  for (const p of pictures) zip.file(`word/media/${p.name}`, p.bytes);
  zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p>${pictures.map(drawing).join('')}<w:p><w:r><w:br w:type="page"/><w:t>Page two</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

/** The images Chrome put in the PDF: width, height and encoding of each. */
const pdfImages = (pdf: Buffer) =>
  [...pdf.toString('latin1').matchAll(/<<[^>]*\/Subtype \/Image[^>]*>>/g)].map(([d]) => ({
    width: Number(/\/Width (\d+)/.exec(d)?.[1]),
    height: Number(/\/Height (\d+)/.exec(d)?.[1]),
    jpeg: /\/DCTDecode/.test(d),
  }));

test('a .docx becomes an A4 PDF; one render at a time; a render past its time limit is a clear 504', { skip }, async () => {
  const { renderDocxToPdf } = await import('./docxPdf');
  const [a, b] = await Promise.all([renderDocxToPdf(await docx('Hello'), { footer: 'Superseded version 1' }), renderDocxToPdf(await docx('World'))]);
  for (const pdf of [a!, b!]) {
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 595\.9\d* 841\.9\d*\]/, 'A4');
  }
  await assert.rejects(renderDocxToPdf(await docx('slow'), { timeoutMs: 1 }), (e: { statusCode?: number; code?: string }) => e.statusCode === 504 && e.code === 'PDF_TIMEOUT');
});

test('photos are scaled down to 1600 px and re-encoded as JPEG; a small PNG (a logo) is kept as it is', { skip }, async () => {
  const sharp = (await import('sharp')).default;
  const { renderDocxToPdf, IMAGE_MAX_PX } = await import('./docxPdf');
  // A 4000 x 3000 "photo" of random noise as PNG (several MB, hard to compress), and a 300 x 100 logo.
  const noise = Buffer.alloc(4000 * 3000 * 3);
  for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) >>> 24;
  const photo = await sharp(noise, { raw: { width: 4000, height: 3000, channels: 3 } }).png({ compressionLevel: 1 }).toBuffer();
  const logo = await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 1 } } }).png().toBuffer();
  assert.ok(photo.length > 1024 * 1024 && logo.length < 200 * 1024);
  const file = await docx('Photos', [{ name: 'photo.png', bytes: photo, widthCm: 16, heightCm: 12 }, { name: 'logo.png', bytes: logo, widthCm: 6, heightCm: 2 }]);
  const pdf = await renderDocxToPdf(file);
  const images = pdfImages(pdf);
  assert.ok(images.some((i) => i.width === IMAGE_MAX_PX && i.height === 1200 && i.jpeg), `photo at 1600 x 1200 JPEG: ${JSON.stringify(images)}`);
  assert.ok(images.some((i) => i.width === 300 && i.height === 100 && !i.jpeg), `logo kept at 300 x 100 PNG: ${JSON.stringify(images)}`);
  assert.ok(!images.some((i) => i.width > IMAGE_MAX_PX || i.height > IMAGE_MAX_PX), 'nothing over 1600 px');
  assert.ok(pdf.length < photo.length / 2, `PDF ${pdf.length} bytes vs photo ${photo.length}`);
});
