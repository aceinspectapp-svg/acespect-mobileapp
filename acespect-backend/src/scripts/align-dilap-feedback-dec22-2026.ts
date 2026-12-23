// Client feedback of 22 December 2026, the template side, for Dilapidation / Residential House, Commercial, Apartment and Public Assets:
//   3. More answers that mean an item has a defect set its "Any damage / defects?" to Yes and lock it, as an Average or Poor condition
//      already does: "Leaning", "Cracked tiles", a pool fence in Poor condition, a damaged street asset ... (`autoYesWhenAny`, read by the
//      updated apps and website; builds from before it keep the Average / Poor rule). The answers are DEFECT_ANSWERS below, as approved.
//      While the answer is Yes, at least one defect is needed (as today) and every defect needs a description AND a photo ("photos" goes
//      back into `repeat.requiredInEach`; it left on Dec 16 2026, align-dilap-requests-dec16-2026.ts).
//   4. A defect's Location is chosen from the inspection's sections and areas, starting at the one the defect is logged in, with
//      "Other (type your own)" (`areaPicker` on its text box, read by the updated apps and website; older builds keep the text box).
//      The answer is still text, so old locations print as they are. Every defect list of the four report types.
//
// Never a defect: satisfactory with typical wear and tear, fair, new, no visible significant damage, not applicable, typical weathering,
// satisfactory to fair with typical weathering, and -- for now -- "paint is weathered", "surface wear" and "typical weathering and some
// gaps". The last waits on the manager: TYPICAL_WEATHERING_AND_SOME_GAPS_IS_A_DEFECT is the one line to change.
//
// Production templates may have been changed in the template editor since the snapshot, so every field is found by its key, and every
// answer by its value in that field's options. Anything not there is skipped -- never guessed at. Only those four report types are read
// or written.
//
// Idempotent: run it twice and the second run changes nothing. Old inspections keep their answers: nothing is renamed or removed.
//
//   npx tsx src/scripts/align-dilap-feedback-dec22-2026.ts              # dry run against the database (the default): prints what would change
//   npx tsx src/scripts/align-dilap-feedback-dec22-2026.ts --apply      # publish new template versions
//   npx tsx src/scripts/align-dilap-feedback-dec22-2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { isDeepStrictEqual } from 'util';
import type { Field } from './lib/align-helpers';

export const INSPECTION_TYPE = 'dilapidation';
export const PROPERTY_TYPES = ['residential_house', 'commercial_properties', 'apartment', 'public_assets'] as const;
type PropertyType = (typeof PROPERTY_TYPES)[number];

/** The manager's call (Dec 2026): true makes "Typical weathering and some gaps" on a fence or retaining wall a defect. */
export const TYPICAL_WEATHERING_AND_SOME_GAPS_IS_A_DEFECT = false;
const SOME_GAPS = TYPICAL_WEATHERING_AND_SOME_GAPS_IS_A_DEFECT ? ['typical_weathering_and_some_gaps'] : [];

const WORSE = ['average', 'poor'];
const DAMAGE_SUMMARY = ['several_minor_gaps_and_cracks', 'multiple_items_of_damage_throughout'];
const CLADDING = ['paint_is_flaking_from_sections', 'timber_is_cracked', 'decay_to_some_boards']; // not "paint is weathered"
const WINDOWS_DOORS = ['paint_flaking_from_timber', 'gaps_at_windows_cladding', 'broken_glazing', 'decay_to_some_frames_or_sashes', 'door_delaminating'];
const EAVES = ['water_stains', 'dark_mould', 'gaps_at_sheet_joins', 'gaps_at_quads'];
const DOWNPIPES = ['sagging_or_loose', 'not_connected_to_stormwater_system'];
const ROOF = ['some_surface_rust', 'cracked_tiles', 'gaps_at_flashings', 'gaps_cracking_to_chimney_brickwork', 'chimney_appears_unstable'];

