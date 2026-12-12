// Dilapidation forms (Residential House, Apartment, Commercial, Public Assets), changes the inspectors asked for in Dec 2026:
//
//   1. Description & Overview: the one "Constructed — year or decade" question (not split into year and decade) and "Or under
//      construction at stage" answer it between them (requiredGroup `constructionAge`): filling one makes the other optional. A form
//      without the under-construction question (Apartment) keeps its year question as it was. Undoes this script's first version,
//      which split the year into "Year built" and a "Decade built" question (Dec 13 2026: one question, as before).
//   2. Every "Sections obscured by" question (external and internal areas) is optional and gets a "Not obscured" button. Choosing it
//      clears the other choices (an `exclusive` option) and the report leaves the obscured sentence out (acespect-web wording/shared.ts
//      NOTHING_TO_REPORT).
//   3. Elevations: Cladding, Windows / Doors, Eaves and Downpipes / gutters (and their photos) are optional, and each gets a
//      "Not applicable" button for that elevation (exclusive; nothing is written in the report for it).
//   4. Residential House Elevations: Cladding, Windows / Doors and Eaves (and their photos) are put back. align-dilap-house-dec2026.ts
//      removed them by mistake (confirmed with Yasiru, Dec 13 2026). They return exactly as they were, before Downpipes / gutters,
//      then get 3's treatment, plus "No visible significant damage" first where Downpipes / gutters has it.
//   5. Internal Areas: "Any rooms not accessed — which rooms & why no access?" is removed (House `roomsNotAccessed`, Commercial
//      `gen_roomsNotAccessed`). An older inspection that answered it still prints it (acespect-web src/web/retiredFields.ts).
//
// Idempotent: run it twice and the second run changes nothing. No field key is renamed; the only questions removed are 5 and the
// "Decade built" question this script's first version added.
//
//   npx tsx src/scripts/align-dilap-inspector-requests-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//   npx tsx src/scripts/align-dilap-inspector-requests-dec2026.ts              # dry run against the database
//   npx tsx src/scripts/align-dilap-inspector-requests-dec2026.ts --apply      # publish new template versions
import { runAlignment, renumber, type Field, type Option } from './lib/align-helpers';

export const NOT_OBSCURED = { value: 'not_obscured', label: 'Not obscured', exclusive: true };
export const NOT_APPLICABLE_ITEM = { value: 'not_applicable_item', label: 'Not applicable', exclusive: true };
const AGE_GROUP = 'constructionAge';
/** What this script's first version set on the year question (undone by 1). */
const SPLIT_YEAR_LABEL = 'Year built';
const SPLIT_YEAR_PLACEHOLDER = 'e.g. 1995';

const inScope = { fieldKey: 'inScope', equals: 'yes' };
/** The House Elevations questions removed by mistake, as they were before align-dilap-house-dec2026.ts (its pre-Dec 2026 fixture). */
const HOUSE_ELEVATION_RESTORE: Field[] = [
  { key: 'cladding', type: 'chip-multiselect', label: 'Cladding', order: 13, allowOther: true, gate: inScope, options: [
    { label: 'Paint is flaking from sections', value: 'paint_is_flaking_from_sections' },
    { label: 'Timber is cracked', value: 'timber_is_cracked' },
    { label: 'Decay to some boards', value: 'decay_to_some_boards' },
  ] },
  { key: 'claddingPhotos', type: 'photos', label: 'Cladding pics', order: 14, gate: inScope },
  { key: 'windowsDoors', type: 'chip-multiselect', label: 'Windows / Doors', order: 15, allowOther: true, gate: inScope, options: [
    { label: 'Paint flaking from timber', value: 'paint_flaking_from_timber' },
    { label: 'Gaps at windows & cladding', value: 'gaps_at_windows_cladding' },
    { label: 'Broken glazing', value: 'broken_glazing' },
    { label: 'Decay to some frames or sashes', value: 'decay_to_some_frames_or_sashes' },
    { label: 'Door delaminating', value: 'door_delaminating' },
  ] },
  { key: 'windowsDoorsPhotos', type: 'photos', label: 'Windows / Doors pics', order: 16, gate: inScope },
  { key: 'eaves', type: 'chip-multiselect', label: 'Eaves', order: 17, allowOther: true, gate: inScope, options: [
    { label: 'Water stains', value: 'water_stains' },
    { label: 'Dark mould', value: 'dark_mould' },
    { label: 'Gaps at sheet joins', value: 'gaps_at_sheet_joins' },
    { label: 'Gaps at quads', value: 'gaps_at_quads' },
    { label: 'Cracked', value: 'cracked' },
  ] },
  { key: 'eavesPhotos', type: 'photos', label: 'Eaves pics', order: 18, gate: inScope },
] as Field[];

/** 4: puts the removed House Elevations questions back into each elevation (the `sides` tabs), before Downpipes / gutters. */
export function restoreHouseElevationItems(fields: Field[]): boolean {
  const sides = fields.find((f) => f.key === 'sides');
  const items = sides?.itemFields as Field[] | undefined;
  if (!items) return false;
  const missing = HOUSE_ELEVATION_RESTORE.filter((r) => !items.some((f) => f.key === r.key));
  if (!missing.length) return false;
  const gutters = items.find((f) => f.key === 'downpipesGutters');
  const firstOption = (gutters?.options as Option[] | undefined)?.[0];
  const nvsd = firstOption?.value === FIRST_ANSWER ? firstOption : undefined;
  const add = missing.map((r) => {
    const copy = JSON.parse(JSON.stringify(r)) as Field;
    if (gutters?.gate) copy.gate = JSON.parse(JSON.stringify(gutters.gate));
    if (nvsd && copy.type === 'chip-multiselect') copy.options = [{ ...nvsd }, ...((copy.options as Option[]) ?? [])];
    return copy;
  });
  const at = gutters ? items.indexOf(gutters) : items.length;
  items.splice(at, 0, ...add);
  renumber(items);
  return true;
}

