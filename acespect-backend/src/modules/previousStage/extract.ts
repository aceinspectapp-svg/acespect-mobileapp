import { randomUUID } from 'crypto';
import { textOf, type Block, type Run } from './blocks';
import { dateOnly, isStandardNote, isStillOpen, photoRefsIn, stageName, withoutInstructions } from './rules';
import type { PrevItem, PrevPhoto, PrevSource } from './types';

/**
 * Reads a construction stage report (office template or the app's own, Word or PDF -- see readDocx / readPdf) into what the next stage's
 * inspector rechecks. No AI: it goes by the report's own headings, the same in both layouts:
 *
 *   IDENTIFIED DEFECTS REQUIRING ATTENTION  -> the defects: each numbered paragraph is one, under the location / area line printed above
 *                                              it; the photos printed after it are its photos. "Severity: …" lines and photo captions are
 *                                              left out.
 *   NOTES                                   -> the notes, one per paragraph / bullet; standard wording (rules.ts) is left out.
 *   Items identified at previous inspection -> the items the report carried from the stage before: original wording + its update in bold.
 *   Notes from / at previous inspection        Only those whose update shows they are still open are kept (rules.ts isStillOpen).
 *   Client queries / concerns, Previous Defects (the app's old table), the photographs pages -> skipped.
 *   REFERENCES AND GUIDE …, the conditions / terms -> the end.
 *
 * The cover gives the report's reference, stage, date and address.
 */

export type StorePhoto = (jpeg: Buffer) => Promise<PrevPhoto>;

export interface Extracted {
  source: PrevSource;
  defects: PrevItem[];
  notes: PrevItem[];
  /** Carried items left out because their update closed them ("Checked and okay."): counted for the office's information. */
  closedCarried: number;
  /** Standard notes left out. */
  standardNotes: number;
  photoCount: number;
}

type Part = 'cover' | 'defects' | 'notes' | 'carriedItems' | 'carriedNotes' | 'skip' | 'end';

const HEADINGS: { re: RegExp; part: Part }[] = [
  { re: /^identified defects(?: requiring attention)?$/, part: 'defects' },
  { re: /^items identified at (?:the )?previous (?:stage )?inspections?$/, part: 'carriedItems' },
  { re: /^(?:defects|items) (?:from|at) (?:the )?previous (?:stage )?inspections?$/, part: 'carriedItems' },
  { re: /^notes (?:from|at) (?:the )?previous (?:stage )?inspections?$/, part: 'carriedNotes' },
  { re: /^notes$/, part: 'notes' },
  { re: /^(?:client queries|client concerns|client requests|client list of issues|client issues|previous defects|photographs?|general photographs.*|summary.*)$/, part: 'skip' },
  { re: /^(?:references and guide.*|references|guide to standards and tolerances.*|standards and tolerances.*|conditions.*|terms and conditions.*|agreement.*|scope.*)$/, part: 'end' },
];

/** A heading's own words: "NOTES (Admin do not …)" -> "notes", "CLIENT QUERIES;" -> "client queries". */
const headingKey = (text: string): string =>
  withoutInstructions(text).replace(/\(.*?\)/g, ' ').replace(/[↑].*$/, '').replace(/[;:.]+\s*$/, '').replace(/\s+/g, ' ').trim().toLowerCase();

const COVER: { re: RegExp; key: keyof PrevSource | 'jobNo' }[] = [
  { re: /^our ?reference$/, key: 'ref' },
  { re: /^(?:job ?no\.?|job ?number|report ?no\.?|reference)$/, key: 'jobNo' },
  { re: /^property(?: ?address)?$/, key: 'address' },
  { re: /^inspection ?date$/, key: 'dateText' },
  { re: /^stage$/, key: 'stage' },
  { re: /^client$/, key: 'client' },
];

/** Lines that are part of a defect's print but not its wording. */
const NOT_WORDING = /^(?:severity\s*:.*|category\s*:.*|photo(?:graph)?s?\s*:?\s*\d[\d\s,to&and–-]*|(?:photo\s+\d+\s*)+|↑?\s*back to summary.*|page \d+ of \d+)$/i;
/** A carried section's first line: "Houspect Report V230412 Slab Down, dated 19 October 2026. Updates in bold." */
const SOURCE_LINE = /\bdated\b.*\d{4}|updates? (?:are )?in bold|^houspect report\b/i;

const tidy = (s: string): string => s.replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim();