/**
 * A street asset (Public Assets elevations) that prints -- its count is a number, not Nil -- with a defect noted (anything but OK) or in
 * Average or Poor condition. Its values are read from the asset's own options.
 */
export const STREET_ASSETS = { key: 'assets', reason: 'a street asset is damaged or in Average or Poor condition' } as const;

type Entry = { key: string; equals: string[] };
/**
 * The answers that mean a defect, by report type and section, as approved (Step 0, Dec 22 2026). `key` is the question's key on the item,
 * after its area's prefix ("damageSummary" is "wh_damageSummary" in the warehouse). A value missing from a field's options is not used.
 */
export const DEFECT_ANSWERS: Record<PropertyType, Record<string, Entry[]>> = {
  residential_house: {
    elevations: [
      { key: 'damageSummary', equals: DAMAGE_SUMMARY },
      { key: 'cladding', equals: CLADDING },
      { key: 'windowsDoors', equals: WINDOWS_DOORS },
      { key: 'eaves', equals: [...EAVES, 'cracked'] },
      { key: 'downpipesGutters', equals: ['rusted', ...DOWNPIPES] },
    ],
    garage_carport_sheds: [
      { key: 'cladding', equals: ['paint_is_flaking_from_sections', 'timber_is_cracked', 'there_is_decay_to_some_boards'] },
      { key: 'windowsDoors', equals: WINDOWS_DOORS },
      { key: 'eaves', equals: [...EAVES, 'broken_or_cracked_eave_linings'] },
      { key: 'downpipesGutters', equals: [...DOWNPIPES, 'rust'] },
    ],
    fences: [{ key: 'conditionDetails', equals: ['decayed', 'loose_or_missing_palings', 'leaning', ...SOME_GAPS] }],
    retaining_walls: [{ key: 'conditionDetails', equals: ['decayed', 'loose_or_missing_palings', 'leaning', ...SOME_GAPS] }],
    internal_areas: [{ key: 'damageSummary', equals: DAMAGE_SUMMARY }],
    roof_chimneys: [
      { key: 'generalCondition', equals: ROOF },
      { key: 'chimneyCondition', equals: WORSE },
    ],
    pool_spa: [
      { key: 'pavingCondition', equals: WORSE },
      { key: 'fenceCondition', equals: WORSE },
    ],
  },
  commercial_properties: {
    elevations: [
      { key: 'damageSummary', equals: DAMAGE_SUMMARY },
      { key: 'cladding', equals: CLADDING },
      { key: 'windowsDoors', equals: WINDOWS_DOORS },
      { key: 'downpipesGutters', equals: ['rusted', ...DOWNPIPES] },
    ],
    garage_carport_sheds: [
      { key: 'cladding', equals: CLADDING },
      { key: 'windowsDoors', equals: WINDOWS_DOORS },
      { key: 'downpipesGutters', equals: ['rusted', ...DOWNPIPES] },
    ],
    fences: [{ key: 'conditionDetails', equals: ['decayed', 'loose_or_missing_palings', 'leaning', ...SOME_GAPS] }],
    retaining_walls: [{ key: 'conditionDetails', equals: ['decayed', 'leaning', ...SOME_GAPS] }],
    internal_areas: [
      // Warehouse, production, hardstand and production floor ...
      { key: 'damageSummary', equals: DAMAGE_SUMMARY },
      // ... and the warehouse roof underside, whose "Observations" share the key.
      { key: 'damageSummary', equals: ['water_stains', 'cracks_and_gaps', 'items_of_damage_throughout'] },
    ],
    pool_spa: [{ key: 'damageSummary', equals: ['several_minor_cracks_and_gaps', 'items_of_damage_throughout'] }], // offices & staff facilities
    roof_chimneys: [{ key: 'generalObservations', equals: ['some_surface_rust', 'gaps_at_flashings', 'gaps_cracking_to_chimney_brickwork', 'chimney_appears_unstable'] }],
  },
  apartment: {
    elevations: [
      { key: 'alsoNoted', equals: ['paint_is_peeling_from_weatherboards', 'downpipe_is_not_connected_to_the_stormwater_system', 'eaves_have_water_stains', 'eaves_have_mould'] },
    ],
    retaining_walls: [{ key: 'details', equals: ['there_is_some_decay', 'the_wall_is_bowed', 'the_wall_is_leaning'] }],
    roof_chimneys: [
      { key: 'with', equals: ['some_surface_rust', 'cracked_tiles', 'gaps_at_flashings', 'loose_sheets'] },
      { key: 'lowerCondition', equals: WORSE },
      { key: 'chimneyCondition', equals: WORSE },
      { key: 'chimneyWith', equals: ['gaps_and_cracking_to_the_brickwork', 'loose_flashings'] },
    ],
  },
  public_assets: {
    elevations: [], // each part's street assets (STREET_ASSETS)
    paving_paths: [{ key: 'defects', equals: ['trip_hazard', 'settlement'] }], // not "surface wear"
    internal_areas: [{ key: 'moistureObservations', equals: ['staining', 'musty_odour'] }],
  },
};

