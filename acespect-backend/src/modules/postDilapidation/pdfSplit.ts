import { randomUUID } from 'crypto';
import sharp from 'sharp';
import { PUBLIC_ASSETS } from './appSections';
import type { BaselineMeta, BaselineParagraph, BaselineParagraphKind, BaselinePhoto, BaselineSection } from './types';
import { givesCondition, namesDefect, onlyPrinted, tagWords } from './words';

/**
 * Splits an original Houspect dilapidation report (a PDF made from Word) into sections -> paragraphs -> photos, by layout alone -- no AI:
 *
 *  - a bold ALL CAPS line ("EXTERNAL", "INTERNAL") starts a group; the first of them is where the findings start. A Public Assets report
 *    has neither: its findings start at its first part ("PART A: FRONTAGE TO PROJECT SITE") or first heading, after the picture of the site,
 *    which is kept (`meta.siteImages`). One inside another ("OFFICES AND STAFF FACILITIES" in INTERNAL) keeps that one as its band;
 *  - any other bold line ("Driveway", "Gym Area 1") starts a section. One with nothing under it is the level of those after it ("Ground
 *    Floor" then "Entry & Sitting Area"). In the Commercial template the floors stand under an area ("Warehouse", its photo line, then
 *    "Ground Floor"): each is a section, that area on that floor (onTheirFloors);
 *  - "Front Elevation (south)" and the like (underlined, not bold) start a section under the heading before it ("Main structure");
 *  - a section's first "Please refer to Photographs ..." line is kept apart as its photo line;
 *  - lines closer together than one and a half lines make one paragraph, and the photos printed under a paragraph (up to the next one)
 *    are its photos; a paragraph that runs onto the next page is joined up;
 *  - the date of the report is the one that stands alone at the top of its first page (the inspection's own date is further down);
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
interface Line { k: 'line'; y: number; top: number; x: number; right: number; text: string; bold: boolean; size: number; segs: Seg[]; heading?: boolean }
/** `mirror`, then `turn` (degrees clockwise): what makes the stored pixels look as they are printed. */
interface Img { k: 'img'; objId: string; x: number; y: number; top: number; w: number; h: number; mirror: boolean; turn: number }
type Item = Line | Img;

