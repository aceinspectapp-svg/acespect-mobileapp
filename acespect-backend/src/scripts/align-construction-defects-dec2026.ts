// "Any defects identified at this stage?" on the Defects section of every Construction Stage stage (December 2026):
//   1. A required Yes / No question, directly above the defects list.
//   2. Yes: the list shows and at least one defect is required; each defect still needs Location / Room, Description and Photos.
//   3. No: the list is hidden and not required.
// Only the `<stage>_defects` sections of the 8 stages (pp, sd, fr, lu, fx, pci, sf, lf), House and Apartment (16 templates) are read or
// written. `*_typical_defects`, `*_previous_defects` and `*_summary` are never touched.
//
// It reuses the rules of the Dilapidation "Any damage / defects?" question (align-dilap-defects-dec2026.ts): the same key (`hasDefects`), the
// list gated on Yes, `repeat.requireWhen` (Yes needs a defect) and `repeat.requiredInEach` (what every defect needs). An app or website
// that already reads those needs no change. An inspection from before the question has it unanswered and its defects print as they always
// did; one with defects recorded is read as Yes.
//
// Production templates may have been changed in the template editor since the snapshot, so the list is found by its key (`defects`),
// never by its position. A section without it, or whose list already depends on another question, is skipped and listed -- never guessed at.
//
// Idempotent: run it twice and the second run changes nothing. No key is renamed or removed.
//
//   npx tsx src/scripts/align-construction-defects-dec2026.ts              # dry run against the database (the default)
//   npx tsx src/scripts/align-construction-defects-dec2026.ts --apply      # publish new template versions
//   npx tsx src/scripts/align-construction-defects-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with.
import { readFileSync, writeFileSync } from 'fs';
import { isDeepStrictEqual } from 'util';
import { join } from 'path';
import type { Field } from './lib/align-helpers';

export const STAGES = ['pp', 'sd', 'fr', 'lu', 'fx', 'pci', 'sf', 'lf'] as const;
export const PROPERTY_TYPES = ['residential_house', 'apartment'] as const;
const INSPECTION_TYPE = 'construction_stage';
export const PROFILES = PROPERTY_TYPES.flatMap((propertyType) =>
  STAGES.map((stage) => ({ inspectionType: INSPECTION_TYPE, propertyType, sectionKey: `${stage}_defects` })),
);
type Profile = (typeof PROFILES)[number];

export const ASK = 'hasDefects';
export const LABEL = 'Any defects identified at this stage?';
const LIST = 'defects';
/** What every recorded defect needs (already required on each defect). */
const EACH = ['location', 'description', 'photos'];

export interface SectionResult {
  changes: string[];
  skipped: string[];
}

/** Applies every change to a Defects section's fields, in place. */
export function alignDefects(fields: Field[]): SectionResult {
  const out: SectionResult = { changes: [], skipped: [] };
  const list = fields.find((f) => f.key === LIST);
  if (!list || list.type !== 'repeating-group') {
    out.skipped.push(`${LIST} list not found: nothing changed`);
    return out;
  }
  const gate = list.gate as { fieldKey?: string } | undefined;
  if (gate && gate.fieldKey !== ASK) {
    out.skipped.push(`${LIST} already depends on "${gate.fieldKey}": nothing changed, look at it in the template editor`);
    return out;
  }

  if (fields.some((f) => f.key === ASK)) {
    out.skipped.push(`${ASK}: already there`);
  } else {
    const sorted = fields.map((f, i) => ({ f, i })).sort((a, b) => (a.f.order ?? 0) - (b.f.order ?? 0) || a.i - b.i).map((x) => x.f);
    const at = sorted.indexOf(list);
    sorted.splice(at, 0, {
      key: ASK,
      type: 'yesno',
      label: LABEL,
      order: 0,
      required: true,
      options: [
        { label: 'Yes', value: 'yes' },
        { label: 'No', value: 'no' },
      ],
      ...(list.sectionLetter ? { sectionLetter: list.sectionLetter } : {}),
    });
    sorted.forEach((f, i) => (f.order = i));
    fields.splice(0, fields.length, ...sorted);
    out.changes.push(`+ ${ASK} "${LABEL}" (Yes / No, required, above ${LIST})`);
  }

  const set = (f: Field, prop: string, value: unknown, why: string): void => {
    // Not compared as text: Postgres gives a JSON object's keys back in its own order.
    if (isDeepStrictEqual(f[prop], value)) return;
    f[prop] = value;
    out.changes.push(`~ ${f.key}: ${why}`);
  };
  set(list, 'gate', { fieldKey: ASK, equals: 'yes' }, `shown only when ${ASK} is Yes`);
  const repeat = (list.repeat ?? {}) as Record<string, unknown>;
  const rules = { ...repeat, requireWhen: { fieldKey: ASK, equals: ['yes'] }, requiredInEach: EACH };
  set(list, 'repeat', rules, `at least one defect on Yes, each with ${EACH.join(', ')}`);
  return out;
}

export function assertProfile(row: { inspectionType: string; propertyType: string; sectionKey: string }): void {
  if (!PROFILES.some((p) => p.inspectionType === row.inspectionType && p.propertyType === row.propertyType && p.sectionKey === row.sectionKey)) {
    throw new Error(`refusing to touch ${row.inspectionType}/${row.propertyType}/${row.sectionKey}: not one of this script's templates`);
  }
}

const nameOf = (p: Profile): string => `${p.inspectionType}/${p.propertyType} ${p.sectionKey}`;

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
  console.log(`align-construction-defects-dec2026 (${mode})`);

  if (mode === 'snapshot') {
    const path = join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json');
    const rows: SnapshotRow[] = JSON.parse(readFileSync(path, 'utf-8'));
    let n = 0;
    for (const profile of PROFILES) {
      const row = rows.find((r) => r.inspectionType === profile.inspectionType && r.propertyType === profile.propertyType && r.sectionKey === profile.sectionKey);
      if (!row) {
        console.log(`\n## ${nameOf(profile)}\n  (skipped) not in the snapshot`);
        continue;
      }
      assertProfile(row);
      const r = alignDefects(row.fields);
      if (r.changes.length) {
        row.version += 1;
        n += 1;
      }
      printResult(nameOf(profile), r, r.changes.length ? `v${row.version - 1} -> v${row.version}` : `v${row.version}`);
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
  for (const profile of PROFILES) {
    const where = { ...profile };
    const published = await prisma.inspectionTemplate.findFirst({ where: { ...where, status: 'PUBLISHED' }, orderBy: { version: 'desc' } });
    if (!published) {
      console.log(`\n## ${nameOf(profile)}\n  (skipped) nothing published`);
      continue;
    }
    assertProfile(published);
    const fields = JSON.parse(JSON.stringify(published.fields)) as Field[];
    const r = alignDefects(fields);
    if (!r.changes.length) {
      printResult(nameOf(profile), r, `v${published.version} (nothing to change)`);
      continue;
    }
    changed += 1;
    const latest = await prisma.inspectionTemplate.findFirst({ where, orderBy: { version: 'desc' }, select: { version: true } });
    const next = Math.max(published.version, latest?.version ?? 0) + 1;
    printResult(nameOf(profile), r, `v${published.version} -> ${mode === 'apply' ? 'publishing' : 'would publish'} v${next}`);
    if (mode !== 'apply') continue;
    await prisma.$transaction(async (tx) => {
      await tx.inspectionTemplate.updateMany({ where: { ...where, status: 'PUBLISHED' }, data: { status: 'ARCHIVED' } });
      await tx.inspectionTemplate.create({
        data: {
          ...where,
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