export interface SectionResult {
  changes: string[];
  skipped: string[];
}

type Match = { fieldKey: string; equals: string[] };
export type AutoYesRule = { fieldKey: string; equals?: string[]; rows?: { when?: Match; anyOf: Match[] }; reason?: string };
type Repeat = { requireWhen?: Match; requiredInEach?: string[]; [k: string]: unknown };

const QUESTION = /(^|_)hasDefects$/;

/** Sets a property, noting the change. Not compared as text: Postgres gives a JSON object's keys back in its own order. */
function set(target: Record<string, unknown>, prop: string, value: unknown, out: SectionResult, what: string): void {
  if (isDeepStrictEqual(target[prop], value)) return;
  if (value === undefined) delete target[prop];
  else target[prop] = value;
  out.changes.push(what);
}

const valuesOf = (f: Field | undefined): string[] => (f?.options ?? []).map((o) => o.value);

/** The street-asset rule of a Public Assets part, from its asset list's own options; null when the list is not as expected. */
function streetAssetRule(list: Field): AutoYesRule | null {
  const item = (key: string) => list.itemFields?.find((f) => f.key === key);
  const counted = (item('count')?.options ?? []).filter((o) => Number(o.label) > 0).map((o) => o.value);
  const defects = valuesOf(item('defectKind')).filter((v) => v !== 'ok');
  const worse = valuesOf(item('condition')).filter((v) => WORSE.includes(v));
  if (!counted.length || !defects.length || !worse.length) return null;
  return {
    fieldKey: list.key,
    rows: { when: { fieldKey: 'count', equals: counted }, anyOf: [{ fieldKey: 'defectKind', equals: defects }, { fieldKey: 'condition', equals: worse }] },
    reason: STREET_ASSETS.reason,
  };
}

