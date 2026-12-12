// Dilapidation / Residential House form changes from the client's December 2026 feedback:
//   1. Elevations: the cladding, windows & doors and eaves questions (and their photos) were removed here by mistake (Dec 13 2026). They
//      are no longer removed: REMOVE_ELEVATION_ITEMS is off, and align-dilap-inspector-requests-dec2026.ts puts them back.
//   2. Fences: "Colorbond" is a fence material. (The roof covering already has it.)
//   3. Photos come straight above the condition question in Elevations, Fences, Garage, Rooms, Paving, Retaining Walls and Roof.
//   4. Every condition + damages item gets an optional "No defects observed?" (noDefects) question, shown only when the condition
//      is "Satisfactory with typical wear and tear" or "New". The damages list stays optional for those conditions, as it already is.
//
// Production templates may have been changed in the template editor since the snapshot, so every field is found by its key, never by
// its position. A section or field that is not there, or is already as wanted, is skipped and listed -- never guessed at.
// Only Dilapidation / Residential House is ever read or written.
//
// Idempotent: run it twice and the second run changes nothing. Old inspections keep their answers: no key is renamed, and the removed
// Elevations questions are still read by the website for inspections that answered them (acespect-web/src/web/retiredFields.ts).
//
//   npx tsx src/scripts/align-dilap-house-dec2026.ts              # dry run against the database (the default): prints what would change
//   npx tsx src/scripts/align-dilap-house-dec2026.ts --apply      # publish new template versions
//   npx tsx src/scripts/align-dilap-house-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with. Inspectors see the change after they accept the template update in the app.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { Field, Option } from './lib/align-helpers';

export const PROFILE = { inspectionType: 'dilapidation', propertyType: 'residential_house' } as const;

export const SECTIONS = [
  'elevations',
  'fences',
  'garage_carport_sheds',
  'internal_areas',
  'paving_paths',
  'retaining_walls',
  'roof_chimneys',
  'driveway',
  'pool_spa',
  'custom_structure',
] as const;

/** Elevations questions the client no longer wants (Elevations only). */
/** Off: the client wants these Elevations questions after all (Dec 13 2026). */
export const REMOVE_ELEVATION_ITEMS = false;
export const ELEVATION_REMOVALS = ['cladding', 'claddingPhotos', 'windowsDoors', 'windowsDoorsPhotos', 'eaves', 'eavesPhotos'] as const;

/** Where the photos move to: [section, repeating group (null = the section's own fields), condition field]. */
const PHOTO_MOVES: Record<string, { group: string; condition: string }> = {
  elevations: { group: 'sides', condition: 'condition' },
  fences: { group: 'items', condition: 'condition' },
  garage_carport_sheds: { group: 'structures', condition: 'wallsCondition' },
  internal_areas: { group: 'rooms', condition: 'generalCondition' },
  paving_paths: { group: 'areas', condition: 'condition' },
  retaining_walls: { group: 'items', condition: 'condition' },
  roof_chimneys: { group: 'sections', condition: 'condition' },
};

/** The condition + damages scope of each section: its repeating group, or null for the section's own fields. */
const DEFECT_SCOPES: Record<string, string | null> = {
  elevations: 'sides',
  fences: 'items',
  garage_carport_sheds: 'structures',
  internal_areas: 'rooms',
  paving_paths: 'areas',
  retaining_walls: 'items',
  roof_chimneys: 'sections',
  driveway: null,
  pool_spa: null,
  custom_structure: null,
};

export const NO_DEFECT_CONDITIONS = ['satisfactory_with_typical_wear_and_tear', 'new'];
const COLORBOND: Option = { label: 'Colorbond', value: 'colorbond' };

export interface SectionResult {
  changes: string[];
  skipped: string[];
}

const keys = (fields: Field[]): string => fields.map((f) => f.key).join(', ');
const renumber = (fields: Field[]): void => fields.forEach((f, i) => (f.order = i));
/** Fields as they are listed in the form: by `order`, ties kept in array order. */
const sortByOrder = (fields: Field[]): void => {
  const indexed = fields.map((f, i) => ({ f, i }));
  indexed.sort((a, b) => (a.f.order ?? 0) - (b.f.order ?? 0) || a.i - b.i);
  fields.splice(0, fields.length, ...indexed.map((x) => x.f));
};

