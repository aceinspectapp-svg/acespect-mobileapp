// Manager feedback of 24 December 2026, part 3: the template side. Run it AFTER align-crack-photos-dec24-2026 (which itself runs after
// align-dilap-feedback-dec22-2026): --apply refuses while that one still has something to do.
//
//   9. Dilapidation / Residential House, Roof Covering & Chimneys (upper and lower roof): a new multi-select "Comments are based on",
//      after "Inspection status / limitations", with exactly three choices. Not required; asked when that part of the roof was inspected.
//      The report prints one sentence from it (wording/dilapidation.residential_house.ts).
//  16. "Appliances" in the internal areas' obscured lists of every Dilapidation report type that has them: House and Apartment (each
//      room's "Sections obscured by"), Commercial (its warehouse / production / hardstand / first-floor lists). Before "Other" where the
//      list has one, else last. It prints like the list's other answers ("Sections obscured by furniture and appliances."). PPI House has
//      no obscured list (nothing changes there), nor do Investigations and PPI Apartment / Commercial, whose "Obstructions" are not
//      touched.
//
// Production templates may have been changed in the template editor since the snapshot, so every field is found by its key. Anything not
// there is skipped -- never guessed at. Only the report types below are read or written. Idempotent: run it twice and the second run
// changes nothing. Nothing is renamed or removed, so old inspections keep their answers and print as before.
//
//   npx tsx src/scripts/align-manager-dec24-3-2026.ts              # dry run against the database (the default): prints what would change
//   npx tsx src/scripts/align-manager-dec24-3-2026.ts --apply      # publish new template versions
//   npx tsx src/scripts/align-manager-dec24-3-2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { Field } from './lib/align-helpers';
import { alignCrackPhotos, PROFILES as CRACK_PROFILES } from './align-crack-photos-dec24-2026';

type Profile = { inspectionType: string; propertyType: string };

/** 9. The roof's "Comments are based on". */
export const COMMENTS_BASED_ON: Field = {
  key: 'commentsBasedOn',
  type: 'chip-multiselect',
  label: 'Comments are based on',
  order: 0,
  required: false,
  options: [
    { label: 'limited observations from ground level using camera zoom and monopod', value: 'ground_level_camera_zoom_and_monopod' },
    { label: 'observations to sections that are visible through safe access via a ladder', value: 'safe_access_via_a_ladder' },
    { label: 'aerial photographs captured using a drone', value: 'aerial_photographs_drone' },
  ],
  gate: { fieldKey: 'inScope', equals: 'yes' },
};

/** 16. The option. */
export const APPLIANCES = { label: 'Appliances', value: 'appliances' };

type Rule = {
  roofCommentsBasedOn?: boolean;
  /** 16: the obscured lists (by key, at any level) that gain "Appliances". */
  obscuredAppliances?: string[];
};
/** By report type, then section. */
export const RULES: Record<string, Record<string, Rule>> = {
  'dilapidation|residential_house': { roof_chimneys: { roofCommentsBasedOn: true }, internal_areas: { obscuredAppliances: ['obscuredBy'] } },
  'dilapidation|apartment': { internal_areas: { obscuredAppliances: ['obscuredBy'] } },
  'dilapidation|commercial_properties': { internal_areas: { obscuredAppliances: ['wh_obscuredBy', 'prod_obscuredBy', 'hard_obscuredBy', 'pfl_obscuredBy'] } },
};
export const PROFILES: Profile[] = Object.keys(RULES).map((k) => {
  const [inspectionType, propertyType] = k.split('|') as [string, string];
  return { inspectionType, propertyType };
});

export interface SectionResult {
  changes: string[];
  skipped: string[];
}

/** Puts `field` straight after `after`, in the list and in the form's order (what came after it moves down one). */
function insertAfter(fields: Field[], after: Field, field: Field): void {
  for (const f of fields) if (f.order > after.order) f.order += 1;
  fields.splice(fields.indexOf(after) + 1, 0, { ...field, order: after.order + 1 });
}

/** Applies every change to one section's fields, in place. */
export function alignManagerDec24Part3(profile: Profile, sectionKey: string, fields: Field[]): SectionResult {
  const out: SectionResult = { changes: [], skipped: [] };
  const rule = RULES[`${profile.inspectionType}|${profile.propertyType}`]?.[sectionKey];
  if (!rule) return out;

  if (rule.roofCommentsBasedOn) {
    const roof = fields.find((f) => f.key === 'sections' && f.type === 'repeating-group');
    const level = roof?.itemFields;
    const status = level?.find((f) => f.key === 'inspectionStatus');
    if (!level || !status) out.skipped.push('sections.inspectionStatus: not on this form');
    else {
      const have = level.find((f) => f.key === COMMENTS_BASED_ON.key);
      if (!have) {
        insertAfter(level, status, JSON.parse(JSON.stringify(COMMENTS_BASED_ON)) as Field);
        out.changes.push(`sections.${COMMENTS_BASED_ON.key}: new "${COMMENTS_BASED_ON.label}" (${COMMENTS_BASED_ON.options!.length} choices), after inspectionStatus`);
      } else if (have.type !== COMMENTS_BASED_ON.type) out.skipped.push(`sections.${have.key}: is ${have.type}, not ${COMMENTS_BASED_ON.type}`);
    }
  }
  for (const key of rule.obscuredAppliances ?? []) {
    const found = levels(fields).flatMap(({ fields: level, where }) => level.filter((f) => f.key === key).map((f) => ({ f, where })));
    if (!found.length) out.skipped.push(`${key}: not on this form`);
    for (const { f, where } of found) {
      if (f.type !== 'chip-multiselect' || !f.options) {
        out.skipped.push(`${where}${key}: is ${f.type}, not a multi-select`);
        continue;
      }
      if (f.options.some((o) => o.label.toLowerCase() === APPLIANCES.label.toLowerCase() || o.value === APPLIANCES.value)) continue;
      const other = f.options.findIndex((o) => /^other$/i.test(o.label));
      f.options.splice(other >= 0 ? other : f.options.length, 0, { ...APPLIANCES });
      out.changes.push(`${where}${key}: "${APPLIANCES.label}" added${other >= 0 ? ' before "Other"' : ' last'}`);
    }
  }
  return out;
}