/** The two groups other headings in capitals can stand in. */
const BAND = /^(?:EXTERNAL|INTERNAL)$/i;
/** A floor as a heading (the website's fromApp.ts has the same). */
const FLOOR = /^(?:ground|first|second|third|fourth|fifth|\d+(?:st|nd|rd|th)|upper|lower|top) (?:floor|level)$|^(?:level \d+|lower ground(?: floor)?|basement|mezzanine(?: floor| level)?)$/i;
const ELEVATION = /^(front|left|rear|right|back|side|north|south|east|west)\b[\w\s'-]*\belevation\b/i;
const PHOTO_REFS = /Photo(?:graph)?s?\s+((?:\d{2,4}(?:\s*(?:to|-|–)\s*\d{2,4})?(?:\s*,\s*|\s+and\s+)?)+)/gi;
const PHOTO_LINE = /^(?:please )?refer to photo/i;
// "CONDITIONS FOR THE PROVISION OF THE REPORT", and "... AND SCOPE" since the Nov 2026 templates.
const STOP_HEADINGS = /^(?:SCOPE|CONDITIONS FOR THE PROVISION OF THE REPORT\b.*|\d+\.\s*PURPOSE OF INSPECTION)$/i;
/** Where a public assets survey starts and which way it goes: printed again as it is, with nothing to compare. */
const SURVEY_WALK = /^(?:The following observations (?:commenced|proceeded)|The road \/ lane runs)\b/i;
const PART = /^PART [A-Z0-9]{1,2}\b/i;
const MADE_OF = /\b(?:constructed|made|built|consists?|comprises?|comprised) (?:of|from|out of)?/i;
const FRONT_SCOPE = 'SCOPE OF INSPECTION AND COMMENTS';
/** The lines above the picture of the site, under the scope: they are not part of it. */
const SITE_PICTURE = /^(?:Image of\b|Site (?:image|map)\b|(?:Inspector )?mark[\s-]?up (?:of|by)\b|North is approximately\b)/i;
/** A date on a line of its own: "6 August 2024", "Friday, 14 June 2024". */
const DATE_ALONE = /^(?:[A-Za-z]+day,?\s+)?\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+,?\s+\d{4}$/i;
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

/** Tells what a paragraph is by its words (config/post-dilapidation-words.txt). `first`: the first one of its section. */
export function paragraphKind(text: string, first: boolean, words = tagWords()): BaselineParagraphKind {
  const introduction = words.introduction.exec(text)?.[0];
  // An introduction with nothing before it says nothing that could have changed.
  if (SURVEY_WALK.test(text) || introduction === text || onlyPrinted(text, words)) return 'info';
  // One that gives a condition was inspected, even where a part of it was not ("... wear and tear. Cabinet under stairs, not inspected.").
  if (givesCondition(text, words)) return 'overview';
  if (words.notInspected.test(text)) return 'not_inspected';
  if (introduction) return 'overview';
  if (first) {
    // "Cracks to the left hand side fence." is a defect; "The fence is constructed of timber with some gaps." says what the section is about.
    const opening = /^.*?[.!?](?=\s+[A-Z]|$)/.exec(text)?.[0] ?? text;
    return namesDefect(opening, words) && !MADE_OF.test(opening) ? 'item' : 'overview';
  }
  // Whatever is not known to be a general description stays an item, so that no defect is missed.
  // ("There is no front fence, the posts are rotten.": the "no" of the phrase says nothing of the posts.)
  return words.phrase.test(text) && !namesDefect(text.replace(words.phrase, ''), words) ? 'overview' : 'item';
}

/**
 * The first report a post-dilapidation original was compared with, from its scope: "The initial observations in Houspect Report
 * V230412 dated 27 March 2023, are provided ..." -> { jobNo: 'V230412', reportDateText: '27 March 2023' }. Only "inspection date ..." is
 * the day of the inspection (`dateText`), which the 3rd-inspection template asks for.
 */
export function firstReportIn(scope: string | undefined): BaselineMeta['firstReport'] {
  const m = scope?.match(/initial observations in Houspect Report\s*(V?[A-Z-]*\d[\w-]{3,})?[\s,]*(?:\(|dated|(inspection date))?\s*((?:[A-Za-z]+,?\s+)?\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+\s+\d{4}|[A-Za-z]{3,9}\s+\d{4})?/i);
  if (!m) return undefined;
  return { ...(m[1] ? { jobNo: m[1] } : {}), ...(m[3] ? { [m[2] ? 'dateText' : 'reportDateText']: m[3].trim() } : {}) };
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

/**
 * Where a picture is printed, and how it is turned there. A PDF keeps a photo the way it came from the camera and turns it while drawing:
 * one that stands upright on the page is often stored upside down, or lying on its side.
 */
function placed(matrix: number[]): Omit<Img, 'k' | 'objId'> {
  const [a, b, c, d, e, f] = matrix as [number, number, number, number, number, number];
  const y = f + Math.min(0, b) + Math.min(0, d);
  const h = Math.abs(b) + Math.abs(d);
  // To the nearest quarter: a photo put a little askew is kept straight.
  const quarters = Math.round(Math.atan2(b, a) / (Math.PI / 2));
  return { x: e + Math.min(0, a) + Math.min(0, c), y, top: y + h, w: Math.abs(a) + Math.abs(c), h, mirror: a * d < b * c, turn: ((4 - quarters) % 4) * 90 };
}

/** The report was made by this app: reading its PDF would only guess at what the app knows exactly. */
export class MadeByThisApp extends Error {
  constructor() {
    super('This PDF is a report that was made in this app, so it does not have to be read. Delete this inspection, press "New inspection" again and find the prior inspection itself, under "It was done in this app, or uploaded before".');
  }
}

/** The lines that say where a survey starts go with the first heading after them: nobody has to open a section with nothing to answer. */
function withLeadIns(sections: BaselineSection[]): BaselineSection[] {
  return sections.filter((s, i) => {
    const next = sections[i + 1];
    if (!next || next.group !== s.group || s.paragraphs.length === 0 || s.paragraphs.some((p) => !SURVEY_WALK.test(p.text))) return true;
    next.paragraphs.unshift(...s.paragraphs);
    next.photos.unshift(...s.photos);
    next.pages = [...new Set([...s.pages, ...next.pages])];
    return false;
  });
}

/**
 * Fills in per-section details that depend on all its paragraphs. `keepKinds`: the sender knows which paragraphs are general descriptions,
 * defects or only printed (an inspection of the app); only what could not be inspected is then read from the words.
 */
export function finishSection(s: BaselineSection, opts: { keepKinds?: boolean } = {}): BaselineSection {
  // The first paragraph describes the section, unless the section is a list of notes.
  let first = !/^NOTES?$/i.test(s.group);
  s.paragraphs.forEach((p) => {
    p.text = tidy(p.text);
    if (p.priorUpdate !== undefined) p.priorUpdate = tidy(p.priorUpdate) || undefined;
    // The latest wording decides: "could not be inspected" at the 2nd inspection is what the 3rd inspector has to look at. An update like
    // "No visible significant change." does not tell a general description from an item: there the paragraph's own words do.
    const own = paragraphKind(p.text, first);
    const latest = p.priorUpdate ? paragraphKind(p.priorUpdate, first) : own;
    const kind = latest === 'item' && p.text && own !== 'not_inspected' ? own : latest;
    if (!SURVEY_WALK.test(p.text) && !onlyPrinted(p.text, tagWords())) first = false;
    if (!opts.keepKinds || (kind === 'not_inspected' && p.kind !== 'info')) p.kind = kind;
    p.photoRefs = photoRefsIn(`${p.text} ${p.priorUpdate ?? ''}`);
  });
  s.notInspected = s.paragraphs.length > 0 && s.paragraphs.every((p) => p.kind === 'not_inspected');
  s.pages = [...new Set(s.pages)].sort((a, b) => a - b);
  return s;
}

/**
 * `propertyType`: that of the new inspection. A report says itself whether it is about public assets; only one in which nothing was found is
 * read again as what it was chosen to be (an older one, for example, that calls them council assets).
 */
export async function splitDilapidationPdf(pdf: Buffer, storePhoto: StorePhoto, propertyType?: string | null): Promise<SplitResult> {
  const found = await readReport(pdf, storePhoto, false);
  return found.sections.length === 0 && propertyType === PUBLIC_ASSETS ? readReport(pdf, storePhoto, true) : found;
}

async function readReport(pdf: Buffer, storePhoto: StorePhoto, asPublicAssets: boolean): Promise<SplitResult> {
  const tags = tagWords(); // (a mistake in that file is told before any photo is stored)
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
  let band = '';
  let cur: BaselineSection | null = null;
  let para: BaselineParagraph | null = null;
  let lastCover: string | null = null;
  let frontKey: string | null = null;
  // Under the scope, the lines and the picture of the site have started.
  let sitePicture = false;
  /** A Public Assets report, by what its first pages say it is about. */
  const publicAssets = () => asPublicAssets || /\bpublic assets\b/i.test(`${meta.purpose ?? ''} ${front['DESCRIPTION AND OVERVIEW'] ?? ''} ${front[FRONT_SCOPE] ?? ''}`);
  /** Adds words to a heading of the first pages; a new paragraph starts on a line of its own. */
  const addFront = (to: Record<string, string>, key: string, words: string, fresh: boolean) => {
    const said = to[key] ?? '';
    to[key] = said ? `${said}${fresh ? '\n' : ' '}${tidy(words)}` : tidy(words);
  };

  const newSection = (title: string, page: number, parent?: string): BaselineSection => {
    cur = { id: randomUUID(), group, ...(band && band !== group ? { band } : {}), ...(parent ? { parent } : {}), title, notInspected: false, photos: [], paragraphs: [], pages: [page] };
    sections.push(cur);
    para = null;
    return cur;
  };

  try {
    const about = (await doc.getMetadata().catch(() => null))?.info as { Title?: unknown } | undefined;
    if (/^ACE SPECT\b/i.test(String(about?.Title ?? ''))) throw new MadeByThisApp();
    for (let pageNo = 1; pageNo <= doc.numPages && !done; pageNo++) {
      const page = await doc.getPage(pageNo);
      // The page as it is read, measured from its bottom left corner (a page can be stored turned, too).
      const { width: pageW, height: pageH, transform } = page.getViewport({ scale: 1 });
      const toPage = mul(transform, [1, 0, 0, -1, 0, pageH]);
      const bodyTop = pageH * 0.926;
      const bodyBottom = pageH * 0.107;

      // The operator list first: it is what loads the page's fonts (whose names say which text is bold) and photos.
      const ops = await page.getOperatorList();
      // Text, as lines.
      const content = await page.getTextContent();
      const fontBold = new Map<string, boolean>();
      const spans: { x: number; y: number; w: number; s: string; font: string; size: number }[] = [];
      for (const it of content.items) {
        if (!('str' in it) || !it.str) continue;
        const [, , , size, x, y] = mul(it.transform as number[], toPage) as [number, number, number, number, number, number];
        if (y <= bodyBottom || y >= bodyTop) continue;
        spans.push({ x, y, w: it.width, s: it.str, font: it.fontName, size: Math.abs(size) || it.height });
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
        items.push({ k: 'line', y: row.y, top: row.y + size, x: visible[0]?.x ?? 0, right: end ?? 0, text, bold: visible.every((s) => fontBold.get(s.font)), size, segs });
      }

      // Photos, with where they are drawn (the page header logo and footer band are left out by position and size).
      let ctm = toPage;
      const stack: number[][] = [];
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i];
        const args = ops.argsArray[i] as unknown[];
        if (fn === pdfjs.OPS.save) stack.push(ctm);
        else if (fn === pdfjs.OPS.restore || fn === pdfjs.OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
        else if (fn === pdfjs.OPS.transform) ctm = mul(args as number[], ctm);
        else if (fn === pdfjs.OPS.paintFormXObjectBegin) {
          stack.push(ctm);
          if (args[0]) ctm = mul(args[0] as number[], ctm);
        } else if (fn === pdfjs.OPS.paintImageXObject) {
          const at = placed(ctm);
          if (at.w < 100 || at.h < 60 || at.y < bodyBottom - 5 || at.top > bodyTop + 5) continue;
          items.push({ k: 'img', objId: String(args[0]), ...at });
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
              if (!lastCover && DATE_ALONE.test(t) && parseReportDate(t)) { meta.reportDateText = t.replace(/^[A-Za-z]+day,?\s+/i, ''); continue; }
              const m = t.match(COVER_LABEL);
              if (m) {
                lastCover = m[1]!.toLowerCase();
                const v = tidy(m[2]!.replace(/^:\s*/, ''));
                setCover(cover, meta, lastCover, v, false);
              } else if (lastCover && it.x > 150 && it.size < 14) setCover(cover, meta, lastCover, t, true);
              continue;
            }
            // The findings start at EXTERNAL, or at INTERNAL where only the inside was inspected.
            if (it.bold && BAND.test(t)) { started = true; group = band = t.toUpperCase(); prev = it; continue; }
            const carriesOn: boolean = prev ? prev.k === 'line' && prev.y - it.y < it.size * 1.5 : !/[.:]$/.test(front[frontKey ?? ''] ?? '');
            if (frontKey === FRONT_SCOPE && publicAssets()) {
              if (it.bold && PART.test(t)) { started = it.heading = true; group = t.toUpperCase(); prev = it; continue; }
              // Without a part's name: at where the survey starts, or at the first heading. The line itself is read below.
              started = SURVEY_WALK.test(t) || (it.bold && !isCaps(t) && !carriesOn && t.length < 70 && !/[.:,;]$|[.!?]\s/.test(t) && !SITE_PICTURE.test(t));
              if (started) group = 'PUBLIC ASSETS';
            }
            if (!started) {
              if (frontKey === FRONT_SCOPE && SITE_PICTURE.test(t)) sitePicture = true;
              else if (it.bold && isCaps(t)) { frontKey = t; front[t] = ''; sitePicture = false; }
              else if (frontKey && !sitePicture) {
                if (postDilap) {
                  const plain = it.segs.filter((g) => !g.bold).map((g) => g.text).join(' ');
                  const bold = it.segs.filter((g) => g.bold).map((g) => g.text).join(' ');
                  if (plain.trim()) addFront(front, frontKey, plain, !carriesOn);
                  if (bold.trim()) addFront(frontBold, frontKey, bold, false);
                } else addFront(front, frontKey, t, !carriesOn);
              }
              prev = it;
              continue;
            }
          }
          const under = cur as BaselineSection | null;
          if (prev?.k === 'line' && prev.heading && restOfHeading(prev, it, pageW, !under && PART.test(group))) {
            if (under) under.title += ` ${t}`;
            else group += ` ${t.toUpperCase()}`;
            it.heading = true;
            prev = it;
            continue;
          }
          // In a post-dilapidation original, a bold line that reads as a sentence, or carries on the paragraph above, is an update.
          const continuing = !!para && prev?.k === 'line' && prev.y - it.y < it.size * 1.5;
          // Standard wording ("Pool and Spa Safety Disclaimer") is a paragraph of its own, and neither a heading nor an update where it is bold.
          const standard = onlyPrinted(t, tags);
          const heading = it.bold && !PHOTO_LINE.test(t) && !standard && (!postDilap || (!continuing && t.length < 70 && !/[.:,;]$/.test(t)));
          if (heading && STOP_HEADINGS.test(t)) { done = true; break; }
          if (heading) it.heading = true;
          if (heading && (isCaps(t) || PART.test(t) || BAND.test(t))) {
            group = t.toUpperCase();
            if (BAND.test(t)) band = group;
            else if (PART.test(t) || /^NOTES?$/i.test(t)) band = '';
            para = null; cur = null; prev = it;
            continue;
          }
          if (heading) { newSection(t, pageNo); prev = it; continue; }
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
          if (PHOTO_LINE.test(t) && !para && sec.paragraphs.length === 0 && !sec.photoRef) {
            sec.photoRef = t;
            prev = it;
            continue;
          }
          const p = standard ? null : (para as BaselineParagraph | null);
          const gap = prev && prev.k === 'line' ? prev.y - it.y : Infinity;
          if (p && p.photos.length === 0 && prev?.k === 'line' && gap < it.size * 1.5) { p.text += ` ${t}`; segsOf.get(p)?.push(...it.segs); }
          else if (p && prev === null && p.photos.length === 0 && !/[.:]$/.test(p.text.trim())) { p.text += ` ${t}`; segsOf.get(p)?.push(...it.segs); } // carried on from the last page
          else {
            para = { id: randomUUID(), text: t, page: pageNo, kind: 'item', photoRefs: [], photos: [] };
            if (!standard) segsOf.set(para, [...it.segs]);
            sec.paragraphs.push(para);
          }
          prev = it;
        } else {
          // The picture of the site with the inspector's mark-up, which only the Public Assets template prints again.
          const ofSite = !started && sitePicture && publicAssets();
          const sec = cur as BaselineSection | null;
          if (!ofSite && (!started || !sec)) continue;
          if (sec && !sec.pages.includes(pageNo)) sec.pages.push(pageNo);
          const jpeg = await imageToJpeg(page, it);
          if (!jpeg) continue;
          // The photo takes its place now; it is stored alongside the rest of the reading (a few at a time) and filled in when done.
          const photo: BaselinePhoto = { id: '', url: '', page: pageNo };
          const p = para as BaselineParagraph | null;
          if (ofSite) (meta.siteImages ??= []).push(photo);
          else {
            (p ?? sec!).photos.push(photo);
            photoCount += 1;
          }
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
  meta.scope = [front[FRONT_SCOPE], frontBold[FRONT_SCOPE]].filter(Boolean).join('\n') || undefined;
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

  const found = onTheirFloors(sections).filter((s) => s.paragraphs.length || s.photos.length || s.photoRef).map((s) => finishSection(s));
  return { cover, meta, sections: withLeadIns(found), pageCount: doc.numPages, photoCount };
}

/**
 * The rest of a heading that was too long for its line ("PART B: LANEWAY TO SIDE OF PROJECT SITE FROM NO. 14 TO THE CORNER OF / MAIN ROAD"):
 * bold, right under it, its first word did not fit there any more, and it does not look like a heading of its own.
 */
function restOfHeading(above: Line, it: Line, pageW: number, ofPart: boolean): boolean {
  const t = it.text;
  if (!it.bold || above.y - it.y >= it.size * 1.5 || PHOTO_LINE.test(t) || BAND.test(t) || PART.test(t) || STOP_HEADINGS.test(t) || /[.:]$/.test(t)) return false;
  const firstWord = ((it.right - it.x) / t.length) * (t.split(' ')[0]!.length + 1);
  if (above.right + firstWord + it.size * 2 < pageW - it.x) return false; // (the margins are as wide on both sides)
  return isCaps(above.text) ? !/[a-z]/.test(t) : ofPart || /^[a-z\d(&/-]/.test(t);
}

/**
 * Where each section is. A heading with nothing under it only says that of the ones after it: "Ground Floor", "Unit 3". A floor with words
 * of its own is a section ("Basement" of a house). Under an area that has none itself, only its photo line, it is that area on that floor
 * ("Warehouse", then "Ground Floor", then "First Floor": the Commercial template, where the floors stand below and not above).
 */
function onTheirFloors(headings: BaselineSection[]): BaselineSection[] {
  const out: BaselineSection[] = [];
  /** "Unit 3" above its floors, the floor, and "Unit 3" on a floor. */
  let [over, floor, on] = ['', '', ''];
  /** The heading that the floors after it may belong to; `bare`: it is not a section itself. */
  let area: { title: string; bare: boolean; page?: number } | undefined;
  let photoLine: string | undefined;
  headings.forEach((s, i) => {
    if (headings[i - 1]?.group !== s.group) { [over, floor, on] = ['', '', '']; area = photoLine = undefined; }
    const next = headings[i + 1]?.group === s.group ? headings[i + 1] : undefined;
    const bare = (x: BaselineSection) => !x.paragraphs.length && !x.photos.length;
    const nothing = bare(s) && !s.photoRef && !!next;
    const floors = !!next && FLOOR.test(next.title);
    if (FLOOR.test(s.title)) {
      if (nothing) {
        if (!floors) { [over, floor, on] = [area?.bare ? area.title : over, s.title, '']; area = undefined; }
        return;
      }
      if (area) {
        Object.assign(s, { title: area.title, level: s.title, levelBelow: true });
        if (area.page) s.pages.push(area.page);
        area.page = undefined;
      } else {
        if (over) s.level = over;
        [floor, on] = [s.title, ''];
      }
    } else {
      // Not a room that only has photos, before the next floor's heading ("Entry", its photo line, "First Floor", "Bedroom 1").
      const itsFloors = floors && bare(s) && (!floor || !!over) && (!!s.band || (s.title.toUpperCase() !== s.group && !(s.photoRef && bare(next) && !next.photoRef)));
      if (itsFloors) {
        [over, floor, on] = ['', '', ''];
        area = { title: s.title, bare: true, page: s.pages[0] };
        photoLine = s.photoRef;
        return;
      }
      if (nothing) { if (!floors) on = s.title; return; }
      const level = [over, floor, on].filter(Boolean).join(' - ');
      if (level) s.level = level;
      area = s.band && !level ? { title: s.title, bare: false } : undefined;
    }
    if (photoLine) s.photoRef ??= photoLine;
    photoLine = undefined;
    out.push(s);
  });
  return out;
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

/** The photo as JPEG, the way it is printed: pdfjs hands back decoded pixels, which are encoded again at high quality. */
async function imageToJpeg(page: { objs: PdfObjs; commonObjs: PdfObjs }, { objId, mirror, turn }: Img): Promise<Buffer | null> {
  // An image used on more than one page is kept with the document (its id starts "g_"), not with the page.
  const img = await pdfObject<PdfImage>(objId.startsWith('g_') ? page.commonObjs : page.objs, objId, 20_000);
  if (!img?.data || !img.width || !img.height) return null;
  // kind 1 = 1 bit grey, 2 = RGB, 3 = RGBA
  const channels = img.kind === 3 ? 4 : img.kind === 2 ? 3 : img.data.length / (img.width * img.height);
  if (channels !== 3 && channels !== 4) return null;
  return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.byteLength), { raw: { width: img.width, height: img.height, channels } })
    .flip(mirror) // (sharp mirrors before it turns, in whatever order they are asked for)
    .rotate(turn)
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
