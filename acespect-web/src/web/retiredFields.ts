import type { AnswerTree, AnswerValue, TemplateField } from "./templateFields";
import { toSlug, type ReportProfile } from "./wording/profile";
import { CONSTRUCTION_RETIRED } from "./retiredFields.construction.data";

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
 *
 * Dilapidation, December 2026: "Any damage / defects?" replaced "No defects observed?" (House), "Damage Present?", "Notable Damage?" and
 * "Notable Cracking?" (Apartment, Public Assets) -- align-dilap-defects-dec2026.ts. Once an item answers the new question, its answer to
 * the old one is no longer read (defectQuestion.ts).
 *
 * Construction Stage, December 2026: Description no longer asks "Plans & specifications", "Client list of issues" or for the
 * neighbouring-properties photos (retiredFields.construction.data.ts).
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
const YES_NO = [
  { label: "Yes", value: "yes" },
  { label: "No", value: "no" },
];
const available = { fieldKey: "available", equals: "yes" };
/** House's "No defects observed?", shown when the condition was Satisfactory or New. */
const noDefects = (condition: string): TemplateField[] => [
  { key: "noDefects", type: "yesno", label: "No defects observed?", order: 5, options: YES_NO, gate: { fieldKey: condition, equalsAny: ["satisfactory_with_typical_wear_and_tear", "new"] } },
];
const damagePresent: TemplateField[] = [{ key: "hasDamage", type: "yesno", label: "Damage Present?", order: 9, options: YES_NO, gate: available }];
const notableDamage: TemplateField = { key: "notableDamage", type: "yesno", label: "Notable Damage?", order: 6, options: YES_NO };
const notableCracking: TemplateField = { key: "notableCracking", type: "yesno", label: "Notable Cracking?", order: 7, options: YES_NO };

/** `group` null: the section's own questions; otherwise a repeating group's. */
const RETIRED: Record<string, { group: string | null; before: string; fields: TemplateField[] }[]> = {
  "dilapidation|residential_house|internal_areas": [
    { group: null, before: "bouncyFloors", fields: roomsNotAccessed("") },
    { group: null, before: "bouncyFloors", fields: oldMovement("", "Where? Describe") },
    { group: "rooms", before: "hasDefects", fields: noDefects("generalCondition") },
  ],
  "dilapidation|commercial_properties|internal_areas": [
    { group: null, before: "gen_bouncyFloors", fields: roomsNotAccessed("gen_") },
    { group: null, before: "gen_bouncyFloors", fields: oldMovement("gen_", "Where? Describe issues") },
  ],
  "dilapidation|residential_house|custom_structure": [{ group: null, before: "hasDefects", fields: noDefects("condition") }],
  "dilapidation|residential_house|driveway": [{ group: null, before: "hasDefects", fields: noDefects("condition") }],
  "dilapidation|residential_house|pool_spa": [{ group: null, before: "hasDefects", fields: noDefects("condition") }],
  "dilapidation|residential_house|fences": [{ group: "items", before: "hasDefects", fields: noDefects("condition") }],
  "dilapidation|residential_house|garage_carport_sheds": [{ group: "structures", before: "hasDefects", fields: noDefects("wallsCondition") }],
  "dilapidation|residential_house|paving_paths": [{ group: "areas", before: "hasDefects", fields: noDefects("condition") }],
  "dilapidation|residential_house|retaining_walls": [{ group: "items", before: "hasDefects", fields: noDefects("condition") }],
  "dilapidation|residential_house|roof_chimneys": [{ group: "sections", before: "hasDefects", fields: noDefects("condition") }],
  "dilapidation|apartment|pool_spa": [{ group: "items", before: "obstructions", fields: damagePresent }],
  "dilapidation|public_assets|driveway": [{ group: "items", before: "safetyHazard", fields: [notableDamage] }],
  "dilapidation|public_assets|fences": [{ group: "items", before: "obstructions", fields: [notableDamage, notableCracking] }],
  "dilapidation|public_assets|retaining_walls": [{ group: "items", before: "obstructions", fields: [notableDamage, notableCracking] }],
  "dilapidation|public_assets|garage_carport_sheds": [{ group: "structures", before: "obstructions", fields: damagePresent.map((f) => ({ ...f, sectionLetter: "E" })) }],
  "dilapidation|public_assets|internal_areas": [{ group: "rooms", before: "moistureObservations", fields: damagePresent }],
  "dilapidation|public_assets|paving_paths": [{ group: "areas", before: "drainage", fields: [notableCracking] }],
  "dilapidation|public_assets|pool_spa": [{ group: "items", before: "obstructions", fields: damagePresent }],
  "dilapidation|residential_house|elevations": [
    { group: "sides", before: "hasDefects", fields: noDefects("condition") },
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
  ...CONSTRUCTION_RETIRED,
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
  // An added structure ("custom_water_tank") uses the "custom_structure" form.
  const form = sectionKey?.startsWith("custom_") ? "custom_structure" : sectionKey;
  const entries = form ? RETIRED[`${toSlug(profile.inspectionType)}|${toSlug(profile.propertyType)}|${form}`] : undefined;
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
