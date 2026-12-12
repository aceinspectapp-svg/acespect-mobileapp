import type { AnswerTree, AnswerValue, TemplateField } from "./templateFields";
import { toSlug, type ReportProfile } from "./wording/profile";

/**
 * Questions removed from a form that inspections already answered still need: the website reads every inspection with the
 * current published template, so without these an old inspection's answers to a removed question would drop out of its report
 * and its review / edit screens. Each entry is the question exactly as it was on the form, re-added (not required) when the
 * current template no longer has it. The editor and the read-only view show it only where it was answered.
 *
 * Dilapidation / Residential House, December 2026: Elevations no longer asks about cladding, windows & doors or eaves
 * (acespect-backend/src/scripts/align-dilap-house-dec2026.ts). Garage, Carport & Sheds still asks them.
 *
 * Dilapidation / Residential House and Commercial, December 2026 (inspector requests): Internal Areas no longer asks "Any rooms not
 * accessed" (acespect-backend/src/scripts/align-dilap-inspector-requests-dec2026.ts).
 *
 * Dilapidation / Residential House and Commercial, December 2026 (round 2): Internal Areas' single "Bouncy floors / sloping floors / binding
 * doors & windows" question became four questions (align-dilap-form-dec2026-2.ts).
 */
const inScope = { fieldKey: "inScope", equals: "yes" };
/** The old combined movement question, as it was (`prefix` "" for House, "gen_" for Commercial). */
const oldMovement = (prefix: string, whereLabel: string): TemplateField[] => [
  { key: `${prefix}movementObserved`, type: "yesno", label: "Bouncy floors / sloping floors / binding doors & windows \u2014 anything indicating movement?", order: 8, sectionLetter: "General" } as TemplateField,
  { key: `${prefix}movementWhere`, type: "textarea", label: whereLabel, order: 9, gate: { fieldKey: `${prefix}movementObserved`, equals: "yes" }, sectionLetter: "General" } as TemplateField,
];
/** The removed "Any rooms not accessed" question, as it was (`prefix` "" for House, "gen_" for Commercial). */
const roomsNotAccessed = (prefix: string): TemplateField[] => [
  { key: `${prefix}roomsNotAccessed`, type: "textarea", label: "Any rooms not accessed \u2014 which rooms & why no access?", order: 7, sectionLetter: "General" } as TemplateField,
];
/** `group` null: the section's own questions; otherwise a repeating group's. */
const RETIRED: Record<string, { group: string | null; before: string; fields: TemplateField[] }[]> = {
  "dilapidation|residential_house|internal_areas": [
    { group: null, before: "bouncyFloors", fields: roomsNotAccessed("") },
    { group: null, before: "bouncyFloors", fields: oldMovement("", "Where? Describe") },
  ],
  "dilapidation|commercial_properties|internal_areas": [
    { group: null, before: "gen_bouncyFloors", fields: roomsNotAccessed("gen_") },
    { group: null, before: "gen_bouncyFloors", fields: oldMovement("gen_", "Where? Describe issues") },
  ],
  "dilapidation|residential_house|elevations": [
    {
      group: "sides",
      before: "downpipesGutters",
      fields: [
        {
          key: "cladding",
          type: "chip-multiselect",
          label: "Cladding",
          order: 13,
          options: [
            { label: "Paint is flaking from sections", value: "paint_is_flaking_from_sections" },
            { label: "Timber is cracked", value: "timber_is_cracked" },
            { label: "Decay to some boards", value: "decay_to_some_boards" },
          ],
          allowOther: true,
          gate: inScope,
        },
        { key: "claddingPhotos", type: "photos", label: "Cladding pics", order: 14, gate: inScope },
        {
          key: "windowsDoors",
          type: "chip-multiselect",
          label: "Windows / Doors",
          order: 15,
          options: [
            { label: "Paint flaking from timber", value: "paint_flaking_from_timber" },
            { label: "Gaps at windows & cladding", value: "gaps_at_windows_cladding" },
            { label: "Broken glazing", value: "broken_glazing" },
            { label: "Decay to some frames or sashes", value: "decay_to_some_frames_or_sashes" },
            { label: "Door delaminating", value: "door_delaminating" },
          ],
          allowOther: true,
          gate: inScope,
        },
        { key: "windowsDoorsPhotos", type: "photos", label: "Windows / Doors pics", order: 16, gate: inScope },
        {
          key: "eaves",
          type: "chip-multiselect",
          label: "Eaves",
          order: 17,
          options: [
            { label: "Water stains", value: "water_stains" },
            { label: "Dark mould", value: "dark_mould" },
            { label: "Gaps at sheet joins", value: "gaps_at_sheet_joins" },
            { label: "Gaps at quads", value: "gaps_at_quads" },
            { label: "Cracked", value: "cracked" },
          ],
          allowOther: true,
          gate: inScope,
        },
        { key: "eavesPhotos", type: "photos", label: "Eaves pics", order: 18, gate: inScope },
      ],
    },
  ],
};

/** Marks a re-added question: never required, shown on the website only where the inspection answered it. */
export const RETIRED_FLAG = "retired";

export function isRetiredField(field: TemplateField): boolean {
  return (field as TemplateField & { [RETIRED_FLAG]?: boolean })[RETIRED_FLAG] === true;
}

/**
 * The template's fields with the questions it no longer has (see RETIRED) put back, in their old place, for a profile + section
 * that removed some. Any other template comes back as the same array, untouched.
 */
export function withRetiredFields(profile: ReportProfile, sectionKey: string | undefined, fields: TemplateField[]): TemplateField[] {
  const entries = sectionKey ? RETIRED[`${toSlug(profile.inspectionType)}|${toSlug(profile.propertyType)}|${sectionKey}`] : undefined;
  if (!entries) return fields;
  let out = fields;
  for (const { group, before, fields: retired } of entries) {
    const g = group === null ? undefined : out.find((f) => f.key === group);
    const inner = group === null ? out : g?.itemFields;
    if ((group !== null && !g) || !inner) continue;
    const missing = retired.filter((r) => !inner.some((f) => f.key === r.key));
    if (!missing.length) continue;
    // Put them back just above `before` (or last), keeping the current fields' own order.
    const sorted = [...inner].sort((a, b) => a.order - b.order);
    const at = sorted.findIndex((f) => f.key === before);
    const merged = [...sorted];
    merged.splice(at < 0 ? merged.length : at, 0, ...missing.map((r) => ({ ...r, required: false, [RETIRED_FLAG]: true })));
    const itemFields = merged.map((f, i) => ({ ...f, order: i }));
    out = group === null ? itemFields : out.map((f) => (f === g ? { ...g!, itemFields } : f));
  }
  return out;
}

function answered(v: AnswerValue | undefined): boolean {
  if (Array.isArray(v)) return v.length > 0;
  if (v && typeof v === "object") return Object.keys(v).length > 0;
  return typeof v === "string" ? v.trim() !== "" : v !== undefined && v !== null;
}

/** False for a re-added question the inspection never answered: the website's form and read-only view skip it. */
export function showRetired(field: TemplateField, scope: AnswerTree): boolean {
  return !isRetiredField(field) || answered(scope[field.key]);
}
