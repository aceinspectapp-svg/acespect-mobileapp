import { randomUUID } from 'crypto';
import sharp from 'sharp';
import type { BaselineMeta, BaselineParagraph, BaselineParagraphKind, BaselinePhoto, BaselineSection } from './types';

/**
 * Splits an original Houspect dilapidation report (a PDF made from Word) into sections -> paragraphs -> photos, by layout alone -- no AI:
 *
 *  - a bold ALL CAPS line ("EXTERNAL", "INTERNAL") starts a group;
 *  - any other bold line on its own ("Driveway", "Gym Area 1") starts a section; two bold lines in a row make the first a level
 *    ("Ground Floor" then "Entry & Sitting Area");
 *  - "Front Elevation (south)" and the like (underlined, not bold) start a section under the heading before it ("Main structure");
 *  - a section's first "Please refer to Photographs ..." line is kept apart as its photo line;
 *  - lines closer together than one and a half lines make one paragraph, and the photos printed under a paragraph (up to the next one)
 *    are its photos; a paragraph that runs onto the next page is joined up;
 *  - the page header and footer, and everything from the standard SCOPE / CONDITIONS pages on, are left out;
 *  - when the original is itself a Post Dilapidation Report (the new job is the 3rd inspection), the bold text inside its paragraphs is
 *    that inspection's update: it is kept apart as `priorUpdate`, and a bold line that reads as a sentence is not taken for a heading.
 *
 * The wording is kept exactly as printed. The office checks the result on one screen before it goes to an inspector, so a report laid out
 * a little differently only means a few fixes there.
 */

