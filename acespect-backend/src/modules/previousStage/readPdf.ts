import sharp from 'sharp';
import type { Block, Run } from './blocks';

/**
 * A PDF report (one saved from Word, or the app's own) as a plain list of blocks, by layout alone:
 *  - text is read line by line with its fonts, so bold is kept run by run; a wide gap inside a line becomes a TAB (a cover line: label, then
 *    value);
 *  - lines closer together than one and a half lines make one paragraph; a line that starts with "1." / "1" (then text) or a bullet starts a
 *    new numbered / bulleted paragraph, and so does a line that starts further left than the paragraph's own text;
 *  - the page header and footer bands are left out of the text, but their words are returned apart (the app's footer says "Job No: …");
 *  - photos are cut out where they are drawn (small images -- the logo, icons -- are left out).
 * A PDF with (almost) no text is a scan: `scanned` is true and nothing else is read.
 */

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJs> | null = null;
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const importEsm = new Function('s', 'return import(s)') as (s: string) => Promise<PdfJs>;
const loadPdfJs = (): Promise<PdfJs> => (pdfjsPromise ??= importEsm('pdfjs-dist/legacy/build/pdf.mjs'));

interface Span { x: number; y: number; w: number; s: string; font: string; size: number }
interface Line { k: 'line'; y: number; x: number; size: number; runs: Run[]; text: string }
interface Img { k: 'img'; objId: string; x: number; y: number; top: number }

const BULLET = /^[•●▪◦‣∙·\-–]\s*/;
const NUMBER = /^(\d{1,3})[.)]?(?:\t|\s+)(?=\S)/;

export async function readPdf(buf: Buffer): Promise<{ blocks: Block[]; footer: string; scanned: boolean }> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const blocks: Block[] = [];
  const footer: string[] = [];
  let letters = 0;
  try {
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
      const page = await doc.getPage(pageNo);
      const [, , , pageH] = page.view as number[];
      const bodyTop = pageH! * 0.93;
      const bodyBottom = pageH! * 0.085;
      const ops = await page.getOperatorList();
      const content = await page.getTextContent();
      const spans: Span[] = [];
      const bands: string[] = [];
      for (const it of content.items) {
        if (!('str' in it) || !it.str) continue;
        const y = it.transform[5] as number;
        letters += it.str.replace(/[^A-Za-z]/g, '').length;
        if (y <= bodyBottom || y >= bodyTop) { bands.push(it.str); continue; }
        spans.push({ x: it.transform[4] as number, y, w: it.width, s: it.str, font: it.fontName, size: Math.abs(it.transform[3] as number) || it.height });
      }
      footer.push(bands.join(' '));
      const fontBold = new Map<string, boolean>();
      for (const font of new Set(spans.map((s) => s.font))) {
        const obj = await pdfObject<{ name?: string; bold?: boolean; black?: boolean }>(page.commonObjs, font);
        fontBold.set(font, !!obj?.bold || !!obj?.black || /bold|black|heavy|semibold|demi/i.test(obj?.name ?? ''));
      }
      const items: (Line | Img)[] = linesOf(spans, fontBold);
      // Photos and where they are drawn.
      let ctm = [1, 0, 0, 1, 0, 0];
      const stack: number[][] = [];
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i];
        const args = ops.argsArray[i] as unknown[];
        if (fn === pdfjs.OPS.save) stack.push(ctm);
        else if (fn === pdfjs.OPS.restore) ctm = stack.pop() ?? ctm;
        else if (fn === pdfjs.OPS.transform) ctm = mul(args as number[], ctm);
        else if (fn === pdfjs.OPS.paintImageXObject) {
          const w = Math.abs(ctm[0]!);
          const h = Math.abs(ctm[3]!);
          const y = ctm[3]! < 0 ? ctm[5]! + ctm[3]! : ctm[5]!;
          if (w < 90 || h < 60 || y < bodyBottom - 5 || y + h > bodyTop + 5) continue;
          items.push({ k: 'img', objId: String(args[0]), x: ctm[4]!, y, top: y + h });
        }
      }
      // Reading order: top to bottom, then left to right (photos sit in rows of two).
      items.sort((a, b) => Math.round(topOf(b) / 4) - Math.round(topOf(a) / 4) || a.x - b.x);
      let para: ParaState | null = null;
      const flush = () => {
        if (para && para.runs.some((r) => r.t.trim())) blocks.push({ k: 'p', runs: para.runs, ...(para.list ? { list: para.list } : {}) });
        para = null;
      };
      for (const it of items) {
        if (it.k === 'img') {
          flush();
          const jpeg = await imageToJpeg(page as unknown as { objs: PdfObjs; commonObjs: PdfObjs }, it.objId);
          if (jpeg) blocks.push({ k: 'img', jpeg });
          continue;
        }
        let runs = it.runs;
        let list: ListMark | undefined;
        const bullet = it.text.match(BULLET);
        const num = it.text.match(NUMBER);
        if (bullet && it.text.length > bullet[0].length) { list = { kind: 'bullet' }; runs = dropLead(runs, bullet[0].length); }
        else if (num) { list = { kind: 'num', label: num[1] }; runs = dropLead(runs, num[0].length); }
        const p: ParaState | null = para;
        if (p && !list && joins(p, it)) {
          const last = p.runs[p.runs.length - 1];
          appendRuns(p.runs, [{ t: last && /-$/.test(last.t) ? '' : ' ', b: last?.b ?? false }, ...runs]);
          p.lastY = it.y;
        } else {
          flush();
          para = { runs: runs.map((r) => ({ ...r })), ...(list ? { list } : {}), lastY: it.y, size: it.size, x: list ? it.x + 8 : it.x };
        }
      }
      flush();
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return { blocks, footer: footer.join(' '), scanned: letters < Math.max(200, doc.numPages * 40) };
}

