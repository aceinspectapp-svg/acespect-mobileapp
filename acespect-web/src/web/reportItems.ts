import type { DamageRecord, FormSection } from "./mockData";
import { markedKeys, markedPhotos, PART_RE, photoKey, PHOTOS_RE } from "./reportParts";

/**
 * A section's saved report text, line by line, as the report prints it: which line is a heading, a room, a floor, a defect with its photos,
 * and which is a plain paragraph. Used by the report page (components/ReportSection.tsx) and by a post-dilapidation that takes an
 * inspection of the app as its prior report (postdilap/fromApp.ts), so both read the text the same way. Kept free of React.
 */

// Internal Areas' floor headings (see the report type's wording (src/web/wording/) internal_areas
// composer) are injected as plain uppercase lines within the section's flat
// reportText, not as a separate structured field -- matched here by their
// fixed, known text so they can render as the reference's own tan/khaki
// bar instead of an ordinary paragraph.
const FLOOR_HEADINGS = ["GROUND FLOOR", "FIRST FLOOR", "SECOND FLOOR", "BASEMENT"];
// A floor the inspector named (an apartment's "LEVEL 7", a "THIRD FLOOR"), written the same way.
const FLOOR_LINE_RE = /^(?:LEVEL \d+|[A-Z]+ FLOOR|LOWER GROUND|MEZZANINE)$/;