/** The fields of a scope: the section's own (group null) or a repeating group's item fields, found by key. */
function scopeFields(fields: Field[], group: string | null): Field[] | undefined {
  if (group === null) return fields;
  const g = fields.find((f) => f.key === group);
  return g?.type === 'repeating-group' ? g.itemFields : undefined;
}

function removeElevationFields(fields: Field[], out: SectionResult): void {
  const inner = scopeFields(fields, 'sides');
  if (!inner) return void out.skipped.push('elevations.sides not found: removals skipped');
  sortByOrder(inner);
  for (const key of ELEVATION_REMOVALS) {
    const at = inner.findIndex((f) => f.key === key);
    if (at < 0) {
      out.skipped.push(`elevations.sides.${key}: not there (already removed)`);
      continue;
    }
    inner.splice(at, 1);
    out.changes.push(`- elevations.sides.${key} removed`);
  }
  renumber(inner);
}

function addColorbond(fields: Field[], out: SectionResult): void {
  const material = scopeFields(fields, 'items')?.find((f) => f.key === 'material');
  if (!material?.options) return void out.skipped.push('fences.items.material not found: Colorbond skipped');
  if (material.options.some((o) => o.value === COLORBOND.value || o.label.toLowerCase() === 'colorbond')) {
    return void out.skipped.push('fences.items.material: Colorbond already an option');
  }
  material.options.push({ ...COLORBOND });
  out.changes.push('+ fences.items.material option "Colorbond"');
}

function movePhotos(sectionKey: string, fields: Field[], out: SectionResult): void {
  const move = PHOTO_MOVES[sectionKey];
  if (!move) return;
  const where = `${sectionKey}.${move.group}`;
  const inner = scopeFields(fields, move.group);
  if (!inner) return void out.skipped.push(`${where} not found: photo move skipped`);
  sortByOrder(inner);
  const photos = inner.find((f) => f.key === 'photos');
  const condition = inner.find((f) => f.key === move.condition);
  if (!photos || !condition) return void out.skipped.push(`${where}: ${!photos ? 'photos' : move.condition} not found: photo move skipped`);
  if (inner.indexOf(photos) === inner.indexOf(condition) - 1) {
    renumber(inner);
    return void out.skipped.push(`${where}: photos already directly above ${move.condition}`);
  }
  const before = keys(inner);
  inner.splice(inner.indexOf(photos), 1);
  inner.splice(inner.indexOf(condition), 0, photos);
  renumber(inner);
  out.changes.push(`~ ${where}: photos moved directly above ${move.condition}\n      before: ${before}\n      after:  ${keys(inner)}`);
}

function addNoDefects(sectionKey: string, fields: Field[], out: SectionResult): void {
  if (!(sectionKey in DEFECT_SCOPES)) return;
  const group = DEFECT_SCOPES[sectionKey]!;
  const where = group ? `${sectionKey}.${group}` : sectionKey;
  const inner = scopeFields(fields, group);
  if (!inner) return void out.skipped.push(`${where} not found: noDefects skipped`);
  const damages = inner.find((f) => f.key === 'damages' && f.type === 'damage-list');
  if (!damages) return void out.skipped.push(`${where}: no damages list: noDefects skipped`);
  const req = (damages.repeat as { requireWhen?: { fieldKey?: string } } | undefined)?.requireWhen;
  const conditionKey = req?.fieldKey ?? 'condition';
  const condition = inner.find((f) => f.key === conditionKey);
  if (!condition) return void out.skipped.push(`${where}: condition field "${conditionKey}" not found: noDefects skipped`);
  const values = (condition.options ?? []).map((o) => o.value);
  const showFor = NO_DEFECT_CONDITIONS.filter((v) => values.includes(v));
  if (!showFor.length) return void out.skipped.push(`${where}.${conditionKey} has no Satisfactory / New choice: noDefects skipped`);
  if (inner.some((f) => f.key === 'noDefects')) return void out.skipped.push(`${where}.noDefects: already there`);
  sortByOrder(inner);
  inner.splice(inner.indexOf(condition) + 1, 0, {
    key: 'noDefects',
    type: 'yesno',
    label: 'No defects observed?',
    order: 0,
    required: false,
    options: [
      { label: 'Yes', value: 'yes' },
      { label: 'No', value: 'no' },
    ],
    gate: { fieldKey: conditionKey, equalsAny: showFor },
  });
  renumber(inner);
  out.changes.push(`+ ${where}.noDefects "No defects observed?" (optional, after ${conditionKey}, shown when ${conditionKey} is ${showFor.join(' or ')})`);
}

