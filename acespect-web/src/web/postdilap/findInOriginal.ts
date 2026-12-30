import type { BaselineParagraph, BaselinePhoto, BaselineSection } from "../postDilapTypes";
import { photoKey } from "../reportParts";
import { plainText } from "../textEdits";

/**
 * Where a part of a prior report stands in the original, for comparing the two side by side (CompareWithOriginal.tsx).
 *  - An uploaded PDF is opened at a page: the one the part was read from.
 *  - In the report of an inspection done in the app the line itself is found, by its heading, its words and its photos. Nothing is kept with
 *    the parts for it: they are renamed, moved, split and joined on the check page, and it works for reports brought in before.
 */

const pagesOf = (photos: BaselinePhoto[]): number[] => photos.map((p) => p.page).filter((n) => n > 0);

/** The page of the PDF a section, or one of its paragraphs, starts on. Undefined for a part that was added on the check page. */
export function pageOf(section: BaselineSection, paragraphId?: string): number | undefined {
  const photos = [...pagesOf(section.photos), ...section.paragraphs.flatMap((p) => pagesOf(p.photos))];
  const start = section.pages[0] ?? (photos.length ? Math.min(...photos) : undefined);
  const i = section.paragraphs.findIndex((p) => p.id === paragraphId);
  if (i < 0) return start;
  const p = section.paragraphs[i]!;
  if (p.page) return p.page;
  // Read before the page was kept with each paragraph: its words stand above its own photos, and below the photos of the one before it.
  const own = pagesOf(p.photos);
  if (own.length) return Math.min(...own);
  const before = [...pagesOf(section.photos), ...section.paragraphs.slice(0, i).flatMap((q) => pagesOf(q.photos))];
  return before.length ? Math.max(...before) : start;
}

/** A line of text (a heading, a paragraph) or a photo of the report page. */
export interface ReportLine {
  text?: string;
  photo?: string;
}

/** Letters and digits only: "Condition: Good." and "Condition:Good" are the same words. Without "Please refer to Photographs 1 to 3", whose numbers change. */
const norm = (t: string): string => plainText(t).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "").replace(/(?:please)?refertophotographs?(?:\d|to|and)*/g, "");
const wordsOf = (p: BaselineParagraph): string => norm(p.text) || norm(p.priorUpdate ?? "");
/** A photo by its own id: its link can be signed anew, and stand with or without the server's address. */
const photoId = (url: string): string => photoKey(url).replace(/^.*\/media\//, "").toLowerCase();

/** How many letters are enough to know a paragraph by, and how few are not. */
const ENOUGH = 50, FEW = 15;
const first = (words: string): string => words.slice(0, ENOUGH);
// Does this line hold the paragraph? It starts with it (or is the start of it: a line that was joined with the next one); it has it further
// on (split off on the check page); it has its last words (the first ones were corrected).
const starts = (line: string, words: string): boolean => !!words && (line.startsWith(first(words)) || (line.length >= FEW && words.startsWith(line)));
const includes = (line: string, words: string): boolean => words.length >= FEW && line.includes(first(words));
const ends = (line: string, words: string): boolean => words.length > ENOUGH && line.includes(words.slice(-ENOUGH));

type Line = { n: number; text: string; photo?: string };

/** The line a section starts on. -1 when nothing of it is in the report. */
function startOf(lines: Line[], sections: BaselineSection[], s: BaselineSection): number {
  const words = s.paragraphs.map(wordsOf).filter((w) => w.length >= FEW);
  const photos = new Set([...s.photos, ...s.paragraphs.flatMap((p) => p.photos)].map((p) => photoId(p.url)));
  /** Its paragraphs and photos on each line, and how many different ones there are from one line to another. */
  const own = lines.map((l) => (l.photo ? [l.photo].filter((id) => photos.has(id)) : words.filter((w) => starts(l.text, w))));
  const count = (from: number, to?: number): number => new Set(own.slice(from, to).flat()).size;
  const title = norm(s.title);
  const headings = lines.filter((l) => title && l.text === title).map((l) => l.n);
  if (headings.length) {
    // A name can stand there more than once (a bathroom on each floor): the one with the most of this section under it, else in turn.
    const titles = new Set(sections.map((x) => norm(x.title)));
    const found = headings.map((at) => count(at + 1, lines.find((l) => l.n > at && titles.has(l.text))?.n));
    const most = Math.max(...found);
    const turn = sections.slice(0, sections.indexOf(s)).filter((x) => norm(x.title) === title).length;
    return headings[found[turn] === most ? turn : found.indexOf(most)]!;
  }
  // Renamed on the check page, or printed without a heading: where the most of it stands together, and not a line too early.
  let start = -1, most = 1;
  own.forEach((here, n) => {
    const from = here.length ? count(n, n + 3 * (words.length + photos.size)) : 0;
    if (from >= most) [start, most] = [n, from];
  });
  return start;
}

/** The number of the line a section, or one of its paragraphs, starts on in the report page; -1 when it is not there. */
export function lineOf(report: ReportLine[], sections: BaselineSection[], sectionId: string, paragraphId?: string): number {
  const lines = report.map((l, n): Line => ({ n, text: norm(l.text ?? ""), photo: l.photo && photoId(l.photo) }));
  const s = sections.find((x) => x.id === sectionId);
  if (!s) return -1;
  const start = startOf(lines, sections, s);
  const i = s.paragraphs.findIndex((p) => p.id === paragraphId);
  if (i < 0) return start;
  const words = wordsOf(s.paragraphs[i]!);
  // Under its section's heading, down to the next section's. Paragraphs that start alike are taken in turn.
  const next = Math.min(lines.length, ...sections.map((x) => startOf(lines, sections, x)).filter((n) => n > start));
  const under = lines.slice(Math.max(start, 0), next);
  const turn = s.paragraphs.slice(0, i).filter((q) => first(wordsOf(q)) === first(words)).length;
  for (const holds of [starts, includes, ends]) {
    const at = under.filter((l) => holds(l.text, words));
    if (at.length) return (at[turn] ?? at[0]!).n;
  }
  // Else nearest above the heading (where a survey starts, in a Public Assets report); else its photo; else its words further down.
  const photos = new Set(s.paragraphs[i]!.photos.map((x) => photoId(x.url)));
  const said = (l: Line): boolean => starts(l.text, words);
  const elsewhere = lines.slice(0, Math.max(start, 0)).reverse().find(said) ?? lines.find((l) => l.photo && photos.has(l.photo)) ?? lines.slice(next).find(said);
  return elsewhere?.n ?? start;
}
