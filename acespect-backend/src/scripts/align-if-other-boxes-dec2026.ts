// 29 December 2026: an "If Other" box for every "Other" answer that had none, so what the inspector means by it reaches the report.
//
//   - Job Information, "Weather": Construction Stage (Residential House and Apartment) and Dilapidation / Apartment. The cover printed
//     nothing for "Other"; it prints what is typed here, as it does for every other report type (their forms already have this box).
//   - Dilapidation / Public Assets, each survey part: "The road / lane runs", "Survey commenced at", "And proceeded" and "To end point of
//     survey". The survey's opening sentence left that bit out ("The following observations commenced from ... and proceeded ... to ...").
//     Their choices have no "North end" to start from and no "South" to go to, so "Other" is the only answer for a survey going south.
//
// The box shows, and is required, only when "Other" is chosen: the same box these forms already have beside their other questions.
//
// Production templates may have been changed in the template editor since the snapshot, so every field is found by its key and "Other" by
// its label. Anything not there is skipped -- never guessed at. Only the report types below are read or written. Idempotent: run it twice
// and the second run changes nothing. Nothing is renamed or removed, so old inspections keep their answers and print as before.
//
//   npx tsx src/scripts/align-if-other-boxes-dec2026.ts              # dry run against the database (the default): prints what would change
//   npx tsx src/scripts/align-if-other-boxes-dec2026.ts --apply      # publish new template versions
//   npx tsx src/scripts/align-if-other-boxes-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with. It does not depend on the order of the other align scripts.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { Field } from './lib/align-helpers';

type Profile = { inspectionType: string; propertyType: string };

/** The two kinds of box, each worded as the same form's (or the other report types') existing one. */
const WEATHER_LABEL = 'If Other — please specify';
const SURVEY_LABEL = 'If Other, please define';

type Rule = { /** The repeated item the questions are in ("parts"); unset for the section's own questions. */ inside?: string; label: string; questions: string[] };
/** By report type, then section. */
export const RULES: Record<string, Record<string, Rule>> = {
  'construction_stage|residential_house': { 'job-info': { label: WEATHER_LABEL, questions: ['weather'] } },
  'construction_stage|apartment': { 'job-info': { label: WEATHER_LABEL, questions: ['weather'] } },
  'dilapidation|apartment': { 'job-info': { label: WEATHER_LABEL, questions: ['weather'] } },
  'dilapidation|public_assets': { elevations: { inside: 'parts', label: SURVEY_LABEL, questions: ['runsDirection', 'surveyStart', 'surveyDirection', 'surveyEnd'] } },
};
export const PROFILES: Profile[] = Object.keys(RULES).map((k) => {
  const [inspectionType, propertyType] = k.split('|') as [string, string];
  return { inspectionType, propertyType };
});
/** The box beside a question ("weather" -> "weatherOther"): the key the website reads it by. */
export const boxKey = (question: string): string => `${question}Other`;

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
export function alignIfOtherBoxes(profile: Profile, sectionKey: string, fields: Field[]): SectionResult {
  const out: SectionResult = { changes: [], skipped: [] };
  const rule = RULES[`${profile.inspectionType}|${profile.propertyType}`]?.[sectionKey];
  if (!rule) return out;
  const level = rule.inside ? fields.find((f) => f.key === rule.inside && f.type === 'repeating-group')?.itemFields : fields;
  const where = rule.inside ? `${rule.inside}.` : '';
  for (const key of rule.questions) {
    const question = level?.find((f) => f.key === key);
    const other = question?.options?.find((o) => /^other$/i.test(o.label.trim()));
    if (!level || !question) out.skipped.push(`${where}${key}: not on this form`);
    else if (level.some((f) => f.key === boxKey(key))) continue; // has its box
    else if (question.allowOther) out.skipped.push(`${where}${key}: has its own typed "Other"`);
    else if (!other) out.skipped.push(`${where}${key}: has no "Other" answer`);
    else {
      insertAfter(level, question, { key: boxKey(key), type: 'textarea', label: rule.label, order: 0, required: true, gate: { fieldKey: key, equalsAny: [other.value] } });
      out.changes.push(`${where}${boxKey(key)}: new "${rule.label}", after "${question.label}", asked when it is answered "${other.label}"`);
    }
  }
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
  console.log(`align-if-other-boxes-dec2026 (${mode}) -- ${PROFILES.map((p) => `${p.inspectionType}/${p.propertyType}`).join(', ')}`);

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
      const r = alignIfOtherBoxes(row, row.sectionKey, row.fields);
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
      const r = alignIfOtherBoxes(profile, row.sectionKey, fields);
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
