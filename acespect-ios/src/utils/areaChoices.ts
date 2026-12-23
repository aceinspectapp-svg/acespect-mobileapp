// A defect's Location as a choice of the inspection's sections and areas (client feedback, Dec 22 2026): Dilapidation House, Commercial,
// Apartment and Public Assets, where the template marks the defect's location `areaPicker` (align-dilap-feedback-dec22-2026.ts).
// The answer is still the location's words, so a report prints it exactly as a typed one ("At the front elevation, there is ..."), and an
// older app or an older defect keeps its free text. The same file is in acespect-web (src/web/areaChoices.ts) and both phone apps
// (src/utils/areaChoices.ts).

/** The choice that opens a box for the inspector's own words. */
export const OTHER_LOCATION = "Other (type your own)";

/** Sections that are not a place on the property: they are not offered. */
const NOT_A_PLACE = /^(job information|description|report summary|sign.?off|notes)/i;
/** An area named by where it is ("Front", "Rear", "Upper") is said with its section: "Front elevation". */
const POSITION = /^(front|rear|back|left|right|side|upper|lower|north|south|east|west)(\s+\w+)?$/i;

/** "Elevations (Front/Left/Rear/Right)" -> "Elevations". */
export function placeName(section: string): string {
  return section.replace(/\s*\([^)]*\)\s*/g, " ").replace(/\s+/g, " ").trim();
}

/** "Elevations" -> "elevation", "Roof Covering & Chimneys" -> "roof covering", "Retaining Walls" -> "retaining wall". */
function oneOf(section: string): string {
  const first = placeName(section).split(/\s+(?:&|and|\/)\s+|\s*\/\s*/)[0] ?? "";
  return first
    .split(/\s+/)
    .map((w) => (/[^s]s$/i.test(w) && w.length > 3 ? w.slice(0, -1) : w))
    .join(" ")
    .toLowerCase();
}

/** How an area of a section is offered: "Front" in Elevations -> "Front elevation"; a room or structure by its own name ("Kitchen"). */
export function areaName(section: string, area: string): string {
  const a = area.trim();
  if (!a) return placeName(section);
  return POSITION.test(a) ? `${a.charAt(0).toUpperCase()}${a.slice(1).toLowerCase()} ${oneOf(section)}` : a;
}

export interface AreaPlace {
  /** The section the defect is logged in, as the inspection names it. */
  section: string;
  /** Every section of the inspection, in order. */
  sections: string[];
  /** The area of that section the defect is logged in (a side, a room, a structure), when it has areas. */
  area?: string;
  /** Every area of that section, in order. */
  areas?: string[];
}

/** The choices, the place the inspector is in first (the default for a new defect), then its section's other areas, then the other sections. */
export function areaChoices(place: AreaPlace): string[] {
  const out: string[] = [];
  const add = (label: string) => {
    const l = label.trim();
    if (l && !out.some((x) => x.toLowerCase() === l.toLowerCase())) out.push(l);
  };
  if (place.area) add(areaName(place.section, place.area));
  if (!NOT_A_PLACE.test(placeName(place.section))) add(placeName(place.section));
  for (const a of place.areas ?? []) add(areaName(place.section, a));
  for (const s of place.sections) if (!NOT_A_PLACE.test(placeName(s))) add(placeName(s));
  return out;
}

/** What is saved for a choice: the words as a sentence reads them ("Paving & Paths" -> "paving & paths"); a word in capitals ("NBN pit") is kept. */
export function locationValue(choice: string): string {
  return choice
    .split(/(\s+)/)
    .map((w) => (/^[A-Z0-9]{2,}$/.test(w) ? w : w.toLowerCase()))
    .join("");
}

/** The choice a saved location is, or null when it is the inspector's own words (an older defect's typed location among them). */
export function choiceOf(value: unknown, choices: string[]): string | null {
  if (typeof value !== "string" || !value.trim()) return null;
  return choices.find((c) => locationValue(c).toLowerCase() === value.trim().toLowerCase()) ?? null;
}

/** A new defect's answers: its Location at the place the inspector is in, where the list asks it so (`areaPicker`); else nothing. */
export function firstLocation(itemFields: { key: string; type: string; areaPicker?: boolean }[], place: AreaPlace | null): Record<string, string> | undefined {
  const where = itemFields.find((f) => f.type === "text" && f.areaPicker);
  const first = where && place ? areaChoices(place)[0] : undefined;
  return where && first ? { [where.key]: locationValue(first) } : undefined;
}
