/**
 * The reviewer's own report headings for one inspection (item 13), saved on the inspection (`sectionHeadings`) and printed in place of the
 * template's in the report page, so in the PDF and the Word file made from it, and in the photo downloads' names ("Photo 012 - Garage").
 *
 * - A section's own heading: under the section's key ("garage_carport_sheds": "Garage and Carport").
 * - One of the template's part headings (a report type that prints its sections under the template's own headings, marked PART:: in the
 *   section text: Commercial, Apartment): under "PART::<heading>". The template prints such a heading once, whichever section it is in.
 *
 * No entry: the template's heading. A heading is never empty or only spaces: resetting it removes the entry.
 */
export type SectionHeadings = Record<string, string>;

export const PART_PREFIX = 'PART::';
export const HEADING_MAX = 200;

/** The saved headings, as stored (anything else in the column is ignored). */
export function storedHeadings(value: unknown): SectionHeadings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string' && e[1].trim() !== ''));
}

/** A section's own heading as the reviewer set it, else `fallback` (its name). */
export function sectionHeadingOf(headings: SectionHeadings, sectionKey: string | null | undefined, fallback: string): string {
  return (sectionKey && headings[sectionKey]?.trim()) || fallback;
}

/**
 * The sections a heading is printed in: a section's own heading, that section; a part heading, every section whose text carries its
 * PART:: line. None: not a heading of this report.
 */
export function headingSections<S extends { key: string; reportText: string }>(slot: string, sections: S[]): S[] {
  if (!slot.startsWith(PART_PREFIX)) return sections.filter((s) => s.key === slot);
  return sections.filter((s) => s.reportText.split(/\n+/).some((l) => l.trim() === slot));
}

/** The headings with one set (`text`) or reset (null, or the template's own text again). Null when nothing changes. */
export function withHeading(headings: SectionHeadings, slot: string, template: string, text: string | null): SectionHeadings | null {
  const next = { ...headings };
  const clean = text === null ? null : text.replace(/\s+/g, ' ').trim();
  if (clean === null || clean === template.replace(/\s+/g, ' ').trim()) delete next[slot];
  else next[slot] = clean;
  return JSON.stringify(next) === JSON.stringify(headings) ? null : next;
}