/** Set by the run loop: the property type being aligned (4 is House only). */
let currentPropertyType = '';

const PROFILES = ['residential_house', 'apartment', 'commercial_properties', 'public_assets'].map((p) => ({ inspectionType: 'dilapidation', propertyType: p }));
const SECTIONS = ['description', 'driveway', 'paving_paths', 'fences', 'retaining_walls', 'garage_carport_sheds', 'pool_spa', 'elevations', 'roof_chimneys', 'internal_areas', 'custom_structure'];
const ELEVATION_ITEMS = ['cladding', 'windowsDoors', 'eaves', 'downpipesGutters'];

/** "No visible significant damage" (align-dilap-form-dec2026-2) stays the first answer where a field has it. */
const FIRST_ANSWER = 'no_visible_significant_damage';

/**
 * Puts `option` first among a field's options, or second, straight after "No visible significant damage", where the field has that.
 * A run on a form where it already is somewhere else moves it there.
 */
function withOption(f: Field, option: Option): boolean {
  const all = (f.options as Option[] | undefined) ?? [];
  const options = all.filter((o) => o.value !== option.value);
  const at = options[0]?.value === FIRST_ANSWER ? 1 : 0;
  // Compared by position only: the database stores an option's keys in its own order.
  if (all.length === options.length + 1 && all[at]?.value === option.value) return false;
  f.options = [...options.slice(0, at), option, ...options.slice(at)];
  return true;
}

function optional(f: Field): boolean {
  if (f.required === false) return false;
  f.required = false;
  return true;
}

/** 1. "Constructed — year or decade" OR "Or under construction at stage": one of the two is needed, not both. */
function constructionAge(fields: Field[]): boolean {
  const year = fields.find((f) => f.key === 'constructedYear');
  if (!year) return false;
  let changed = false;
  // The first version's separate "Decade built" question goes (the year question takes a year or a decade, as before).
  const decade = fields.findIndex((f) => f.key === 'constructedDecade');
  if (decade >= 0) {
    fields.splice(decade, 1);
    renumber(fields);
    changed = true;
  }
  const under = fields.find((f) => f.key === 'underConstructionStage');
  if (year.label === SPLIT_YEAR_LABEL) {
    year.label = under ? 'Constructed — year or decade' : 'Constructed year / decade';
    changed = true;
  }
  if (year.placeholder === SPLIT_YEAR_PLACEHOLDER) {
    delete year.placeholder;
    changed = true;
  }
  if (under) {
    for (const f of [year, under]) {
      if (f.required !== true || f.requiredGroup !== AGE_GROUP) {
        f.required = true;
        f.requiredGroup = AGE_GROUP;
        changed = true;
      }
    }
  } else if (year.requiredGroup !== undefined || year.required !== true) {
    // Nothing to pair it with: required on its own, as it was.
    delete year.requiredGroup;
    year.required = true;
    changed = true;
  }
  return changed;
}

/** 5. The "Any rooms not accessed" question, House and Commercial Internal Areas. */
const ROOMS_NOT_ACCESSED = ['roomsNotAccessed', 'gen_roomsNotAccessed'];
function removeRoomsNotAccessed(fields: Field[]): boolean {
  const keep = fields.filter((f) => !ROOMS_NOT_ACCESSED.includes(f.key));
  if (keep.length === fields.length) return false;
  fields.splice(0, fields.length, ...keep);
  renumber(fields);
  return true;
}

/** 2 and 3, anywhere in a section (tabs, rooms and repeating parts included). */
function walk(sectionKey: string, list: Field[], inElevation: boolean): boolean {
  let changed = false;
  for (const f of list) {
    if (/obscuredBy$/.test(f.key) && (f.type === 'chip-multiselect' || f.type === 'tile-multiselect')) {
      if (withOption(f, NOT_OBSCURED)) changed = true;
      if (optional(f)) changed = true;
    }
    if (inElevation && ELEVATION_ITEMS.includes(f.key) && f.type === 'chip-multiselect') {
      if (withOption(f, NOT_APPLICABLE_ITEM)) changed = true;
      if (optional(f)) changed = true;
    }
    if (inElevation && ELEVATION_ITEMS.some((k) => f.key === `${k}Photos`) && optional(f)) changed = true;
    const nested = (f.itemFields ?? f.fields) as Field[] | undefined;
    if (Array.isArray(nested) && walk(sectionKey, nested, inElevation)) changed = true;
  }
  return changed;
}

/** `propertyType` defaults to the profile the run loop is on (tests pass it). */
export function alignSection(sectionKey: string, fields: Field[], propertyType: string = currentPropertyType): boolean {
  let changed = false;
  if (sectionKey === 'description' && constructionAge(fields)) changed = true;
  if (sectionKey === 'internal_areas' && removeRoomsNotAccessed(fields)) changed = true;
  if (sectionKey === 'elevations' && propertyType === 'residential_house' && restoreHouseElevationItems(fields)) changed = true;
  if (walk(sectionKey, fields, sectionKey === 'elevations')) changed = true;
  return changed;
}

if (require.main === module) {
  (async () => {
    for (const profile of PROFILES) {
      console.log(`== ${profile.inspectionType} / ${profile.propertyType}`);
      currentPropertyType = profile.propertyType;
      await runAlignment(profile, SECTIONS, alignSection);
    }
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