// pdfjs is an ES module; load it once, lazily (the server is CommonJS).
type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJs> | null = null;
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const importEsm = new Function('s', 'return import(s)') as (s: string) => Promise<PdfJs>;
function loadPdfJs(): Promise<PdfJs> {
  pdfjsPromise ??= importEsm('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjsPromise;
}

export interface SplitCover {
  originalJobNo?: string;
  originalDateText?: string;
  originalDate?: Date;
  originalInspector?: string;
  client?: string;
  address?: string;
  owner?: string;
}

export interface SplitResult {
  cover: SplitCover;
  meta: BaselineMeta;
  sections: BaselineSection[];
  pageCount: number;
  photoCount: number;
}

/** Stores one photo cut out of the PDF (JPEG bytes) and says where it now lives. */
export type StorePhoto = (jpeg: Buffer, page: number) => Promise<Omit<BaselinePhoto, 'page'>>;

interface Seg { text: string; bold: boolean }
interface Line { k: 'line'; y: number; top: number; x: number; text: string; bold: boolean; size: number; segs: Seg[] }
interface Img { k: 'img'; objId: string; x: number; y: number; top: number; w: number; h: number }
type Item = Line | Img;

const ELEVATION = /^(front|left|rear|right|back|side|north|south|east|west)\b[\w\s'-]*\belevation\b/i;
const PHOTO_REFS = /Photo(?:graph)?s?\s+((?:\d{2,4}(?:\s*(?:to|-|–)\s*\d{2,4})?(?:\s*,\s*|\s+and\s+)?)+)/gi;
const NOT_INSPECTED = /could not be (?:inspected|accessed|viewed|seen)|unable to be (?:inspected|accessed|viewed)|prevented access|was not accessible|were not accessible|not accessible at the time|no access (?:was|could)|not inspected/i;
const OVERVIEW = /^(?:satisfactory|fair|poor|good|average)\b[^.]*\bcondition|\b(?:is|are) in (?:a )?(?:satisfactory|fair|poor|good|average)\b[^.]*\bcondition/i;
const OBSCURED = /(sections?\s+(?:were\s+|was\s+)?obscured\s+by\s+[^.]*)\./i;
const STOP_HEADINGS = /^(SCOPE|CONDITIONS FOR THE PROVISION OF THE REPORT|\d+\.\s*PURPOSE OF INSPECTION)$/i;
const COVER_FIELDS: Record<string, keyof SplitCover | keyof BaselineMeta | 'ourReference'> = {
  'client': 'client',
  'your reference': 'yourReference',
  'our reference': 'ourReference',
  'property owner': 'owner',
  'property': 'address',
  'inspection date': 'originalDateText',
  'weather conditions': 'weather',
  'inspector': 'originalInspector',
  'purpose': 'purpose',
};
const COVER_LABEL = new RegExp(`^(${Object.keys(COVER_FIELDS).sort((a, b) => b.length - a.length).join('|')})\\s*:?\\s*(.*)$`, 'i');

/** Photos stored at the same time while the PDF is read. */
const PHOTOS_AT_ONCE = 4;

/** Runs at most `n` tasks at once: `add` waits only while all slots are busy; `finish` waits for the rest and throws the first failure. */
function limiter(n: number) {
  const running = new Set<Promise<void>>();
  let failure: unknown = null;
  return {
    async add(task: () => Promise<void>): Promise<void> {
      if (failure) throw failure;
      while (running.size >= n) await Promise.race(running);
      if (failure) throw failure;
      const p: Promise<void> = task().catch((e) => { failure ??= e; }).finally(() => running.delete(p));
      running.add(p);
    },
    async finish(): Promise<void> {
      await Promise.all(running);
      if (failure) throw failure;
    },
  };
}

const tidy = (s: string): string => s.replace(/\s+/g, ' ').trim();
const isCaps = (s: string): boolean => /[A-Z]/.test(s) && s === s.toUpperCase() && s.replace(/[^A-Za-z]/g, '').length > 3;

export function photoRefsIn(text: string): string[] {
  return [...text.matchAll(PHOTO_REFS)].map((m) => m[1]!.replace(/[\s,.]+$/, '').trim()).filter(Boolean);
}

export function paragraphKind(text: string, first: boolean): BaselineParagraphKind {
  if (NOT_INSPECTED.test(text)) return 'not_inspected';
  return first || OVERVIEW.test(text) ? 'overview' : 'item';
}

/**
 * The first report a post-dilapidation original was compared with, from its scope: "The initial observations in Houspect Report
 * V230412 dated 27 March 2023, are provided ..." -> { jobNo: 'V230412', dateText: '27 March 2023' }.
 */
export function firstReportIn(scope: string | undefined): { jobNo?: string; dateText?: string } | undefined {
  const m = scope?.match(/initial observations in Houspect Report\s*(V[\w-]*\d)?[\s,]*(?:\(|dated|inspection date)?\s*((?:[A-Za-z]+,?\s+)?\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4})?/i);
  if (!m) return undefined;
  return { ...(m[1] ? { jobNo: m[1] } : {}), ...(m[2] ? { dateText: m[2].trim() } : {}) };
}

/** "Tuesday, 30 July 2024" -> that date (midday UTC, so no time zone moves it to another day). */
export function parseReportDate(text: string | undefined): Date | undefined {
  if (!text) return undefined;
  const m = text.match(/(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{4})/);
  if (!m) return undefined;
  const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2]!.slice(0, 3).toLowerCase());
  if (month < 0) return undefined;
  return new Date(Date.UTC(Number(m[3]), month, Number(m[1]), 12));
}

const mul = (a: number[], b: number[]): number[] => [
  a[0]! * b[0]! + a[1]! * b[2]!, a[0]! * b[1]! + a[1]! * b[3]!,
  a[2]! * b[0]! + a[3]! * b[2]!, a[2]! * b[1]! + a[3]! * b[3]!,
  a[4]! * b[0]! + a[5]! * b[2]! + b[4]!, a[4]! * b[1]! + a[5]! * b[3]! + b[5]!,
];

/** Fills in per-section details that depend on all its paragraphs. */
export function finishSection(s: BaselineSection): BaselineSection {
  s.paragraphs.forEach((p, i) => {
    p.text = tidy(p.text);
    if (p.priorUpdate !== undefined) p.priorUpdate = tidy(p.priorUpdate) || undefined;
    // The latest wording decides: "could not be inspected" at the 2nd inspection is what the 3rd inspector has to look at.
    p.kind = paragraphKind(p.priorUpdate || p.text, i === 0);
    p.photoRefs = photoRefsIn(`${p.text} ${p.priorUpdate ?? ''}`);
  });
  s.notInspected = s.paragraphs.length > 0 && s.paragraphs.every((p) => p.kind === 'not_inspected');
  const obscured = s.paragraphs.map((p) => (p.priorUpdate?.match(OBSCURED) ?? p.text.match(OBSCURED))?.[1]).find(Boolean);
  if (obscured) s.obscuredBy = tidy(obscured.replace(/^sections?\s+(?:were\s+|was\s+)?obscured\s+by\s+/i, ''));
  s.pages = [...new Set(s.pages)].sort((a, b) => a - b);
  return s;
}

