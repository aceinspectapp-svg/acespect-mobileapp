import { readFileSync } from 'fs';
import { dirname, join } from 'path';
import { ApiError } from '../utils/ApiError';
import { launchReportBrowser, takeTurn } from './reportPdf';

/**
 * Turns a stored Word (.docx) file into a PDF, for viewing older Final Report Versions read-only (their .docx is never sent to the browser).
 *
 * It uses the report printer's own headless Chrome (launchReportBrowser) and takes a turn in the report printer's queue (takeTurn), so a
 * version being viewed never runs on top of reports beyond REPORT_MAX_CONCURRENT; on top of that only ONE of these renders runs at a time.
 * A blank page is opened on a made-up origin, every request it makes is answered here (nothing reaches the network: a link to an outside
 * image in the Word file is simply not loaded), the docx-preview library (with JSZip) is injected from node_modules, the file is drawn as
 * HTML pages, its images are shrunk (SHRINK_IMAGES_IN_PAGE), and page.pdf() prints it at A4 with backgrounds.
 *
 * This is NOT the report printer (withReportPage): it never checks the report lock, because an inspection with versions is always locked.
 */
export const DOCX_PDF_TIMEOUT_MS = 90_000;
const MAX_WAITING = 6;
const ORIGIN = 'http://docx-render.invalid';

export interface DocxPdfOptions {
  /** A line printed small at the foot of every page (a superseded version); none for the current final. */
  footer?: string | null;
  /** The PDF's title (shown by the browser's PDF viewer). */
  title?: string;
  timeoutMs?: number;
}

