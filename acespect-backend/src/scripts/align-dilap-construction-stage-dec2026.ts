// "Is the property under construction?" on the Description form of Dilapidation / Residential House and Commercial (client request 9,
// December 2026):
//   1. A required Yes / No question, directly above "Constructed — year or decade".
//   2. Yes: "Or under construction at stage" shows and is required; "Constructed — year or decade" is optional.
//   3. No (an established property): the stage is hidden and not required; "Constructed — year or decade" is required.
// Nothing else on the form changes ("Scope for inspection" and its detail / changes / limitations stay as they are).
//
// The two age questions keep their either/or group, so an app without the matching update still works: on Yes it accepts either of them.
// An app with it reads `requiredInGroup` and asks for the stage itself.
//
// Production templates may have been changed in the template editor since the snapshot, so every field is found by its key, never by its
// position. A form without both age questions is skipped and listed -- never guessed at. Only those two templates are read or written.
//
// Idempotent: run it twice and the second run changes nothing. Old inspections keep their answers: no key is renamed or removed, and the
// website still prints the stage of an inspection from before the question (acespect-web/src/web/constructionAge.ts).
//
//   npx tsx src/scripts/align-dilap-construction-stage-dec2026.ts              # dry run against the database (the default)
//   npx tsx src/scripts/align-dilap-construction-stage-dec2026.ts --apply      # publish new template versions
//   npx tsx src/scripts/align-dilap-construction-stage-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with.
import { readFileSync, writeFileSync } from 'fs';
import { isDeepStrictEqual } from 'util';
import { join } from 'path';
import type { Field } from './lib/align-helpers';

export const PROFILES = [
  { inspectionType: 'dilapidation', propertyType: 'residential_house' },
  { inspectionType: 'dilapidation', propertyType: 'commercial_properties' },
] as const;
type Profile = (typeof PROFILES)[number];
export const SECTION = 'description';

const ASK = 'underConstruction';
const YEAR = 'constructedYear';
const STAGE = 'underConstructionStage';
const AGE_GROUP = 'constructionAge';

export interface SectionResult {
  changes: string[];
  skipped: string[];
}

/** Applies every change to the Description fields, in place. */
export function alignDescription(fields: Field[]): SectionResult {
  const out: SectionResult = { changes: [], skipped: [] };
  const year = fields.find((f) => f.key === YEAR);
  const stage = fields.find((f) => f.key === STAGE);
  if (!year || !stage) {
    out.skipped.push(`${!year ? YEAR : STAGE} not found: nothing changed`);
    return out;
  }
  const gate = stage.gate as { fieldKey?: string; equals?: string } | undefined;
  if (gate && gate.fieldKey !== ASK) {
    out.skipped.push(`${STAGE} already depends on "${gate.fieldKey}": nothing changed, look at it in the template editor`);
    return out;
  }

  if (fields.some((f) => f.key === ASK)) {
    out.skipped.push(`${ASK}: already there`);
  } else {
    const sorted = fields.map((f, i) => ({ f, i })).sort((a, b) => (a.f.order ?? 0) - (b.f.order ?? 0) || a.i - b.i).map((x) => x.f);
    const at = Math.min(sorted.indexOf(year), sorted.indexOf(stage));
    sorted.splice(at, 0, {
      key: ASK,
      type: 'yesno',
      label: 'Is the property under construction?',
      order: 0,
      required: true,
      options: [
        { label: 'Yes', value: 'yes' },
        { label: 'No', value: 'no' },
      ],
      ...(year.sectionLetter ? { sectionLetter: year.sectionLetter } : {}),
    });
    sorted.forEach((f, i) => (f.order = i));
    fields.splice(0, fields.length, ...sorted);
    out.changes.push(`+ ${ASK} "Is the property under construction?" (Yes / No, required, above ${sorted[at + 1]!.key})`);
  }

  const set = (f: Field, prop: string, value: unknown, why: string): void => {
    // Not compared as text: Postgres gives a JSON object's keys back in its own order.
    if (isDeepStrictEqual(f[prop], value)) return;
    f[prop] = value;
    out.changes.push(`~ ${f.key}: ${why}`);
  };
  set(stage, 'gate', { fieldKey: ASK, equals: 'yes' }, `shown only when ${ASK} is Yes`);
  set(stage, 'required', true, 'required');
  set(stage, 'requiredGroup', AGE_GROUP, `in the either/or group ${AGE_GROUP}`);
  set(stage, 'requiredInGroup', true, `while it shows, it is the one required and ${YEAR} is optional`);
  set(year, 'required', true, 'required when the stage is not shown');
  set(year, 'requiredGroup', AGE_GROUP, `in the either/or group ${AGE_GROUP}`);
  return out;
}

export function assertProfile(row: { inspectionType: string; propertyType: string; sectionKey: string }): void {
  if (row.sectionKey !== SECTION || !PROFILES.some((p) => p.inspectionType === row.inspectionType && p.propertyType === row.propertyType)) {
    throw new Error(`refusing to touch ${row.inspectionType}/${row.propertyType}/${row.sectionKey}: not one of this script's templates`);
  }
}

const nameOf = (p: Profile): string => `${p.inspectionType}/${p.propertyType} ${SECTION}`;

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
  console.log(`align-dilap-construction-stage-dec2026 (${mode})`);

  if (mode === 'snapshot') {
    const path = join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json');
    const rows: SnapshotRow[] = JSON.parse(readFileSync(path, 'utf-8'));
    let n = 0;
    for (const profile of PROFILES) {
      const row = rows.find((r) => r.inspectionType === profile.inspectionType && r.propertyType === profile.propertyType && r.sectionKey === SECTION);
      if (!row) {
        console.log(`\n## ${nameOf(profile)}\n  (skipped) not in the snapshot`);
        continue;
      }
      assertProfile(row);
      const r = alignDescription(row.fields);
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
    const where = { ...profile, sectionKey: SECTION };
    const published = await prisma.inspectionTemplate.findFirst({ where: { ...where, status: 'PUBLISHED' }, orderBy: { version: 'desc' } });
    if (!published) {
      console.log(`\n## ${nameOf(profile)}\n  (skipped) nothing published`);
      continue;
    }
    assertProfile(published);
    const fields = JSON.parse(JSON.stringify(published.fields)) as Field[];
    const r = alignDescription(fields);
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
