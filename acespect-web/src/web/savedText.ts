/**
 * What a saved report text prints as today.
 *
 * A section's report text is written once, when the section is saved. Wording the office has dropped or corrected since is still in the
 * texts saved before it. It is put right here, wherever such a text is printed or shown -- the report page (and so the PDF and Word file
 * made from it), and the review page's preview and editor -- so an older report reads like one written today. Nothing saved is changed.
 *
 * Which paragraphs, and how, is the report type's own rule (`savedLines`, wording/types.ts). Pure functions; tested in
 * tests/house-internal-and-garage-lines.test.mjs.
 */
import { ordinaryLine } from "./postdilap/wording";
import type { AnswerTree } from "./templateFields";
import { anatomy, joinLines, splitLines } from "./textEdits";
import { reportProfileOf } from "./wording/profile";
import { wordingFor } from "./wording/registry";

interface SavedSection { id?: string; key?: string; reportText: string; answers?: unknown }
interface SavedInspection { type?: string; propertyType?: string; baselineReportId?: string | null; sections: SavedSection[] }

const keyOf = (s: SavedSection): string => s.key ?? s.id ?? "";

/** What each paragraph of a section's saved text prints as today, one for one ("" = no longer printed). */
export function printedLines(inspection: SavedInspection, section: SavedSection, lines: string[] = splitLines(section.reportText)): string[] {
  const wording = wordingFor(reportProfileOf(inspection.type ?? "", inspection.propertyType ?? ""));
  const description = inspection.sections.find((s) => keyOf(s).startsWith("description"))?.answers as AnswerTree | null | undefined;
  const own = wording.savedLines ? wording.savedLines(keyOf(section), lines, description ?? undefined) : lines;
  // A post-dilapidation report has two ordinary sections in it: the areas the inspector added, and this inspection's notes.
  return inspection.baselineReportId && /^(?:custom_|notes)/.test(keyOf(section)) ? own.map(ordinaryLine) : own;
}

/** A section's saved text as it prints today (the very same string when nothing in it changed). */
export function printedText(inspection: SavedInspection, section: SavedSection): string {
  const lines = splitLines(section.reportText);
  const now = printedLines(inspection, section, lines);
  return now.every((line, i) => line === lines[i]) ? section.reportText : joinLines(now);
}

/**
 * The paragraphs as the text editor and click-to-edit work on them, one for one with the saved ones: the sentences as they print today
 * (so a dropped one is not saved back), the fixed lines -- headings, floors, photo spots -- as saved.
 */
export function linesForEditing(inspection: SavedInspection, section: SavedSection): string[] {
  const lines = splitLines(section.reportText);
  const now = printedLines(inspection, section, lines);
  return lines.map((line, i) => (anatomy(line).editable ? now[i]! : line));
}

/** The fixed lines of a section's text that are saved but not printed (a single storey house's "GROUND FLOOR"). */
export function unprintedFixedLines(inspection: SavedInspection, section: SavedSection): Set<string> {
  const lines = splitLines(section.reportText);
  const now = printedLines(inspection, section, lines);
  return new Set(lines.filter((line, i) => !anatomy(line).editable && !now[i]));
}