let libs: { jszip: string; docxPreview: string } | undefined;
function libraries() {
  libs ??= {
    jszip: readFileSync(require.resolve('jszip/dist/jszip.min.js'), 'utf8'),
    // The package exports only its entry point (dist/docx-preview.js); its browser build sits beside it.
    docxPreview: readFileSync(join(dirname(require.resolve('docx-preview')), 'docx-preview.min.js'), 'utf8'),
  };
  return libs;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** Height kept free at the foot of every printed page for the "Superseded" line, so it never covers the report's own text. */
export const FOOTER_MM = 7;

/**
 * The blank page the file is drawn on: Word's pages one after another, each starting a new printed page. With a footer, each page is laid
 * out FOOTER_MM shorter, and the line is printed in that strip by Chrome's own page footer (footerTemplate), on every printed page.
 */
export function renderPageHtml(footer: string | null | undefined, title = 'Final report'): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>
html, body { margin: 0; padding: 0; background: #fff; }
.docx-wrapper { background: #fff !important; padding: 0 !important; display: block !important; }
.docx-wrapper > section.docx { margin: 0 auto !important; box-shadow: none !important; break-after: page; }
.docx-wrapper > section.docx:last-of-type { break-after: auto; }
${footer ? `.docx-wrapper > section.docx { min-height: ${297 - FOOTER_MM}mm !important; }` : ''}
</style></head><body><div id="doc"></div></body></html>`;
}

/** Chrome's page footer for a superseded version: one small line, centred, in the strip below the page. */
export function footerTemplate(footer: string): string {
  return `<div data-superseded-footer="" style="width:100%;text-align:center;font:7.5pt Arial,Helvetica,sans-serif;color:#7f1d1d;padding-bottom:0;-webkit-print-color-adjust:exact;">${escapeHtml(footer)}</div>`;
}

/** Runs inside the blank page (a string: this backend is compiled without the browser's types). Returns how many Word pages were drawn. */
const DRAW_IN_PAGE = `(async () => {
  const bytes = await (await fetch('/document.docx')).arrayBuffer();
  await window.docx.renderAsync(bytes, document.getElementById('doc'), undefined, {
    inWrapper: true, breakPages: true, ignoreLastRenderedPageBreak: false, experimental: true,
    renderHeaders: true, renderFooters: true, renderFootnotes: true, renderEndnotes: true, renderChanges: false, renderComments: false,
  });
  await Promise.all([...document.images].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
  await document.fonts.ready;
  return document.querySelectorAll('section.docx').length;
})()`;

/** Photos in the PDF: at most this many pixels on the long side, re-encoded as JPEG at this quality. */
export const IMAGE_MAX_PX = 1600;
export const JPEG_QUALITY = 0.8;
/** A PNG under this size (a logo, a signature) is kept exactly as it is. */
export const KEEP_PNG_UNDER_BYTES = 200 * 1024;

/**
 * Runs inside the page after drawing, before page.pdf(): every drawn image is scaled down to IMAGE_MAX_PX on its long side and re-encoded
 * as JPEG (on white, so a transparent PNG doesn't turn black). Small PNGs stay as they are, and an image that would only grow is kept.
 * The image keeps its size on the page (set by the Word file), so the layout doesn't move. Returns counts and bytes before/after.
 */
const SHRINK_IMAGES_IN_PAGE = `(async () => {
  const MAX = ${IMAGE_MAX_PX}, Q = ${JPEG_QUALITY}, KEEP_PNG = ${KEEP_PNG_UNDER_BYTES};
  const r = { shrunk: 0, kept: 0, before: 0, after: 0 };
  for (const img of [...document.images]) {
    try {
      const src = img.currentSrc || img.src;
      const w = img.naturalWidth, h = img.naturalHeight;
      if (!src || !w || !h) continue;
      const blob = await (await fetch(src)).blob();
      r.before += blob.size;
      const scale = Math.min(1, MAX / Math.max(w, h));
      if (blob.type === 'image/png' && blob.size < KEEP_PNG) { r.kept++; r.after += blob.size; continue; }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale));
      canvas.height = Math.max(1, Math.round(h * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const out = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', Q));
      if (!out || (scale === 1 && out.size >= blob.size)) { r.kept++; r.after += blob.size; continue; }
      img.src = URL.createObjectURL(out);
      await img.decode();
      r.shrunk++; r.after += out.size;
    } catch { /* an image that can't be read is printed as drawn */ }
  }
  return r;
})()`;

let chain: Promise<unknown> = Promise.resolve();
let pending = 0;

/** One render at a time: each waits for the one before it (and then for a turn in the report printer's queue). */
export async function renderDocxToPdf(docx: Buffer, opts: DocxPdfOptions = {}): Promise<Buffer> {
  if (pending >= MAX_WAITING) throw new ApiError(503, 'Other versions are being prepared right now. Please try again in a minute.', 'PDF_BUSY');
  pending++;
  const mine = chain.then(() => renderNow(docx, opts));
  chain = mine.catch(() => undefined);
  try {
    return await mine;
  } finally {
    pending--;
  }
}

async function renderNow(docx: Buffer, opts: DocxPdfOptions): Promise<Buffer> {
  const done = await takeTurn();
  const started = Date.now();
  const timeoutMs = opts.timeoutMs ?? DOCX_PDF_TIMEOUT_MS;
  let browser: Awaited<ReturnType<typeof launchReportBrowser>> | undefined;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; void browser?.close().catch(() => undefined); }, timeoutMs);
  try {
    browser = await launchReportBrowser();
    if (timedOut) throw new Error('timed out');
    const page = await browser.newPage();
    const html = renderPageHtml(opts.footer, opts.title);
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = req.url();
      if (url === `${ORIGIN}/`) return void req.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      if (url === `${ORIGIN}/document.docx`) return void req.respond({ status: 200, contentType: 'application/octet-stream', body: docx });
      if (url.startsWith('blob:') || url.startsWith('data:')) return void req.continue();
      return void req.abort('blockedbyclient');
    });
    await page.goto(`${ORIGIN}/`, { waitUntil: 'load', timeout: timeoutMs });
    const { jszip, docxPreview } = libraries();
    await page.addScriptTag({ content: jszip });
    await page.addScriptTag({ content: docxPreview });
    const pages = Number(await page.evaluate(DRAW_IN_PAGE));
    if (!pages) throw new Error('the Word file has no pages to show');
    const img = (await page.evaluate(SHRINK_IMAGES_IN_PAGE)) as { shrunk: number; kept: number; before: number; after: number };
    const pdf = Buffer.from(await page.pdf({
      format: 'A4',
      printBackground: true,
      margin: { top: 0, right: 0, bottom: opts.footer ? `${FOOTER_MM}mm` : 0, left: 0 },
      displayHeaderFooter: !!opts.footer,
      headerTemplate: '<span></span>',
      footerTemplate: opts.footer ? footerTemplate(opts.footer) : '<span></span>',
      timeout: timeoutMs,
    }));
    // eslint-disable-next-line no-console
    console.log(`[report] docx->pdf: ${pages} page(s) in ${((Date.now() - started) / 1000).toFixed(1)}s, ${(docx.length / 1048576).toFixed(1)} MB -> ${(pdf.length / 1048576).toFixed(1)} MB; images: ${img.shrunk} shrunk, ${img.kept} kept, ${(img.before / 1048576).toFixed(1)} -> ${(img.after / 1048576).toFixed(1)} MB`);
    return pdf;
  } catch (e) {
    if (timedOut) {
      console.error(`[report] docx->pdf timed out after ${timeoutMs / 1000}s`);
      throw new ApiError(504, `This version took too long to turn into a PDF (over ${Math.round(timeoutMs / 1000)} seconds). Please try again in a minute.`, 'PDF_TIMEOUT');
    }
    if (e instanceof ApiError) throw e;
    console.error('[report] docx->pdf failed:', e);
    const reason = (e instanceof Error ? e.message : String(e)).split('\n')[0]?.slice(0, 200).trim();
    throw new ApiError(502, `This version could not be turned into a PDF.${reason ? ` Reason: ${reason}` : ''}`, 'PDF_FAILED');
  } finally {
    clearTimeout(timer);
    await browser?.close().catch(() => undefined);
    done();
  }
}