// Matches the report type's wording (src/web/wording/) `conditionTag()` -- a composer-emitted
// "COND::#hex::Label" paragraph standing in for a structured condition tag,
// since reportText is stored as flat text rather than JSON. Applying the
// report's own New/Satisfactory/Fair/Average/Poor grading inline (not just
// as unused SCOPE-appendix boilerplate) is something neither Houspect
// reference report actually does either -- this is a deliberate improvement.
const CONDITION_TAG_RE = /^COND::(#[0-9a-fA-F]{6})::(.+)$/;

// Matches the report type's wording (src/web/wording/) internal_areas composer -- each room's name
// comes through as its own "ROOMHEAD::Bedroom 4" paragraph so it can render
// as a bold heading (matching the reference report's own per-room style)
// instead of being folded into the sentence itself ("Bedroom 4 is in...").
const ROOM_HEADING_RE = /^ROOMHEAD::(.+)$/;

/** One parsed line of `reportText`, tagged by what it renders as -- built up
 *  before rendering so ReportSection's groupForPagination can see the whole sequence
 *  and decide which runs of items need to stay together across a page break
 *  (see that function for why). */
export type ParsedItem =
  | { kind: "heading"; text: string; slot?: string }
  | { kind: "roomhead"; text: string }
  | { kind: "floorband"; text: string }
  | { kind: "cond"; color: string; label: string }
  | { kind: "defect"; index: number; text: string; line?: number }
  | { kind: "item"; heading: string; text: string; line?: number }
  | { kind: "photos"; keys: string[]; lead?: { text: string; line?: number } }
  | { kind: "bullet"; text: string; line?: number }
  | { kind: "para"; text: string; line?: number };

// Matches the report type's wording (src/web/wording/) damageSentences -- one tagged paragraph per recorded defect, where `index` is that defect's position in the section's damage list, so its own photos can be printed right under its sentence.
const DEFECT_RE = /^DEFECT::(\d+)::([\s\S]*)$/;
// Construction Stage report text: one checklist row (its short name in bold, then its sentence), and a sentence that is printed under the report's Notes.
const ITEM_RE = /^ITEM::(.+?)::(?:(?:ok|progress|defect|note|notcomplete|na)::)?([\s\S]*)$/;
const NOTE_RE = /^NOTE::([\s\S]*)$/;
// One sentence of a list of sentences, printed as a bullet (Pre-Purchase / Apartment: "General Comments", as the template's Notes are).
const BULLET_RE = /^BULLET::([\s\S]*)$/;

/**
 * What a section prints, top to bottom: its own heading (none for ""), then each line of its text. `lines`: its paragraphs, "" for one
 * that is not printed. `headingSlot`: where the reviewer's own heading is kept. `singleStorey`: no "Ground Floor" sub-heading.
 * `inlineRefs`: the Industrial-Commercial template (photo references inside the sentences).
 */
export function parseReportLines(
  lines: string[],
  { heading = "", headingSlot, singleStorey = false, inlineRefs = false }: { heading?: string; headingSlot?: string; singleStorey?: boolean; inlineRefs?: boolean } = {},
): ParsedItem[] {
  // The section's own heading joins the same grouping pass as the parsed
  // paragraphs below (see ReportSection's groupForPagination) so it, too, can't be
  // stranded alone at the bottom of a page.
  const parsedItems: ParsedItem[] = [
    // A report type whose template gives a section no heading of its own (Commercial's Warehouse & Production) names it "".
    ...(heading.trim() ? [{ kind: "heading", text: heading, slot: headingSlot } as const] : []),
    // `line` is the paragraph's place in the SAVED text (click-to-edit saves there), so a paragraph that is not printed keeps its number.
    ...lines.map((p, line) => ({ p, line })).filter(({ p }) => p).map(({ p, line }): ParsedItem => {
      const condMatch = p.match(CONDITION_TAG_RE);
      if (condMatch) return { kind: "cond", color: condMatch[1], label: condMatch[2] };
      // One of the template's headings inside a section's text (a report that does not reorder its parts prints it where it is).
      const partMatch = p.match(PART_RE);
      if (partMatch) return { kind: "heading", text: partMatch[1].trim(), slot: `PART::${partMatch[1].trim()}` };
      const photosMatch = p.match(PHOTOS_RE);
      if (photosMatch) return { kind: "photos", keys: photosMatch[1].split(",").map((k) => k.trim()).filter(Boolean) };
      const roomMatch = p.match(ROOM_HEADING_RE);
      if (roomMatch) return { kind: "roomhead", text: roomMatch[1] };
      const defectMatch = p.match(DEFECT_RE);
      if (defectMatch) return { kind: "defect", index: Number(defectMatch[1]), text: defectMatch[2].trim(), line };
      const itemMatch = p.match(ITEM_RE);
      if (itemMatch) return { kind: "item", heading: itemMatch[1], text: itemMatch[2].trim(), line };
      const bulletMatch = p.match(BULLET_RE);
      if (bulletMatch) return { kind: "bullet", text: bulletMatch[1].trim(), line };
      const noteMatch = p.match(NOTE_RE);
      if (noteMatch) return { kind: "para", text: noteMatch[1].trim(), line };
      if (FLOOR_HEADINGS.includes(p) || FLOOR_LINE_RE.test(p)) return { kind: "floorband", text: p };
      return { kind: "para", text: p, line };
    }),
  ];
  // A heading the same as the one right above it (the template's heading right under the section's own) is printed once. In the
  // Industrial-Commercial template (inline photo references) the same holds for the last heading above, with text in between: two
  // structures sit under its one "Sheds / Loading dock ..." heading. Other report types keep every heading -- two rooms may share a name.
  let lastHeading = "";
  return parsedItems.filter((it) => {
    // One storey: no "Ground Floor" -- the band (House, Apartment) or the floor's sub-heading under each area (Commercial). It still counts
    // as the heading above for the rule below, so two areas of the same name keep both their headings, as they did with it printed.
    if (singleStorey && (it.kind === "floorband" || it.kind === "roomhead") && /^ground floor$/i.test(it.text.trim())) {
      if (it.kind === "roomhead") lastHeading = "ground floor";
      return false;
    }
    if (it.kind !== "heading" && it.kind !== "roomhead") {
      if (!inlineRefs) lastHeading = "";
      return true;
    }
    const text = it.text.trim().toLowerCase();
    if (!text || text === lastHeading) return false;
    lastHeading = text;
    return true;
  });
}

/** The section's photos that are not a defect's own -- the ones its general photo grid prints. */
export function generalPhotosOf(section: Pick<FormSection, "photos" | "damages">): string[] {
  const withDefects = new Set(section.damages.flatMap((d) => d.photos.map(photoKey)));
  return section.photos.filter((url) => !withDefects.has(photoKey(url)));
}

/** Those of them that no line of the section's text prints (its PHOTOS marks): the photos printed last. */
export function unplacedPhotos(section: FormSection): string[] {
  const photos = generalPhotosOf(section);
  const keys = markedKeys(section.reportText);
  if (keys.length === 0) return photos;
  const marked = new Set(markedPhotos(section, keys).map(photoKey));
  return photos.filter((url) => !marked.has(photoKey(url)));
}

/** Turn a damage record into a report sentence. */
export function describeDamage(d: DamageRecord): string {
  const descriptor = `${d.direction ? d.direction.toLowerCase() + " " : ""}${d.type.toLowerCase()}`;
  const dims: string[] = [];
  if (d.widthMm > 0) dims.push(`approximately ${d.widthMm}mm wide`);
  if (d.lengthMm > 0) dims.push(`approximately ${d.lengthMm}mm long`);
  let s = `At ${d.location}, there is a ${descriptor}`;
  if (dims.length) s += `, ${dims.join(" and ")}`;
  s += ".";
  if (d.notes) s += ` ${d.notes}`;
  return s;
}
