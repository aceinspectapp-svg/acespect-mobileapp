// Pre-Purchase, every property type (House, Commercial, Apartment), Dec 17 2026: the forms checked against the two Houspect
// sources they were built from -- "Building (Pre-Purchase) Inspector template_HOUSE and Commercial_26 March 2025" and
// "Building (Pre-Purchase) Inspector Template_APARTMENT_7 April 2025" -- and brought in line with them.
//
// Every type:
//   - "Comments" boxes are optional (the sources leave them as spaces to write in, not questions).
//   - One "please specify" box per "Other" (as align-dilap-requests-dec16-2026.ts did for Dilapidation), and each specify box is
//     multi-line, where the app offers "Write with AI".
//   - A question listed twice under the same key (Weather's "If Other") is listed once.
//
// House:
//   - Each "If ..." box (which failed, which taps, where, if unsound, if major defects, if not structurally sound, if settlement,
//     if trees affect the foundations, if recoating, which doors) and each smoke alarm count is asked only when its answer opens it.
//   - An item answered "Not applicable" no longer asks for its photos.
//   - Hand rails: "adequate?" and their condition are asked only when hand rails are required.
//   - Valleys are asked about only when there are valleys; the chimney's material only when it is not a metal flue.
//   - "Major defect = ..." is the source's definition for the inspector, so it is no longer a compulsory yes / no.
//   - Re-coating of the roof tiles (roof cavity) is optional, as the source has it.
//   - Notes: its "Notes" box and its photos are optional (every type).
//
// Commercial and Apartment (the same Internal and Notes questions):
//   - Plumbing, Gas and Electrical ask the source's follow-ups (which failed, which taps, where, which appliance) when they apply,
//     and the smoke alarm counts only when alarms are installed.
//   - Notes: "If unsound, confirm the defects ..." and "If major defects, confirm the issues ..." on No; the source's NOTES and
//     "Client list of issues" (Not applicable / Attached) at the end. "Post Project or Pre Project?" (a Dilapidation question) goes;
//     the movement checklist, "Additional Damage Present?" and "Additional Notes" are optional.
//   - Description: the source's questions (Commercial: type of commercial property, design, built around year or decade; Apartment:
//     single / double storey, built around year or decade, renovations). Its photos other than the front elevation are optional. The
//     street frontage is the front elevation's orientation (already asked under External), so it is not asked twice.
//
// Commercial only:
//   - "Additions built ... at" only when there are additions / extensions.
//   - Roof covering: the source's two no-safe-access (OH&S) answers; recoating "within 1 to 2 years / 3 to 5 years" is a choice
//     (roof covering and roof cavity); "Gutters need to be cleaned?", "Valleys need to be cleaned?", and what the rusted valley irons
//     need; the chimney flashing observation in the source's words.
//   - Driveway and External Paving: their condition (with defects on Average / Poor); paving "Where?" for excessive settlement.
//   - Retaining walls: "There are retaining walls at ..."; Trees, as the source asks them.
//   - Pool: "The areas of concern are ..." when the fence height is compromised. Carport: "Concrete slab hardstand".
//
// Apartment only:
//   - Unit Number and Building Name are optional (Aug 14 feedback).
//   - Common Areas (the paving_paths slot, the only place its app shows them) asks the source's Driveway, External paving,
//     Pool / Spa and Fences (Not applicable, construction, condition, observations, comments, photos) instead of the Dilapidation
//     list of areas (path type, drainage, notable cracking ...). Foyer, Letterboxes / Lift, Meeting rooms, Gymnasium and Roof
//     Terrace are already areas of Internal.
//   - External asks the source's Garage (garage in basement / car bay / no car space allocated), after the Sub-Floor.
//   - Its Driveway, Fences, Garage, Pool and Retaining Walls sections are never shown by the app, so they are left alone.
//   An inspection already started keeps the form it was started on.
//
// Field keys are never renamed. Answers already saved stay as they were saved. Idempotent: run it twice and the second run changes nothing.
//
//   npx tsx src/scripts/align-ppi-source-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//   npx tsx src/scripts/align-ppi-source-dec2026.ts              # dry run against the database
//   npx tsx src/scripts/align-ppi-source-dec2026.ts --apply      # publish new template versions
//   node dist/scripts/align-ppi-source-dec2026.js [--apply]      # the same, on the server
import { addFieldAfter, find, renumber, runAlignment, type Field, type Option } from './lib/align-helpers';
import { oneOtherBox } from './align-dilap-requests-dec16-2026';
import { PPI_DEFECT_ITEMS } from './lib/ppi-defect-items';