export async function splitDilapidationPdf(pdf: Buffer, storePhoto: StorePhoto): Promise<SplitResult> {
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({ data: new Uint8Array(pdf), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0 }).promise;
  const cover: SplitCover & { ourReference?: string } = {};
  const meta: BaselineMeta = {};
  const front: Record<string, string> = {};
  const frontBold: Record<string, string> = {};
  // The original is itself a post-dilapidation report (seen on its cover): bold text in the body is its inspection's update.
  let postDilap = false;
  const segsOf = new Map<BaselineParagraph, Seg[]>();
  const sections: BaselineSection[] = [];
  let photoCount = 0;
  const storing = limiter(PHOTOS_AT_ONCE);

  let started = false;
  let done = false;
  let group = '';
  let level: string | undefined;
  let cur: BaselineSection | null = null;
  let para: BaselineParagraph | null = null;
  let lastCover: string | null = null;
  let frontKey: string | null = null;
  // A bold heading just seen, with nothing under it yet: if another bold heading follows, it was a level ("Ground Floor").
  let headingOnly: { title: string } | null = null;

  const newSection = (title: string, page: number, parent?: string): BaselineSection => {
    cur = { id: randomUUID(), group, ...(level ? { level } : {}), ...(parent ? { parent } : {}), title, notInspected: false, photos: [], paragraphs: [], pages: [page] };
    sections.push(cur);
    para = null;
    return cur;
  };

  try {
    for (let pageNo = 1; pageNo <= doc.numPages && !done; pageNo++) {
      const page = await doc.getPage(pageNo);
      const [, , , pageH] = page.view as number[];
      const bodyTop = pageH! * 0.926;
      const bodyBottom = pageH! * 0.107;

      // The operator list first: it is what loads the page's fonts (whose names say which text is bold) and photos.
      const ops = await page.getOperatorList();
      // Text, as lines.
      const content = await page.getTextContent();
      const fontBold = new Map<string, boolean>();
      const spans: { x: number; y: number; w: number; s: string; font: string; size: number }[] = [];
      for (const it of content.items) {
        if (!('str' in it) || !it.str) continue;
        const y = it.transform[5] as number;
        if (y <= bodyBottom || y >= bodyTop) continue;
        spans.push({ x: it.transform[4] as number, y, w: it.width, s: it.str, font: it.fontName, size: Math.abs(it.transform[3] as number) || it.height });
      }
      for (const font of new Set(spans.map((s) => s.font))) {
        const obj = await pdfObject<{ name?: string; bold?: boolean }>(page.commonObjs, font);
        fontBold.set(font, !!obj?.bold || /bold|black|heavy/i.test(obj?.name ?? ''));
      }
      spans.sort((a, b) => b.y - a.y || a.x - b.x);
      const rows: { y: number; spans: typeof spans }[] = [];
      for (const s of spans) {
        const row = rows[rows.length - 1];
        if (row && Math.abs(row.y - s.y) < 2) row.spans.push(s);
        else rows.push({ y: s.y, spans: [s] });
      }
      const items: Item[] = [];
      for (const row of rows) {
        const ordered = row.spans.sort((a, b) => a.x - b.x);
        let text = '';
        let end: number | null = null;
        const segs: Seg[] = [];
        for (const s of ordered) {
          let piece = s.s;
          if (end !== null && s.x - end > 1.2 && !text.endsWith(' ') && !s.s.startsWith(' ')) piece = ` ${piece}`;
          text += piece;
          end = s.x + s.w;
          // Bold or not, run by run (a space takes the run it sits in).
          const bold = !!fontBold.get(s.font);
          const last = segs[segs.length - 1];
          if (last && (last.bold === bold || !s.s.trim())) last.text += piece;
          else segs.push({ text: piece, bold });
        }
        text = tidy(text);
        if (!text) continue;
        const visible = ordered.filter((s) => s.s.trim());
        const size = visible[0]?.size ?? 11;
        items.push({ k: 'line', y: row.y, top: row.y + size, x: visible[0]?.x ?? 0, text, bold: visible.every((s) => fontBold.get(s.font)), size, segs });
      }

      // Photos, with where they are drawn (the page header logo and footer band are left out by position and size).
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
          const x = ctm[4]!;
          const y = ctm[3]! < 0 ? ctm[5]! + ctm[3]! : ctm[5]!;
          if (w < 100 || h < 60 || y < bodyBottom - 5 || y + h > bodyTop + 5) continue;
          items.push({ k: 'img', objId: String(args[0]), x, y, top: y + h, w, h });
        }
      }
      // Reading order: top to bottom, then left to right (photos sit in rows of two).
      items.sort((a, b) => Math.round(b.top / 4) - Math.round(a.top / 4) || a.x - b.x);

      let prev: Item | null = null;
      for (const it of items) {
        if (it.k === 'line') {
          const t = it.text;
          if (!started) {
            if (/^post[\s-]*dilapidation report\b/i.test(t)) postDilap = true;
            if (pageNo === 1) {
              const m = t.match(COVER_LABEL);
              if (m) {
                lastCover = m[1]!.toLowerCase();
                const v = tidy(m[2]!.replace(/^:\s*/, ''));
                setCover(cover, meta, lastCover, v, false);
              } else if (lastCover && it.x > 150 && it.size < 14) setCover(cover, meta, lastCover, t, true);
              continue;
            }
            if (it.bold && /^EXTERNAL$/i.test(t)) { started = true; group = 'EXTERNAL'; prev = it; continue; }
            if (it.bold && isCaps(t)) { frontKey = t; front[t] = ''; continue; }
            if (frontKey) {
              if (postDilap) {
                const plain = it.segs.filter((g) => !g.bold).map((g) => g.text).join(' ');
                const bold = it.segs.filter((g) => g.bold).map((g) => g.text).join(' ');
                front[frontKey] = tidy(`${front[frontKey]} ${plain}`);
                if (bold.trim()) frontBold[frontKey] = tidy(`${frontBold[frontKey] ?? ''} ${bold}`);
              } else front[frontKey] = tidy(`${front[frontKey]} ${t}`);
            }
            continue;
          }
          // In a post-dilapidation original, a bold line that reads as a sentence, or carries on the paragraph above, is an update.
          const continuing = !!para && prev?.k === 'line' && prev.y - it.y < it.size * 1.5;
          const heading = it.bold && (!postDilap || (!continuing && t.length < 70 && !/[.:,;]$/.test(t) && !/^please refer/i.test(t)));
          if (heading && STOP_HEADINGS.test(t)) { done = true; break; }
          if (heading && isCaps(t)) { group = t; level = undefined; para = null; headingOnly = null; cur = null; prev = it; continue; }
          if (heading) {
            const sec = cur as BaselineSection | null;
            if (headingOnly && sec && sec.paragraphs.length === 0 && sec.photos.length === 0 && !sec.photoRef) {
              sections.pop();
              level = headingOnly.title;
            }
            newSection(t, pageNo);
            headingOnly = { title: t };
            prev = it;
            continue;
          }
          headingOnly = null;
          if (ELEVATION.test(t) && t.length < 45) {
            const sec = cur as BaselineSection | null;
            let parent = sec?.parent;
            if (sec && !sec.parent) {
              parent = sec.title;
              if (sec.paragraphs.length === 0 && sec.photos.length === 0 && !sec.photoRef) sections.pop();
            }
            newSection(t, pageNo, parent);
            prev = it;
            continue;
          }
          if (!cur) newSection(group || 'General', pageNo);
          const sec = cur as unknown as BaselineSection;
          if (!sec.pages.includes(pageNo)) sec.pages.push(pageNo);
          if (/^please refer to photo/i.test(t) && !para && sec.paragraphs.length === 0 && !sec.photoRef) {
            sec.photoRef = t;
            prev = it;
            continue;
          }
          const p = para as BaselineParagraph | null;
          const gap = prev && prev.k === 'line' ? prev.y - it.y : Infinity;
          if (p && p.photos.length === 0 && prev?.k === 'line' && gap < it.size * 1.5) { p.text += ` ${t}`; segsOf.get(p)?.push(...it.segs); }
          else if (p && prev === null && p.photos.length === 0 && !/[.:]$/.test(p.text.trim())) { p.text += ` ${t}`; segsOf.get(p)?.push(...it.segs); } // carried on from the last page
          else {
            para = { id: randomUUID(), text: t, kind: 'item', photoRefs: [], photos: [] };
            segsOf.set(para, [...it.segs]);
            sec.paragraphs.push(para);
          }
          prev = it;
        } else {
          if (!started || !cur) continue;
          const sec = cur as BaselineSection;
          if (!sec.pages.includes(pageNo)) sec.pages.push(pageNo);
          const jpeg = await imageToJpeg(page, it.objId);
          if (!jpeg) continue;
          // The photo takes its place now; it is stored alongside the rest of the reading (a few at a time) and filled in when done.
          const photo: BaselinePhoto = { id: '', url: '', page: pageNo };
          const p = para as BaselineParagraph | null;
          if (p) p.photos.push(photo);
          else sec.photos.push(photo);
          photoCount += 1;
          await storing.add(() => storePhoto(jpeg, pageNo).then((stored) => { photo.id = stored.id; photo.url = stored.url; }));
          prev = it;
        }
      }
      page.cleanup();
    }
    await storing.finish();
  } finally {
    await doc.destroy();
  }

  meta.descriptionOverview = front['DESCRIPTION AND OVERVIEW'] || undefined;
  meta.scope = tidy(`${front['SCOPE OF INSPECTION AND COMMENTS'] ?? ''} ${frontBold['SCOPE OF INSPECTION AND COMMENTS'] ?? ''}`) || undefined;
  if (postDilap) {
    meta.firstReport = firstReportIn(meta.scope) ?? {};
    if (frontBold['DESCRIPTION AND OVERVIEW']) meta.descriptionPriorUpdate = frontBold['DESCRIPTION AND OVERVIEW'];
    // Each paragraph: the initial observation (regular) and the 2nd inspection's update (bold), kept apart.
    for (const sec of sections) {
      for (const p of sec.paragraphs) {
        const segs = segsOf.get(p);
        if (!segs?.some((g) => g.bold)) continue;
        p.text = segs.filter((g) => !g.bold).map((g) => g.text).join(' ');
        p.priorUpdate = segs.filter((g) => g.bold).map((g) => g.text).join(' ');
      }
    }
  }
  const quoted = meta.scope?.match(/download of (\d+) photo/i)?.[1];
  if (quoted) meta.totalPhotosQuoted = Number(quoted);
  if (cover.ourReference) cover.originalJobNo = cover.ourReference.split(/\s/)[0];
  delete cover.ourReference;
  cover.originalDate = parseReportDate(cover.originalDateText);

  return { cover, meta, sections: sections.filter((s) => s.paragraphs.length || s.photos.length || s.photoRef).map(finishSection), pageCount: doc.numPages, photoCount };
}