/** Every level of a form: the section's own fields and each repeated item's. */
function levels(fields: Field[], where = '', out: { fields: Field[]; where: string }[] = []): { fields: Field[]; where: string }[] {
  out.push({ fields, where });
  for (const f of fields) if (f.itemFields) levels(f.itemFields, `${where}${f.key}.`, out);
  return out;
}

export function assertProfile(row: Profile): void {
  if (!RULES[`${row.inspectionType}|${row.propertyType}`]) throw new Error(`refusing to touch ${row.inspectionType}/${row.propertyType}: not one of this script's report types`);
}

function printResult(name: string, r: SectionResult, version: string): void {
  console.log(`\n## ${name} ${version}`);
  for (const c of r.changes) console.log(`  ${c}`);
  for (const s of r.skipped) console.log(`  (skipped) ${s}`);
}

interface SnapshotRow extends Profile {
  sectionKey: string;
  version: number;
  fields: Field[];
}

async function main(): Promise<void> {
  const mode = process.argv.includes('--snapshot') ? 'snapshot' : process.argv.includes('--apply') ? 'apply' : 'dry-run';
  console.log(`align-manager-dec24-3-2026 (${mode}) -- ${PROFILES.map((p) => `${p.inspectionType}/${p.propertyType}`).join(', ')}`);

  if (mode === 'snapshot') {
    const path = join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json');
    const rows: SnapshotRow[] = JSON.parse(readFileSync(path, 'utf-8'));
    const latest = new Map<string, SnapshotRow>();
    for (const row of rows) {
      if (!RULES[`${row.inspectionType}|${row.propertyType}`]) continue;
      const key = `${row.inspectionType}|${row.propertyType}|${row.sectionKey}`;
      if (!latest.has(key) || latest.get(key)!.version < row.version) latest.set(key, row);
    }
    let n = 0;
    for (const row of latest.values()) {
      assertProfile(row);
      const r = alignManagerDec24Part3(row, row.sectionKey, row.fields);
      if (!r.changes.length) continue;
      row.version += 1;
      n += 1;
      printResult(`${row.inspectionType} ${row.propertyType} ${row.sectionKey}`, r, `v${row.version - 1} -> v${row.version}`);
    }
    if (n > 0) writeFileSync(path, JSON.stringify(rows, null, 2) + '\n');
    console.log(`\n${n} section(s) updated in ${path}`);
    return;
  }

  // Database: work on whatever is PUBLISHED now, so later edits made in the template editor are kept.
  const { prisma } = await import('../lib/prisma');
  // This runs after align-crack-photos-dec24-2026: while its report types still need it, say so (and refuse --apply).
  const pending: string[] = [];
  for (const profile of CRACK_PROFILES) {
    const published = await prisma.inspectionTemplate.findMany({ where: { ...profile, status: 'PUBLISHED' }, orderBy: [{ sectionKey: 'asc' }, { version: 'desc' }] });
    const seen = new Set<string>();
    for (const row of published) {
      if (seen.has(row.sectionKey)) continue;
      seen.add(row.sectionKey);
      if (alignCrackPhotos(profile, row.sectionKey, JSON.parse(JSON.stringify(row.fields)) as Field[]).changes.length) pending.push(`${profile.inspectionType}/${profile.propertyType} ${row.sectionKey}`);
    }
  }
  if (pending.length) {
    console.log(`\nalign-crack-photos-dec24-2026 has not been applied yet (${pending.length} section(s): ${pending.join(', ')}). Run it with --apply first.`);
    if (mode === 'apply') {
      await prisma.$disconnect();
      process.exit(1);
    }
  }
  const admin = mode === 'apply' ? await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' } }) : null;
  if (mode === 'apply' && !admin) throw new Error('no ADMIN user found');
  let changed = 0;
  for (const profile of PROFILES) {
    const published = await prisma.inspectionTemplate.findMany({ where: { ...profile, status: 'PUBLISHED' }, orderBy: [{ sectionKey: 'asc' }, { version: 'desc' }] });
    const seen = new Set<string>();
    for (const row of published) {
      if (seen.has(row.sectionKey)) continue;
      seen.add(row.sectionKey);
      assertProfile(row);
      const fields = JSON.parse(JSON.stringify(row.fields)) as Field[];
      const r = alignManagerDec24Part3(profile, row.sectionKey, fields);
      const name = `${profile.inspectionType} ${profile.propertyType} ${row.sectionKey}`;
      if (!r.changes.length) {
        if (r.skipped.length) printResult(name, r, `v${row.version} (nothing to change)`);
        continue;
      }
      changed += 1;
      const where = { ...profile, sectionKey: row.sectionKey };
      const latest = await prisma.inspectionTemplate.findFirst({ where, orderBy: { version: 'desc' }, select: { version: true } });
      const next = Math.max(row.version, latest?.version ?? 0) + 1;
      printResult(name, r, `v${row.version} -> ${mode === 'apply' ? 'publishing' : 'would publish'} v${next}`);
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
