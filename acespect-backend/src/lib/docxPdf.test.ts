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

async function docx(text: string): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  zip.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file('word/document.xml', `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p><w:p><w:r><w:br w:type="page"/><w:t>Page two</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

test('a .docx becomes an A4 PDF; one render at a time; a render past its time limit is a clear 504', { skip }, async () => {
  const { renderDocxToPdf } = await import('./docxPdf');
  const [a, b] = await Promise.all([renderDocxToPdf(await docx('Hello'), { footer: 'Superseded version 1' }), renderDocxToPdf(await docx('World'))]);
  for (const pdf of [a!, b!]) {
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
    assert.match(pdf.toString('latin1'), /\/MediaBox \[0 0 595\.9\d* 841\.9\d*\]/, 'A4');
  }
  await assert.rejects(renderDocxToPdf(await docx('slow'), { timeoutMs: 1 }), (e: { statusCode?: number; code?: string }) => e.statusCode === 504 && e.code === 'PDF_TIMEOUT');
});