function setCover(cover: SplitCover & { ourReference?: string }, meta: BaselineMeta, label: string, value: string, more: boolean): void {
  const key = COVER_FIELDS[label];
  if (!key || !value) return;
  const target = (['yourReference', 'weather', 'purpose'] as string[]).includes(key) ? (meta as Record<string, string | undefined>) : (cover as Record<string, string | undefined>);
  // Only the first line of the client / owner block is the name ("Attn: ..." and "Via email: ..." follow it).
  if (more && (key === 'client' || key === 'owner')) return;
  target[key] = more ? tidy(`${target[key] ?? ''} ${value}`) : value;
}

interface PdfImage { width: number; height: number; kind?: number; data?: Uint8ClampedArray | Uint8Array; bitmap?: unknown }

/** The photo as JPEG: pdfjs hands back decoded pixels, which are encoded again at high quality. */
async function imageToJpeg(page: { objs: PdfObjs; commonObjs: PdfObjs }, objId: string): Promise<Buffer | null> {
  // An image used on more than one page is kept with the document (its id starts "g_"), not with the page.
  const img = await pdfObject<PdfImage>(objId.startsWith('g_') ? page.commonObjs : page.objs, objId, 20_000);
  if (!img?.data || !img.width || !img.height) return null;
  // kind 1 = 1 bit grey, 2 = RGB, 3 = RGBA
  const channels = img.kind === 3 ? 4 : img.kind === 2 ? 3 : img.data.length / (img.width * img.height);
  if (channels !== 3 && channels !== 4) return null;
  return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength), { raw: { width: img.width, height: img.height, channels } })
    .jpeg({ quality: 90 })
    .toBuffer();
}

interface PdfObjs { get: (id: string, cb?: (v: unknown) => void) => unknown; has: (id: string) => boolean }

/** A font or image pdfjs has loaded for the page; undefined if it never arrives (a font pdfjs could not load must not stall the split). */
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