function alignLevel(fields: Field[], entries: Entry[], streetAssets: boolean, where: string, used: Set<string>, out: SectionResult): void {
  for (const q of fields) {
    if (q.type !== 'yesno' || !QUESTION.test(q.key)) continue;
    const prefix = q.key.replace(/hasDefects$/, '');
    const list = fields.find((f) => f.type === 'damage-list' && (f.gate as { fieldKey?: string } | undefined)?.fieldKey === q.key);
    if (!list) {
      out.skipped.push(`${where}${q.key}: no defect list opens on it`);
      continue;
    }
    // 3a. The answers that mean a defect. The Notes have no condition and get none.
    if (q.autoYesWhen) {
      const rules: AutoYesRule[] = [];
      for (const f of fields) {
        if (!f.key.startsWith(prefix) || f === q) continue;
        const key = f.key.slice(prefix.length);
        const options = new Set(valuesOf(f));
        const equals = [...new Set(entries.filter((e) => e.key === key).flatMap((e) => e.equals))].filter((v) => options.has(v));
        for (const v of equals) used.add(`${key}=${v}`);
        if (equals.length) rules.push({ fieldKey: f.key, equals });
        if (streetAssets && key === STREET_ASSETS.key && f.type === 'repeating-group') {
          const rule = streetAssetRule(f);
          if (rule) {
            rules.push(rule);
            used.add(STREET_ASSETS.key);
          } else out.skipped.push(`${where}${f.key}: street assets are not as expected (count / defect / condition)`);
        }
      }
      const was = q.autoYesWhenAny;
      set(q as Record<string, unknown>, 'autoYesWhenAny', rules.length ? rules : undefined, out, rules.length
        ? `${where}${q.key}: also Yes on ${rules.map((r) => (r.rows ? `${r.fieldKey} (a damaged asset)` : `${r.fieldKey} ${r.equals!.join(' / ')}`)).join('; ')}${was ? ' (replaces the earlier list)' : ''}`
        : `${where}${q.key}: autoYesWhenAny removed`);
    }
    // 3b. Every defect needs a description and a photo while the answer is Yes.
    const repeat = list.repeat as Repeat | undefined;
    const photos = list.itemFields?.find((f) => f.key === 'photos' && f.type === 'photos');
    if (!repeat?.requireWhen) out.skipped.push(`${where}${list.key}: does not need a defect on Yes`);
    else if (!photos) out.skipped.push(`${where}${list.key}: a defect has no photos to take`);
    else if (!(repeat.requiredInEach ?? []).includes('photos')) {
      set(repeat as Record<string, unknown>, 'requiredInEach', [...(repeat.requiredInEach ?? []), 'photos'], out, `${where}${list.key}: every defect needs a photo`);
    }
  }
  // 4. A defect's Location from the inspection's sections and areas.
  for (const list of fields.filter((f) => f.type === 'damage-list')) {
    const location = list.itemFields?.find((f) => f.key === 'location');
    if (!location) out.skipped.push(`${where}${list.key}: a defect has no location`);
    else if (location.type !== 'text') out.skipped.push(`${where}${list.key}.location: is ${location.type}, not a text box`);
    else set(location as Record<string, unknown>, 'areaPicker', true, out, `${where}${list.key}.location: chosen from the sections and areas`);
  }
  for (const f of fields) if (f.type === 'repeating-group' && f.itemFields) alignLevel(f.itemFields, entries, streetAssets, `${where}${f.key}.`, used, out);
}

/** Applies every change to one section's fields, in place. */
export function alignFeedback(propertyType: string, sectionKey: string, fields: Field[]): SectionResult {
  const out: SectionResult = { changes: [], skipped: [] };
  const entries = DEFECT_ANSWERS[propertyType as PropertyType]?.[sectionKey] ?? [];
  const streetAssets = propertyType === 'public_assets' && sectionKey === 'elevations';
  const used = new Set<string>();
  alignLevel(fields, entries, streetAssets, '', used, out);
  for (const e of entries) for (const v of e.equals) if (!used.has(`${e.key}=${v}`)) out.skipped.push(`${e.key} "${v}": not an answer on this form`);
  if (streetAssets && !used.has(STREET_ASSETS.key)) out.skipped.push('street assets: none found');
  return out;
}

export function assertProfile(row: { inspectionType: string; propertyType: string }): void {
  if (row.inspectionType !== INSPECTION_TYPE || !(PROPERTY_TYPES as readonly string[]).includes(row.propertyType)) {
    throw new Error(`refusing to touch ${row.inspectionType}/${row.propertyType}: not one of this script's report types`);
  }
}

function printResult(name: string, r: SectionResult, version: string): void {
  console.log(`\n## ${name} ${version}`);
  for (const c of r.changes) console.log(`  ${c}`);
  for (const s of r.skipped) console.log(`  (skipped) ${s}`);
}

interface SnapshotRow {
  inspectionType: string;
  propertyType: string;
  sectionKey: string;
  version: number;
  fields: Field[];
}