type ListMark = { kind: 'num' | 'bullet'; label?: string };
interface ParaState { runs: Run[]; list?: ListMark; lastY: number; size: number; x: number }

/** Does the line carry on the paragraph above (close enough, not further left, not a heading or a cover line)? */
function joins(p: ParaState, it: Line): boolean {
  if (p.lastY - it.y >= Math.max(it.size, p.size) * 1.55 || it.x < p.x - 3) return false;
  if (it.text.includes('\t') || p.runs.some((r) => r.t.includes('\t'))) return false;
  const text = textOfRuns(p.runs).trim();
  // A bold line on its own, with no full stop, is a heading: what follows starts a new paragraph.
  const heading = p.runs.every((r) => r.b || !r.t.trim()) && !/[.:;]$/.test(text) && text.length <= 90;
  return !heading;
}

const topOf = (i: Line | Img): number => (i.k === 'img' ? i.top : i.y + i.size);
const textOfRuns = (runs: Run[]): string => runs.map((r) => r.t).join('');

function appendRuns(into: Run[], more: Run[]): void {
  for (const r of more) {
    if (!r.t) continue;
    const last = into[into.length - 1];
    if (last && last.b === r.b) last.t += r.t;
    else if (last && !r.t.trim()) last.t += r.t;
    else into.push({ ...r });
  }
}

/** The runs without the first `n` characters (a list marker). */
function dropLead(runs: Run[], n: number): Run[] {
  const out: Run[] = [];
  let left = n;
  for (const r of runs) {
    if (left >= r.t.length) { left -= r.t.length; continue; }
    out.push({ t: r.t.slice(left), b: r.b });
    left = 0;
  }
  return out;
}

/** Spans on the same baseline make a line; a gap wider than about three spaces inside it is a TAB (columns). */
function linesOf(spans: Span[], fontBold: Map<string, boolean>): Line[] {
  spans.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: { y: number; spans: Span[] }[] = [];
  for (const s of spans) {
    const row = rows.find((r) => Math.abs(r.y - s.y) < 2);
    if (row) row.spans.push(s);
    else rows.push({ y: s.y, spans: [s] });
  }
  const lines: Line[] = [];
  for (const row of rows) {
    const ordered = row.spans.sort((a, b) => a.x - b.x);
    const runs: Run[] = [];
    let end: number | null = null;
    for (const s of ordered) {
      let piece = s.s;
      if (end !== null) {
        const gap = s.x - end;
        if (gap > s.size * 1.6) piece = `\t${piece.replace(/^\s+/, '')}`;
        else if (gap > 1.2 && !piece.startsWith(' ') && !textOfRuns(runs).endsWith(' ')) piece = ` ${piece}`;
      }
      end = s.x + s.w;
      appendRuns(runs, [{ t: piece, b: !!fontBold.get(s.font) }]);
    }
    const text = textOfRuns(runs).replace(/[ ]+/g, ' ').trim();
    if (!text) continue;
    const first = ordered.find((s) => s.s.trim());
    // A list marker in a column of its own ("1" then a wide gap, as the app's report prints its defects) reads as "1 text".
    const tidy = runs.map((r) => ({ ...r, t: r.t.replace(/[ ]+/g, ' ') }));
    if (tidy[0]) tidy[0].t = tidy[0].t.replace(/^\s+/, '');
    const marker = text.match(/^(\d{1,3}[.)]?|[•●▪◦‣∙])\t/);
    if (marker && tidy[0]) tidy[0].t = tidy[0].t.replace(/^(\S+)\t/, '$1 ');
    lines.push({ k: 'line', y: row.y, x: first?.x ?? 0, size: first?.size ?? 11, runs: tidy, text: textOfRuns(tidy).trim() });
  }
  return lines;
}

const mul = (a: number[], b: number[]): number[] => [
  a[0]! * b[0]! + a[1]! * b[2]!, a[0]! * b[1]! + a[1]! * b[3]!,
  a[2]! * b[0]! + a[3]! * b[2]!, a[2]! * b[1]! + a[3]! * b[3]!,
  a[4]! * b[0]! + a[5]! * b[2]! + b[4]!, a[4]! * b[1]! + a[5]! * b[3]! + b[5]!,
];

interface PdfImage { width: number; height: number; kind?: number; data?: Uint8ClampedArray | Uint8Array }
interface PdfObjs { get: (id: string, cb?: (v: unknown) => void) => unknown; has: (id: string) => boolean }

async function imageToJpeg(page: { objs: PdfObjs; commonObjs: PdfObjs }, objId: string): Promise<Buffer | null> {
  const img = await pdfObject<PdfImage>(objId.startsWith('g_') ? page.commonObjs : page.objs, objId, 20_000);
  if (!img?.data || !img.width || !img.height) return null;
  const channels = img.kind === 3 ? 4 : img.kind === 2 ? 3 : img.data.length / (img.width * img.height);
  if (channels !== 3 && channels !== 4) return null;
  return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength), { raw: { width: img.width, height: img.height, channels } }).jpeg({ quality: 88 }).toBuffer();
}

function pdfObject<T>(objs: PdfObjs, id: string, waitMs = 3000): Promise<T | undefined> {
  return new Promise((resolve) => {
    try {
      if (objs.has(id)) { resolve(objs.get(id) as T); return; }
      const timer = setTimeout(() => resolve(undefined), waitMs);
      objs.get(id, (v) => { clearTimeout(timer); resolve(v as T); });
    } catch {
      resolve(undefined);
    }
  });
}