export const PROPERTY_TYPES = ['residential_house', 'commercial_properties', 'apartment'] as const;
export const SECTIONS = [
  'job-info',
  'description',
  'elevations',
  'roof_chimneys',
  'internal_areas',
  'garage_carport_sheds',
  'driveway',
  'paving_paths',
  'fences',
  'retaining_walls',
  'pool_spa',
  'notes',
] as const;

type Gate = { fieldKey: string; equals?: string; equalsAny?: string[] };
const on = (fieldKey: string, equals: string): Gate => ({ fieldKey, equals });
const onAny = (fieldKey: string, equalsAny: string[]): Gate => ({ fieldKey, equalsAny });
const opts = (...pairs: [string, string][]): Option[] => pairs.map(([value, label]) => ({ value, label }));
const YES_NO = opts(['yes', 'Yes'], ['no', 'No']);
// "Not applicable" as the source has it, for one item. Not the section-wide N/A answer (not_applicable_scope): that one marks the whole
// section Not applicable, and Common Areas holds four items.
const YES_NO_NA = opts(['yes', 'Yes'], ['no', 'No'], ['not_applicable', 'Not applicable']);
export const CONDITION = opts(
  ['satisfactory_with_typical_wear_and_tear', 'Satisfactory with typical wear and tear'],
  ['fair', 'Fair'],
  ['average', 'Average'],
  ['poor', 'Poor'],
  ['new', 'New'],
);

/** The same value, whatever the order of its keys (the database keeps a gate's keys in its own order: {"equals", "fieldKey"}). */
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sorted(x)])) : v;
const same = (a: unknown, b: unknown) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/** Sets a field's gate. True when it changed. */
function gate(fields: Field[], key: string, g: Gate): boolean {
  const f = fields.find((x) => x.key === key);
  if (!f || same(f.gate, g)) return false;
  f.gate = g;
  return true;
}

/** Sets a field's `required`. True when it changed. */
function required(fields: Field[], key: string, value: boolean): boolean {
  const f = find(fields, key);
  if (!f || !!f.required === value) return false;
  if (value) f.required = true;
  else delete f.required;
  return true;
}

/** Adds a field after `afterKey` when the list has that question and lacks this one. */
function add(fields: Field[], afterKey: string | null, def: Omit<Field, 'order'>): boolean {
  if (afterKey !== null && !fields.some((f) => f.key === afterKey)) return false;
  return addFieldAfter(fields, afterKey, def as Field);
}