async function main(): Promise<void> {
  const mode = process.argv.includes('--snapshot') ? 'snapshot' : process.argv.includes('--apply') ? 'apply' : 'dry-run';
  console.log(`align-dilap-feedback-dec22-2026 (${mode}) -- ${INSPECTION_TYPE}: ${PROPERTY_TYPES.join(', ')}`);

  if (mode === 'snapshot') {
    const path = join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json');
    const rows: SnapshotRow[] = JSON.parse(readFileSync(path, 'utf-8'));
    // Only the latest version of each section is the template; older rows are history.
    const latest = new Map<string, SnapshotRow>();
    for (const row of rows) {
      if (row.inspectionType !== INSPECTION_TYPE || !(PROPERTY_TYPES as readonly string[]).includes(row.propertyType)) continue;
      const key = `${row.propertyType}|${row.sectionKey}`;
      if (!latest.has(key) || latest.get(key)!.version < row.version) latest.set(key, row);
    }
    let n = 0;
    for (const row of latest.values()) {
      assertProfile(row);
      const r = alignFeedback(row.propertyType, row.sectionKey, row.fields);
      if (!r.changes.length) continue;
      row.version += 1;
      n += 1;
      printResult(`${row.propertyType} ${row.sectionKey}`, r, `v${row.version - 1} -> v${row.version}`);
    }
    if (n > 0) writeFileSync(path, JSON.stringify(rows, null, 2) + '\n');
    console.log(`\n${n} section(s) updated in ${path}`);
    return;
  }

  // Database: work on whatever is PUBLISHED now, so later edits made in the template editor are kept.
  const { prisma } = await import('../lib/prisma');
  const admin = mode === 'apply' ? await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' } }) : null;
  if (mode === 'apply' && !admin) throw new Error('no ADMIN user found');
  let changed = 0;
  for (const propertyType of PROPERTY_TYPES) {
    const profile = { inspectionType: INSPECTION_TYPE, propertyType };
    const published = await prisma.inspectionTemplate.findMany({ where: { ...profile, status: 'PUBLISHED' }, orderBy: [{ sectionKey: 'asc' }, { version: 'desc' }] });
    const seen = new Set<string>();
    for (const row of published) {
      if (seen.has(row.sectionKey)) continue;
      seen.add(row.sectionKey);
      assertProfile(row);
      const fields = JSON.parse(JSON.stringify(row.fields)) as Field[];
      const r = alignFeedback(propertyType, row.sectionKey, fields);
      if (!r.changes.length) {
        if (r.skipped.length) printResult(`${propertyType} ${row.sectionKey}`, r, `v${row.version} (nothing to change)`);
        continue;
      }
      changed += 1;
      const where = { ...profile, sectionKey: row.sectionKey };
      const latest = await prisma.inspectionTemplate.findFirst({ where, orderBy: { version: 'desc' }, select: { version: true } });
      const next = Math.max(row.version, latest?.version ?? 0) + 1;
      printResult(`${propertyType} ${row.sectionKey}`, r, `v${row.version} -> ${mode === 'apply' ? 'publishing' : 'would publish'} v${next}`);
      if (mode !== 'apply') continue;
      await prisma.$transaction(async (tx) => {
        await tx.inspectionTemplate.updateMany({ where: { ...where, status: 'PUBLISHED' }, data: { status: 'ARCHIVED' } });
        await tx.inspectionTemplate.create({
          data: {
            ...where,
            name: row.name,
            version: next,
            status: 'PUBLISHED',
            publishedAt: new Date(),
            fields: fields as object,
            ...(row.layout ? { layout: row.layout as object } : {}),
            createdById: admin!.id,
          },
        });
      });
    }
  }
  console.log(`\n${changed} section(s) ${mode === 'apply' ? 'published' : 'would change (dry run -- add --apply to publish)'}.`);
  await prisma.$disconnect();
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