/** Applies every change to one section's fields, in place. */
export function alignSection(sectionKey: string, fields: Field[]): SectionResult {
  const out: SectionResult = { changes: [], skipped: [] };
  // No longer removed (a mistake, Dec 13 2026); kept so this script can never take them off a form again.
  if (sectionKey === 'elevations' && REMOVE_ELEVATION_ITEMS) removeElevationFields(fields, out);
  if (sectionKey === 'fences') addColorbond(fields, out);
  movePhotos(sectionKey, fields, out);
  addNoDefects(sectionKey, fields, out);
  return out;
}

export function assertProfile(row: { inspectionType: string; propertyType: string }): void {
  if (row.inspectionType !== PROFILE.inspectionType || row.propertyType !== PROFILE.propertyType) {
    throw new Error(`refusing to touch ${row.inspectionType}/${row.propertyType}: this script only changes ${PROFILE.inspectionType}/${PROFILE.propertyType}`);
  }
}

function printResult(sectionKey: string, r: SectionResult, version: string): void {
  console.log(`\n## ${sectionKey} ${version}`);
  for (const c of r.changes) console.log(`  ${c}`);
  for (const s of r.skipped) console.log(`  (skipped) ${s}`);
  if (!r.changes.length && !r.skipped.length) console.log('  nothing to do');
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
  console.log(`align-dilap-house-dec2026 (${mode}) -- ${PROFILE.inspectionType}/${PROFILE.propertyType} only`);

  if (mode === 'snapshot') {
    const path = join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json');
    const rows: SnapshotRow[] = JSON.parse(readFileSync(path, 'utf-8'));
    let n = 0;
    for (const sectionKey of SECTIONS) {
      const row = rows.find((r) => r.inspectionType === PROFILE.inspectionType && r.propertyType === PROFILE.propertyType && r.sectionKey === sectionKey);
      if (!row) {
        console.log(`\n## ${sectionKey}\n  (skipped) not in the snapshot`);
        continue;
      }
      assertProfile(row);
      const r = alignSection(sectionKey, row.fields);
      if (r.changes.length) {
        row.version += 1;
        n += 1;
      }
      printResult(sectionKey, r, r.changes.length ? `v${row.version - 1} -> v${row.version}` : `v${row.version}`);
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
  for (const sectionKey of SECTIONS) {
    const published = await prisma.inspectionTemplate.findFirst({ where: { ...PROFILE, sectionKey, status: 'PUBLISHED' }, orderBy: { version: 'desc' } });
    if (!published) {
      console.log(`\n## ${sectionKey}\n  (skipped) nothing published`);
      continue;
    }
    assertProfile(published);
    const fields = JSON.parse(JSON.stringify(published.fields)) as Field[];
    const r = alignSection(sectionKey, fields);
    if (!r.changes.length) {
      printResult(sectionKey, r, `v${published.version} (already aligned)`);
      continue;
    }
    changed += 1;
    const latest = await prisma.inspectionTemplate.findFirst({ where: { ...PROFILE, sectionKey }, orderBy: { version: 'desc' }, select: { version: true } });
    const next = Math.max(published.version, latest?.version ?? 0) + 1;
    printResult(sectionKey, r, `v${published.version} -> ${mode === 'apply' ? 'publishing' : 'would publish'} v${next}`);
    if (mode !== 'apply') continue;
    await prisma.$transaction(async (tx) => {
      await tx.inspectionTemplate.updateMany({ where: { ...PROFILE, sectionKey, status: 'PUBLISHED' }, data: { status: 'ARCHIVED' } });
      await tx.inspectionTemplate.create({
        data: {
          ...PROFILE,
          sectionKey,
          name: published.name,
          version: next,
          status: 'PUBLISHED',
          publishedAt: new Date(),
          fields: fields as object,
          ...(published.layout ? { layout: published.layout as object } : {}),
          createdById: admin!.id,
        },
      });
    });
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