export async function extractReport(blocks: Block[], footer: string, storePhoto: StorePhoto): Promise<Extracted> {
  const source: PrevSource = {};
  let jobNo: string | undefined;
  const defects: PrevItem[] = [];
  const notes: PrevItem[] = [];
  let closedCarried = 0;
  let standardNotes = 0;
  let photoCount = 0;

  let part: Part = 'cover';
  let location: string | undefined;
  let area: string | undefined;
  let item: PrevItem | null = null;
  let carried: { kind: 'defect' | 'note'; runs: Run[]; no?: string } | null = null;
  /** A paragraph held only a list marker: the next paragraph is a new item (with this number, if it was one). */
  let marked: { no?: string } | null = null;

  const finishCarried = () => {
    if (!carried) return;
    const { original, update } = splitUpdate(carried.runs);
    carried.runs = [];
    if (!original) { carried = null; return; }
    if (!isStillOpen(update)) { closedCarried++; carried = null; item = null; return; }
    item = { id: randomUUID(), kind: carried.kind, from: 'carried', ...(carried.no ? { originalNo: carried.no } : {}), text: original, ...(update ? { priorUpdate: update } : {}), photoRefs: photoRefsIn(original), photos: [] };
    (carried.kind === 'defect' ? defects : notes).push(item);
    carried = null;
  };

  for (const b of blocks) {
    if (part === 'end') break;
    if (b.k === 'img') {
      // A photo belongs to the defect / item printed above it; anything else (the cover, checklists) is not wanted.
      if (item && (part === 'defects' || part === 'carriedItems' || part === 'carriedNotes' || part === 'notes')) {
        finishCarried();
        if (!item) continue;
        item.photos.push(await storePhoto(b.jpeg));
        photoCount++;
      }
      continue;
    }
    const raw = textOf(b);
    const text = tidy(withoutInstructions(raw.replace(/\t+/g, '\t')));
    if (!text && !b.list) continue;

    const key = headingKey(raw);
    const heading = !b.list && HEADINGS.find((h) => h.re.test(key));
    if (heading) {
      finishCarried();
      part = heading.part;
      item = null;
      marked = null;
      location = undefined;
      area = undefined;
      continue;
    }

    if (part === 'cover' || part === 'skip') {
      // Cover lines ("Property<TAB>1 Test Lane", "Our Reference : 234"): wherever they are before the body.
      if (part === 'cover') readCover(raw, source, (v) => { jobNo ??= v; });
      continue;
    }
    if (NOT_WORDING.test(text.replace(/\t/g, ' '))) continue;

    if (part === 'defects') {
      const plain = text.replace(/\t/g, ' ');
      if (b.list?.kind === 'num' || /^\d{1,3}[.)]\s+\S/.test(plain)) {
        const lead = plain.match(/^(\d{1,3})[.)]\s+/);
        const words = lead ? plain.slice(lead[0].length) : plain;
        item = { id: randomUUID(), kind: 'defect', from: 'report', ...(b.list?.label || lead ? { originalNo: b.list?.label ?? lead![1] } : {}), ...(placeOf(area, location) ? { location: placeOf(area, location) } : {}), text: words, photoRefs: photoRefsIn(words), photos: [] };
        defects.push(item);
      } else if (isLocationLine(b, plain)) {
        if (/^(?:external|internal|exterior|interior)(?: areas?)?$/i.test(plain)) { area = cap(plain.toLowerCase()); location = undefined; }
        else location = plain;
        item = null;
      } else if (item) {
        item.text = `${item.text} ${plain}`.trim();
        item.photoRefs = photoRefsIn(item.text);
      } else {
        // A defect the report did not number: one paragraph each.
        item = { id: randomUUID(), kind: 'defect', from: 'report', ...(placeOf(area, location) ? { location: placeOf(area, location) } : {}), text: plain, photoRefs: photoRefsIn(plain), photos: [] };
        defects.push(item);
      }
      continue;
    }

    if (part === 'notes') {
      const plain = text.replace(/\t/g, ' ');
      if (/^common areas$/i.test(plain) || /^(?:inspector|houspect inspector) comments in bold\.?$/i.test(plain)) continue;
      if (isStandardNote(plain)) { standardNotes++; item = null; continue; }
      item = { id: randomUUID(), kind: 'note', from: 'report', text: plain, photoRefs: photoRefsIn(plain), photos: [] };
      notes.push(item);
      continue;
    }

    // Carried items / notes: original wording, then the update in bold -- possibly over more than one paragraph.
    if (SOURCE_LINE.test(text) && !b.list && !carried) continue;
    const kind = part === 'carriedItems' ? 'defect' : 'note';
    // A typed "2." or "•" (not Word's own numbering -- as our app's Word export prints these lists) starts the next item too; a paragraph
    // that is only the marker (the number in a column of its own) starts the item the next paragraph carries on.
    const marker = !b.list ? text.replace(/\s+/g, '').match(/^(?:(\d{1,3})[.)]?|[•●▪◦‣∙·])$/) : null;
    if (marker) { finishCarried(); marked = marker[1] ? { no: marker[1] } : {}; continue; }
    const lead = !b.list ? textOf(b).match(/^\s*(?:(\d{1,3})[.)]|[•●▪◦‣∙·])\s+/) : null;
    if (b.list || lead || marked || !carried) {
      finishCarried();
      const runs = b.runs.map((r) => ({ t: withoutInstructions(r.t.replace(/\t/g, ' ')) ? r.t.replace(/\t/g, ' ') : '', b: r.b }));
      const no = b.list?.label ?? lead?.[1] ?? marked?.no;
      marked = null;
      carried = { kind, runs: lead ? dropLead(runs, lead[0].length) : runs, ...(no ? { no } : {}) };
    } else {
      carried.runs.push({ t: ' ', b: false }, ...b.runs);
    }
  }
  finishCarried();

  // The report's reference: "Our Reference", else the job number the cover or the footer prints.
  if (!source.ref) source.ref = jobNo ?? footer.match(/\bJob\s*No\.?\s*:?\s*([A-Za-z0-9][\w/-]{2,})/i)?.[1];
  if (!source.dateText) source.dateText = dateOnly(footer.match(/\bDate\s*:\s*([^|]+)/i)?.[1]);
  for (const list of [defects, notes]) for (const it of list) { it.text = tidy(it.text); if (it.priorUpdate) it.priorUpdate = tidy(it.priorUpdate); }
  return { source, defects: defects.filter((d) => d.text), notes: notes.filter((n) => n.text), closedCarried, standardNotes, photoCount };
}