/** A defect list on `conditionKey`'s Average / Poor, as every Pre-Purchase list asks it. */
function defectList(key: string, conditionKey: string, extra: Partial<Field> = {}): Omit<Field, 'order'> {
  return {
    key,
    type: 'damage-list',
    label: 'Damages',
    repeat: { addable: true, requireWhen: { equals: ['average', 'poor'], fieldKey: conditionKey }, presentation: 'strip', addButtonLabel: 'Add damage/defect' },
    itemFields: JSON.parse(JSON.stringify(PPI_DEFECT_ITEMS)),
    ...extra,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Every type.

/** Every "Comments" box optional, at every level. */
export function commentsOptional(fields: Field[]): boolean {
  let changed = false;
  for (const f of fields) {
    if (f.type === 'textarea' && /^(recommend \/ )?(other )?comments$/i.test(f.label.trim()) && f.required) {
      delete f.required;
      changed = true;
    }
    if (f.itemFields && commentsOptional(f.itemFields)) changed = true;
  }
  return changed;
}

/** A question listed twice under the same key is listed once (the first). */
export function onceEach(fields: Field[]): boolean {
  const seen = new Set<string>();
  const before = fields.length;
  for (let i = 0; i < fields.length; ) {
    if (seen.has(fields[i]!.key)) fields.splice(i, 1);
    else seen.add(fields[i++]!.key);
  }
  if (fields.length === before) return false;
  renumber(fields);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// House.

/** Each "If ..." box and count, and the question that opens it. */
export const HOUSE_FOLLOW_UPS: Record<string, Record<string, Gate>> = {
  internal_areas: {
    plumbing_whichFailed: on('plumbing_allOperated', 'no'),
    plumbing_whichTaps: on('plumbing_waterHammer', 'yes'),
    plumbing_whichDrainFailed: on('plumbing_allDrained', 'no'),
    plumbing_leakWhere: on('plumbing_waterLeaks', 'yes'),
    gas_leakLocation: on('gas_detectableLeaks', 'yes'),
    gas_whichFailed: on('gas_appliancesOperate', 'no'),
    electrical_whichFailed: on('electrical_appliancesOperate', 'no'),
    electrical_batteryCount: on('electrical_batteryAlarms', 'yes'),
    electrical_hardwiredCount: on('electrical_hardwiredAlarms', 'yes'),
    roof_frame_notSoundReasons: onAny('roof_frame_checks', ['roof_frame_is_considered_not_structurally_sound_major_defect']),
    int_doors_whereBinding: onAny('int_doors_checks', ['doors_are_binding_and_need_maintenance', 'door_furniture_is_loose_not_latching']),
    cabinets_whereDamage: onAny('cabinets_checks', [
      'cabinet_drawers_are_binding_and_need_adjustment',
      'cabinet_robe_doors_are_binding_and_need_adjustment',
      'cabinet_robe_doors_do_not_close_properly_and_need_adjustment',
      'there_is_water_damage_swelling_to_cabinet',
    ]),
    int_stairs_handRailsAdequate: on('int_stairs_handRailsRequired', 'yes'),
  },
  elevations: {
    other_doors_ext_whichDoors: onAny('other_doors_ext_checks', ['doors_are_delaminating', 'doors_are_binding_they_require_a_2mm_clearance']),
    ext_stairs_handRailsAdequate: on('ext_stairs_handRailsRequired', 'yes'),
    balconies_handRailsAdequate: on('balconies_handRailsRequired', 'yes'),
    balconies_handRailCondition: on('balconies_handRailsRequired', 'yes'),
    verandah_handRailsAdequate: on('verandah_handRailsRequired', 'yes'),
    verandah_handRailCondition: on('verandah_handRailsRequired', 'yes'),
  },
  notes: {
    structural_describe: on('structural_structurallySound', 'no'),
    major_defects_describe: on('major_defects_freeOfMajorDefects', 'no'),
  },
  paving_paths: { settlementWhere: onAny('checks', ['excessive_settlement_requiring_lifting_leveling_and_re_layin']) },
  retaining_walls: { treesDescribe: on('treesAffectFoundations', 'yes'), rwPhotos: on('rwPresent', 'yes'), treesPhotos: on('treesPresent', 'yes') },
  pool_spa: { areasOfConcern: onAny('checks', ['the_pool_fence_height_is_compromised_in_places']) },
  roof_chimneys: {
    roof_covering_recoatWithin: onAny('roof_covering_checks', ['the_cement_tiles_have_lost_their_protective_coating_and_requ']),
    gutters_valleyMaterial: on('gutters_valleysPresent', 'yes'),
    gutters_valleyCondition: on('gutters_valleysPresent', 'yes'),
    gutters_valleysNeedCleaning: on('gutters_valleysPresent', 'yes'),
    gutters_valleyDefect: on('gutters_valleysPresent', 'yes'),
    chimneys_chimneyMaterial: on('chimneys_metalFlueOkay', 'no'),
  },
};

/** An element's photos hide with the element: "<x>_photos" gated on "<x>_applicable" Yes. */
export function photosWithElement(fields: Field[]): boolean {
  let changed = false;
  for (const f of fields) {
    const m = /^(.*)_photos$/.exec(f.key);
    if (f.type !== 'photos' || !m || f.gate || !fields.some((x) => x.key === `${m[1]}_applicable`)) continue;
    f.gate = on(`${m[1]}_applicable`, 'yes');
    changed = true;
  }
  return changed;
}

export function alignHouse(sectionKey: string, fields: Field[]): boolean {
  let changed = false;
  for (const [key, g] of Object.entries(HOUSE_FOLLOW_UPS[sectionKey] ?? {})) if (gate(fields, key, g)) changed = true;
  if (photosWithElement(fields)) changed = true;
  if (sectionKey === 'notes' && required(fields, 'major_defects_definitionAck', false)) changed = true;
  if (sectionKey === 'internal_areas' && required(fields, 'roof_cavity_recoatWithin', false)) changed = true;
  return changed;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Commercial and Apartment.

const APPLICABLE = (key: string) => on(key, 'applicable');

/** Internal: the source's Plumbing, Gas and Electrical follow-ups, and the alarm counts only with alarms. */
function internalFollowUps(fields: Field[]): boolean {
  if (!fields.some((f) => f.key === 'plumbing_tapsNormal')) return false;
  const text = (key: string, label: string, g: Gate): Omit<Field, 'order'> => ({ key, type: 'text', label, required: true, gate: g, sectionLetter: sectionOf(fields, g.fieldKey) });
  const steps = [
    add(fields, 'plumbing_tapsNormal', text('plumbing_whichFailed', 'If no, which failed?', on('plumbing_tapsNormal', 'no'))),
    add(fields, 'plumbing_waterHammer', text('plumbing_whichTaps', 'If yes, which taps?', on('plumbing_waterHammer', 'yes'))),
    add(fields, 'plumbing_drainsNormal', text('plumbing_whichDrainFailed', 'If no, which failed?', on('plumbing_drainsNormal', 'no'))),
    add(fields, 'plumbing_waterLeaks', text('plumbing_leakWhere', 'If yes, where?', on('plumbing_waterLeaks', 'yes'))),
    add(fields, 'gas_detectedLeaks', text('gas_leakLocation', 'If yes, specify appliance / location', on('gas_detectedLeaks', 'yes'))),
    add(fields, 'gas_appliancesOperated', text('gas_whichFailed', 'If no, which failed?', on('gas_appliancesOperated', 'no'))),
    add(fields, 'electrical_appliancesOperated', text('electrical_whichFailed', 'If no, which ones failed?', on('electrical_appliancesOperated', 'no'))),
    gate(fields, 'electrical_batteryAlarmsCount', on('electrical_batteryAlarms', 'yes')),
    gate(fields, 'electrical_hardwiredCount', on('electrical_hardwiredAlarms', 'yes')),
  ];
  return steps.some(Boolean);
}

const sectionOf = (fields: Field[], key: string): string | undefined => fields.find((f) => f.key === key)?.sectionLetter as string | undefined;

/** Notes: the source's "If unsound" / "If major defects" boxes, NOTES and Client list; Dilapidation's questions optional or gone. */
function notesFromSource(fields: Field[]): boolean {
  if (!fields.some((f) => f.key === 'structural_structurallySound')) return false;
  const steps = [
    add(fields, 'structural_structurallySound', {
      key: 'structural_describe', type: 'textarea', label: 'If unsound, confirm the defects as identified in the body of your report', required: true,
      gate: on('structural_structurallySound', 'no'), sectionLetter: sectionOf(fields, 'structural_structurallySound'),
    }),
    add(fields, 'majordefects_freeOfMajorDefects', {
      key: 'majordefects_describe', type: 'textarea', label: 'If major defects, confirm the issues as identified in the body of your report', required: true,
      gate: on('majordefects_freeOfMajorDefects', 'no'), sectionLetter: sectionOf(fields, 'majordefects_freeOfMajorDefects'),
    }),
    required(fields, 'movement', false),
    required(fields, 'value', false),
    required(fields, 'hasDamage', false),
    required(fields, 'additionalNotes', false),
  ];
  const post = fields.findIndex((f) => f.key === 'postProject');
  if (post >= 0) {
    fields.splice(post, 1);
    renumber(fields);
    steps.push(true);
  }
  const before = fields.some((f) => f.key === 'generalComments') ? 'generalComments' : null;
  const lastKey = before ? fields[fields.findIndex((f) => f.key === before) - 1]?.key ?? null : fields[fields.length - 1]?.key ?? null;
  steps.push(add(fields, lastKey, { key: 'notes_notes', type: 'textarea', label: 'Notes', sectionLetter: 'Notes & Client List' }));
  steps.push(
    add(fields, 'notes_notes', {
      key: 'notes_clientList', type: 'pill-select', label: 'Client list of issues', sectionLetter: 'Notes & Client List',
      options: opts(['not_applicable', 'Not applicable'], ['attached_responses_provided_next_to_each_client_item', 'Attached — responses provided next to each client item']),
    }),
  );
  return steps.some(Boolean);
}

/** Description: the source's questions ahead of the photos; the photos other than the front elevation optional. */
function descriptionFromSource(propertyType: string, fields: Field[]): boolean {
  if (!fields.some((f) => f.key === 'front_elevation')) return false;
  const steps: boolean[] = [];
  for (const f of fields) if (f.type === 'photos' && f.key !== 'front_elevation' && f.required) steps.push(required(fields, f.key, false));
  const other = (key: string): Omit<Field, 'order'> => ({ key: `${key}Other`, type: 'textarea', label: 'If Other — please specify', required: true, gate: onAny(key, ['other']) });
  const built: Omit<Field, 'order'> = { key: 'builtAround', type: 'text', label: 'Built around — year or decade', required: true, placeholder: 'e.g. 1985 or 1980s' };
  if (propertyType === 'commercial_properties') {
    steps.push(
      add(fields, null, {
        key: 'commercialType', type: 'pill-select', label: 'Commercial', required: true,
        options: opts(['retail_shop', 'Retail shop'], ['offices', 'Offices'], ['warehouse', 'Warehouse'], ['factory', 'Factory'], ['other', 'Other']),
      }),
      add(fields, 'commercialType', other('commercialType')),
      add(fields, 'commercialTypeOther', {
        key: 'design', type: 'pill-select', label: 'Design', required: true,
        options: opts(['single_storey', 'Single storey'], ['double_storey', 'Double storey'], ['triple_storey', 'Triple storey'], ['split_level', 'Split level'], ['with_mezzanine_floor', 'With mezzanine floor'], ['other', 'Other']),
      }),
      add(fields, 'design', other('design')),
      add(fields, 'designOther', built),
    );
  } else {
    steps.push(
      add(fields, null, {
        key: 'design', type: 'pill-select', label: 'Apartment', required: true,
        options: opts(['single_storey', 'Single storey'], ['double_storey', 'Double storey'], ['other', 'Other']),
      }),
      add(fields, 'design', other('design')),
      add(fields, 'designOther', built),
      add(fields, 'builtAround', { key: 'renovations', type: 'yesno', label: 'Renovations?', required: true, options: YES_NO }),
    );
  }
  return steps.some(Boolean);
}

/** Commercial Roof: no-safe-access answers, recoating choices, cleaning questions, valley irons, chimney flashing wording. */
function commercialRoof(fields: Field[]): boolean {
  if (!fields.some((f) => f.key === 'roofcov_roofShape')) return false;
  const assessed = onAny('roofcov_applicability', ['applicable', 'limited_observations']);
  const steps = [
    add(fields, null, {
      key: 'roofcov_applicability', type: 'pill-select', label: 'Applicability', required: true, sectionLetter: sectionOf(fields, 'roofcov_roofShape'),
      options: opts(
        ['applicable', 'Assessed'],
        ['no_safe_access_flat', 'Due to OH&S there was no safe access and the flat/low pitch roof design could not be observed from the ground'],
        ['limited_observations', 'Due to OH&S there was no safe access. From limited observations the following details are noted'],
      ),
    }),
  ];
  for (const f of fields) if (/^roofcov_/.test(f.key) && !['roofcov_applicability', 'roofcov_recoatWithin'].includes(f.key) && f.type !== 'damage-list') steps.push(gate(fields, f.key, assessed));
  const within = (key: string, opener: string, item: string, label: string): Omit<Field, 'order'> => ({
    key, type: 'pill-select', label, required: true, gate: onAny(opener, [item]), sectionLetter: sectionOf(fields, opener),
    options: opts(['1_to_2_years', '1 to 2 years'], ['3_to_5_years', '3 to 5 years']),
  });
  steps.push(
    add(fields, 'roofcov_checks0', within('roofcov_recoatWithin', 'roofcov_checks0', 'item3', 'Recoating required within')),
    add(fields, 'roofcavity_checks0', within('roofcavity_recoatWithin', 'roofcavity_checks0', 'item5', 'Re-coating of roof tiles may need to be considered in the next')),
    add(fields, 'guttersvalleys_requires', {
      key: 'guttersvalleys_gutterCleaning', type: 'yesno', label: 'Gutters need to be cleaned?', required: true, options: YES_NO,
      gate: APPLICABLE('guttersvalleys_applicability'), sectionLetter: sectionOf(fields, 'guttersvalleys_requires'),
    }),
    add(fields, 'guttersvalleys_valleysCondition', {
      key: 'guttersvalleys_valleysCleaning', type: 'yesno', label: 'Valleys need to be cleaned?', options: YES_NO,
      gate: APPLICABLE('guttersvalleys_applicability'), sectionLetter: sectionOf(fields, 'guttersvalleys_valleysCondition'),
    }),
    add(fields, 'guttersvalleys_checks0', {
      key: 'guttersvalleys_valleyIrons', type: 'pill-select', label: 'The valley irons are rusted and need', required: true,
      gate: onAny('guttersvalleys_checks0', ['item4']), sectionLetter: sectionOf(fields, 'guttersvalleys_checks0'),
      options: opts(['maintenance', 'Maintenance'], ['to_be_replaced', 'To be replaced']),
    }),
  );
  const flashing = fields.find((f) => f.key === 'chimneys_checks0')?.options?.find((o) => o.value === 'item0');
  const wording = 'Flashing around chimney needs attention – consult a plumber';
  if (flashing && flashing.label !== wording) {
    flashing.label = wording;
    steps.push(true);
  }
  return steps.some(Boolean);
}

function commercialSection(sectionKey: string, fields: Field[]): boolean {
  const steps: boolean[] = [];
  if (sectionKey === 'job-info') steps.push(gate(fields, 'additionsExtensionsAt', on('additionsExtensions', 'yes')));
  if (sectionKey === 'roof_chimneys') steps.push(commercialRoof(fields));
  if (sectionKey === 'driveway' || sectionKey === 'paving_paths') {
    const p = sectionKey === 'driveway' ? 'pp_driveway' : 'pp_paving';
    const letter = sectionOf(fields, `${p}_applicability`);
    steps.push(
      add(fields, `${p}_material`, { key: `${p}_condition`, type: 'color-select', label: 'Condition', required: true, options: CONDITION, gate: APPLICABLE(`${p}_applicability`), sectionLetter: letter }),
      add(fields, `${p}_condition`, defectList(`${p}_damages`, `${p}_condition`, { sectionLetter: letter })),
    );
    if (p === 'pp_paving') {
      steps.push(add(fields, 'pp_paving_checks0', { key: 'pp_paving_settlementWhere', type: 'text', label: 'Where?', required: true, gate: onAny('pp_paving_checks0', ['item3']), sectionLetter: letter }));
    }
  }
  if (sectionKey === 'retaining_walls' && fields.some((f) => f.key === 'pp_retaining_applicability')) {
    const t = 'Trees';
    steps.push(
      add(fields, 'pp_retaining_applicability', {
        key: 'pp_retaining_location', type: 'text', label: 'There are retaining walls at', required: true, gate: APPLICABLE('pp_retaining_applicability'), sectionLetter: sectionOf(fields, 'pp_retaining_applicability'),
      }),
      add(fields, 'pp_retaining_photos', { key: 'trees_present', type: 'yesno', label: 'Are there trees and/or vegetation?', required: true, options: YES_NO, sectionLetter: t }),
      add(fields, 'trees_present', { key: 'trees_affectFoundations', type: 'yesno', label: 'Do they currently affect the foundations?', required: true, options: YES_NO, gate: on('trees_present', 'yes'), sectionLetter: t }),
      add(fields, 'trees_affectFoundations', { key: 'trees_describe', type: 'textarea', label: 'If yes, describe location and concerns', required: true, gate: on('trees_affectFoundations', 'yes'), sectionLetter: t }),
      add(fields, 'trees_describe', {
        key: 'trees_checks0', type: 'chip-multiselect', label: 'Observations', gate: on('trees_present', 'yes'), sectionLetter: t,
        options: opts(
          ['item0', 'Trees/shrubs close to the main structure may affect foundations in future – suggest they be cut back or removed'],
          ['item1', 'Trees/shrubs overhanging the roof or in contact with the main structure – suggest cut back or removal'],
        ),
      }),
      add(fields, 'trees_checks0', { key: 'trees_comments', type: 'textarea', label: 'Comments', gate: on('trees_present', 'yes'), sectionLetter: t }),
      add(fields, 'trees_comments', { key: 'trees_photos', type: 'photos', label: 'Photos', required: true, gate: on('trees_present', 'yes'), sectionLetter: t }),
    );
  }
  // The pool is asked in Pool / Spa on the current form (in Elevations on an earlier one): wherever its questions are.
  if (sectionKey === 'elevations' || sectionKey === 'pool_spa') {
    steps.push(add(fields, 'pool_checks0', { key: 'pool_areasOfConcern', type: 'text', label: 'The areas of concern are', required: true, gate: onAny('pool_checks0', ['item1']), sectionLetter: sectionOf(fields, 'pool_checks0') }));
  }
  if (sectionKey === 'garage_carport_sheds') {
    steps.push(add(fields, 'carport_frame', { key: 'carport_hardstand', type: 'yesno', label: 'Concrete slab hardstand', required: true, options: YES_NO, gate: APPLICABLE('carport_applicability'), sectionLetter: sectionOf(fields, 'carport_frame') }));
  }
  return steps.some(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Apartment. Its app shows Job Information, Description, External (elevations), Roof, Internal, Common Areas (the paving_paths
// slot) and Structural & Safety only -- its Driveway, Fences, Garage, Pool and Retaining Walls sections are never shown, so they are
// left alone and the source's items go where the inspector sees them.

/** The sections an Apartment inspection shows. */
export const APARTMENT_SHOWN = ['job-info', 'description', 'elevations', 'roof_chimneys', 'internal_areas', 'paving_paths', 'notes'];

const yesNoNa = (key: string, label: string, letter: string): Omit<Field, 'order'> => ({ key, type: 'yesno', label, required: true, options: YES_NO_NA, sectionLetter: letter });
const tickList = (key: string, label: string, g: Gate, letter: string, labels: string[]): Omit<Field, 'order'> => ({
  key, type: 'chip-multiselect', label, gate: g, sectionLetter: letter, options: labels.map((l, i) => ({ value: `item${i}`, label: l })),
});

/** Common Areas: the source's Driveway, External paving, Pool / Spa and Fences (Foyer, Letterboxes / Lift, Meeting rooms, Gymnasium
 * and Roof Terrace are already areas of Internal). */
export function commonAreas(): Field[] {
  const D = 'Driveway', P = 'External Paving', S = 'Pool / Spa', F = 'Fences';
  const d = on('driveway_present', 'yes'), p = on('paving_present', 'yes'), s = on('pool_present', 'yes'), f = on('fences_present', 'yes');
  const cond = (key: string, g: Gate, letter: string): Omit<Field, 'order'> => ({ key, type: 'color-select', label: 'Condition', required: true, options: CONDITION, gate: g, sectionLetter: letter });
  const list: Omit<Field, 'order'>[] = [
    yesNoNa('driveway_present', 'Is there a driveway?', D),
    { key: 'driveway_construction', type: 'pill-select', label: 'Constructed of', required: true, gate: d, sectionLetter: D, options: opts(['concrete', 'Concrete'], ['other', 'Other']) },
    { key: 'driveway_constructionOther', type: 'textarea', label: 'If Other — please specify', required: true, gate: onAny('driveway_construction', ['other']), sectionLetter: D },
    cond('driveway_condition', d, D),
    defectList('driveway_damages', 'driveway_condition', { sectionLetter: D }),
    tickList('driveway_checks0', 'Observations', d, D, ['Minor cracking', 'Typical wear and tear', 'Major cracking or subsidence that may cause a tripping hazard', 'Add to Safety matters']),
    { key: 'driveway_photos', type: 'photos', label: 'Photos', gate: d, sectionLetter: D },
    yesNoNa('paving_present', 'Is there external paving?', P),
    { key: 'paving_construction', type: 'text', label: 'Constructed of', required: true, gate: p, sectionLetter: P },
    cond('paving_condition', p, P),
    defectList('paving_damages', 'paving_condition', { sectionLetter: P }),
    tickList('paving_checks0', 'Observations', p, P, ['Minor cracking', 'Typical wear and tear', 'Significant cracking or subsidence that may cause a tripping hazard', 'Add to Safety matters']),
    { key: 'paving_comments', type: 'textarea', label: 'Comments', sectionLetter: P },
    { key: 'paving_photos', type: 'photos', label: 'Photos', gate: p, sectionLetter: P },
    yesNoNa('pool_present', 'Is there a pool or spa?', S),
    { key: 'pool_type', type: 'chip-multiselect', label: 'There is a', required: true, gate: s, sectionLetter: S, options: opts(['pool', 'Pool'], ['spa', 'Spa']) },
    { key: 'pool_construction', type: 'pill-select', label: 'Constructed of', required: true, gate: s, sectionLetter: S, options: opts(['concrete', 'Concrete'], ['fiberglass', 'Fiberglass'], ['vinyl', 'Vinyl'], ['other', 'Other']) },
    { key: 'pool_constructionOther', type: 'textarea', label: 'If Other — please specify', required: true, gate: onAny('pool_construction', ['other']), sectionLetter: S },
    { key: 'pool_fencingAdequate', type: 'yesno', label: 'The pool / spa fencing appears to be adequate?', required: true, gate: s, sectionLetter: S, options: YES_NO },
    tickList('pool_checks0', 'Pool safety concerns', s, S, [
      'The pool safety barrier is compromised in places',
      'Pool gate/s are not self-latching and do not appear to meet pool regulations',
      'Pool gate does not swing in the correct direction',
      'The latch height of the pool gate is too low',
    ]),
    { key: 'pool_areasOfConcern', type: 'text', label: 'The areas of concern are', required: true, gate: onAny('pool_checks0', ['item0']), sectionLetter: S },
    { key: 'pool_comments', type: 'textarea', label: 'Comments', sectionLetter: S },
    { key: 'pool_photos', type: 'photos', label: 'Photos', gate: s, sectionLetter: S },
    yesNoNa('fences_present', 'Are there fences?', F),
    { key: 'fences_comments', type: 'textarea', label: 'Comments', sectionLetter: F },
    { key: 'fences_photos', type: 'photos', label: 'Photos', gate: f, sectionLetter: F },
  ];
  return list.map((x, i) => ({ ...JSON.parse(JSON.stringify(x)), order: i }) as Field);
}

/** External: the source's Garage (after the Sub-Floor), as the hidden Garage section asked it, with the same keys. */
export function apartmentGarage(fields: Field[]): boolean {
  if (fields.some((f) => f.key === 'carspace_type') || !fields.some((f) => f.key === 'subfloor_applicability')) return false;
  const G = 'Garage / Car Space';
  const has = onAny('carspace_type', ['item0', 'item1']);
  const after = [...fields].reverse().find((f) => f.key.startsWith('subfloor_'))!.key;
  const defs: Omit<Field, 'order'>[] = [
    {
      key: 'carspace_type', type: 'pill-select', label: 'Car space type', required: true, sectionLetter: G,
      options: opts(['item0', 'Garage in basement'], ['item1', 'Car bay in basement'], ['item2', 'No car space allocated to this apartment']),
    },
    { key: 'carspace_condition', type: 'color-select', label: 'General condition', required: true, options: CONDITION, gate: has, sectionLetter: G },
    defectList('carspace_damages', 'carspace_condition', { sectionLetter: G }),
    { key: 'carspace_reqAttention', type: 'yesno', label: 'It requires attention?', required: true, options: YES_NO, gate: has, sectionLetter: G },
    tickList('carspace_checks0', 'Observations', has, G, [
      'Cracking to walls', 'Repairs required', 'Damp visible to external walls', 'Minor cracking to hardstand – monitor from time to time', 'Storage cage in basement',
    ]),
    { key: 'carspace_comments', type: 'textarea', label: 'Comments', gate: has, sectionLetter: G },
    { key: 'carspace_photos', type: 'photos', label: 'Photos', required: true, gate: has, sectionLetter: G },
  ];
  let prev = after;
  for (const def of defs) {
    add(fields, prev, def);
    prev = def.key as string;
  }
  return true;
}

function apartmentSection(sectionKey: string, fields: Field[]): boolean {
  const steps: boolean[] = [];
  if (sectionKey === 'job-info') steps.push(required(fields, 'unitNumber', false), required(fields, 'buildingName', false));
  if (sectionKey === 'elevations') steps.push(apartmentGarage(fields));
  if (sectionKey === 'paving_paths' && !fields.some((f) => f.key === 'driveway_present')) {
    fields.splice(0, fields.length, ...commonAreas());
    steps.push(true);
  }
  return steps.some(Boolean);
}

// ---------------------------------------------------------------------------------------------------------------------------------

export function alignSection(propertyType: string, sectionKey: string, fields: Field[]): boolean {
  const steps: boolean[] = [];
  if (propertyType === 'apartment' && !APARTMENT_SHOWN.includes(sectionKey)) return false;
  if (propertyType === 'residential_house') steps.push(alignHouse(sectionKey, fields));
  else {
    if (propertyType === 'commercial_properties') steps.push(commercialSection(sectionKey, fields));
    else steps.push(apartmentSection(sectionKey, fields));
    if (sectionKey === 'internal_areas') steps.push(internalFollowUps(fields));
    if (sectionKey === 'notes') steps.push(notesFromSource(fields));
    if (sectionKey === 'description') steps.push(descriptionFromSource(propertyType, fields));
  }
  if (sectionKey === 'notes') steps.push(notesOptional(fields));
  steps.push(onceEach(fields), oneOtherBox(fields), commentsOptional(fields));
  return steps.some(Boolean);
}

/** Notes: its "Notes" box and its photos are optional (the source's NOTES is a space to write in; the evidence is in the body). */
export function notesOptional(fields: Field[]): boolean {
  let changed = false;
  for (const f of fields) if ((f.type === 'photos' || f.key === 'notes_notes') && f.required) changed = required(fields, f.key, false) || changed;
  return changed;
}

if (require.main === module) {
  (async () => {
    for (const propertyType of PROPERTY_TYPES) {
      const profile = { inspectionType: 'pre_purchase', propertyType };
      console.log(`== ${profile.inspectionType} / ${profile.propertyType}`);
      await runAlignment(profile, SECTIONS, (sectionKey, fields) => alignSection(propertyType, sectionKey, fields));
    }
  })().catch((e) => {
    console.error(e);
    process.exitCode = 1;
  });
}