/** An item's original wording and its update: the bold text after the last plain-text run. A wholly bold item has no separate update. */
export function splitUpdate(runs: Run[]): { original: string; update: string } {
  const cleaned = runs.map((r) => ({ t: r.t, b: r.b })).filter((r) => r.t);
  let lastPlain = -1;
  cleaned.forEach((r, i) => { if (!r.b && r.t.trim()) lastPlain = i; });
  if (lastPlain < 0) return { original: tidy(withoutInstructions(cleaned.map((r) => r.t).join(''))), update: '' };
  const original = tidy(withoutInstructions(cleaned.slice(0, lastPlain + 1).map((r) => r.t).join('')));
  const update = tidy(withoutInstructions(cleaned.slice(lastPlain + 1).map((r) => r.t).join('')));
  return { original, update };
}

/** The cover's labels, letter by letter (the app's cover prints them letter-spaced: "S TA G E"). */
const COVER_LEADS: { re: RegExp; key: keyof PrevSource | 'jobNo' }[] = [
  ['our reference', 'ref'], ['job no', 'jobNo'], ['property', 'address'], ['inspection date', 'dateText'], ['stage', 'stage'], ['client', 'client'],
].map(([label, key]) => ({ re: new RegExp(`^\\s*${label!.replace(/\s+/g, '').split('').join('\\s*')}\\.?\\s*:?(?:\\t|\\s)+(?!:)(\\S.*)$`, 'i'), key: key as keyof PrevSource | 'jobNo' }));

function readCover(raw: string, source: PrevSource, setJobNo: (v: string) => void): void {
  const set = (key: keyof PrevSource | 'jobNo', value: string) => {
    const v = withoutInstructions(value).replace(/^[:\s]+/, '').trim();
    // The app's cover prints its labels in one row and the values in the next ("CLIENT  OUR REFERENCE"): a label is not a value.
    if (!v || COVER_LEADS.some((c) => c.re.test(`${v} x`)) || COVER.some((c) => c.re.test(v.toLowerCase()))) return;
    if (key === 'jobNo') setJobNo(v);
    else if (key === 'dateText') source.dateText ??= dateOnly(v) ?? v;
    else if (key === 'stage') source.stage ??= stageName(v);
    else source[key] ??= v;
  };
  const cells = raw.split(/\t+|\s+:\s+|\s{3,}/).map((c) => tidy(c)).filter((c) => c && c !== ':');
  if (cells.length >= 2) {
    for (let i = 0; i < cells.length - 1; i++) {
      const label = cells[i]!.replace(/[:\s]+$/, '');
      const letters = label.replace(/\s+/g, '').toLowerCase();
      const field = COVER.find((c) => c.re.test(label.toLowerCase()) || c.re.test(letters));
      if (field) { set(field.key, cells[i + 1]!); i++; }
    }
    return;
  }
  // One line, label then value ("Property 12 Sample Street", "S TA G E Frame"): a PDF joins them.
  const line = tidy(raw);
  for (const c of COVER_LEADS) {
    const m = line.match(c.re);
    if (m) { set(c.key, m[1]!); return; }
  }
}

/** A short line on its own above a defect: its location / area ("Front yard and driveway", "EXTERNAL"). */
function isLocationLine(b: Extract<Block, { k: 'p' }>, plain: string): boolean {
  if (plain.length > 80 || /[.;]$/.test(plain)) return false;
  return b.runs.some((r) => r.b && r.t.trim()) || plain.split(' ').length <= 8;
}

function placeOf(area: string | undefined, location: string | undefined): string | undefined {
  if (area && location) return `${area} — ${location}`;
  return location ?? area;
}

const cap = (s: string): string => (s ? s[0]!.toUpperCase() + s.slice(1) : s);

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
