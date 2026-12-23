// "Any damage / defects?" in every defect list of Dilapidation / Residential House, Commercial, Apartment and Public Assets (client
// requests 10 and 11, December 2026). For each list, with the questions around it:
//   1. Order: general photos, then condition, then a required "Any damage / defects?" Yes / No, then the list.
//   2. The list shows on Yes, needs at least one defect, and every defect needs a description; its photos are optional (Dec 16 2026:
//      a photo is never compulsory, align-dilap-photos-optional-dec2026.ts). No: nothing more is asked.
//   3. Condition Average or Poor sets the answer to Yes and locks it (`autoYesWhen`, read by the updated apps and website).
//   4. "No defects observed?", "Damage Present?", "Notable Damage?" and "Notable Cracking?" come off the form.
//   5. The damage / cracking overview shows on Yes only.
//   6. A defect's "Notes" becomes its required "Description" (the box is added where a list has none).
// Left alone: Public Assets' guard rails, retaining walls and bridges "details" lists, which have a yes / no question of their own.
//
// Production templates may have been changed in the template editor since the snapshot, so every field is found by its key, never by its
// position. Anything not there, or already as wanted, is skipped -- never guessed at. Only those four report types are read or written.
//
// Idempotent: run it twice and the second run changes nothing. Old inspections keep their answers: no key is renamed, and the removed
// questions are still read by the website for inspections that answered them (acespect-web/src/web/retiredFields.ts, defectQuestion.ts).
//
//   npx tsx src/scripts/align-dilap-defects-dec2026.ts              # dry run against the database (the default): prints what would change
//   npx tsx src/scripts/align-dilap-defects-dec2026.ts --apply      # publish new template versions
//   npx tsx src/scripts/align-dilap-defects-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { isDeepStrictEqual } from 'util';
import type { Field } from './lib/align-helpers';

export const INSPECTION_TYPE = 'dilapidation';
export const PROPERTY_TYPES = ['residential_house', 'commercial_properties', 'apartment', 'public_assets'] as const;

/** Lists with a yes / no question of their own above them ("Guard rails along roadways"). */
export const LEFT_ALONE = ['guardRailsDamages', 'retainingWallsDamages', 'bridgesDamages'];
/** The earlier questions the new one replaces. */
export const REPLACED = ['noDefects', 'hasDamage', 'notableDamage', 'notableCracking'];
/** The overview of a list, by the part of its key after the area's prefix. The roof underside's "Observations" (water stains ...) is not one. */
const OVERVIEWS = ['damageSummary', 'crackingSummary', 'summary'];
const NOT_AN_OVERVIEW = ['roofin_damageSummary'];
const QUESTION = 'hasDefects';
const CONDITION_KEY = /(^|_)(condition|generalCondition|wallsCondition)$/;

export interface SectionResult {
  changes: string[];
  skipped: string[];
}

type Repeat = { requireWhen?: { fieldKey: string; equals: string[] }; requiredInEach?: string[]; [k: string]: unknown };

const sortByOrder = (fields: Field[]): Field[] =>
  fields.map((f, i) => ({ f, i })).sort((a, b) => (a.f.order ?? 0) - (b.f.order ?? 0) || a.i - b.i).map((x) => x.f);

/** Sets a property, noting the change. Not compared as text: Postgres gives a JSON object's keys back in its own order. */
function set(target: Record<string, unknown>, prop: string, value: unknown, out: SectionResult, what: string): void {
  if (isDeepStrictEqual(target[prop], value)) return;
  if (value === undefined) delete target[prop];
  else target[prop] = value;
  out.changes.push(what);
}

function alignList(fields: Field[], list: Field, where: string, out: SectionResult): void {
  // "wh_damages" -> "wh_", "damages" / "cracks" -> ""
  const prefix = list.key.replace(/(damages|cracks)$/, '');
  if (prefix === list.key) return void out.skipped.push(`${where}${list.key}: not a defect list this script knows`);
  const questionKey = `${prefix}${QUESTION}`;
  const repeat = (list.repeat ??= {}) as Repeat;
  const question = fields.find((f) => f.key === questionKey);

  const conditionKey = (question?.autoYesWhen as { fieldKey?: string } | undefined)?.fieldKey ?? repeat.requireWhen?.fieldKey;
  const condition = fields.find((f) => f.key === conditionKey && CONDITION_KEY.test(f.key));
  const photos = fields.find((f) => f.type === 'photos' && (f.key === `${prefix}photos` || f.key === `${prefix}widePhotos`));

  // 1. General photos directly above the condition, when they come after it.
  if (photos && condition && fields.indexOf(photos) > fields.indexOf(condition)) {
    fields.splice(fields.indexOf(photos), 1);
    fields.splice(fields.indexOf(condition), 0, photos);
    out.changes.push(`~ ${where}${photos.key} moved above ${condition.key}`);
  }
  if (condition && fields.indexOf(list) < fields.indexOf(condition)) {
    fields.splice(fields.indexOf(list), 1);
    fields.splice(fields.indexOf(condition) + 1, 0, list);
    out.changes.push(`~ ${where}${list.key} moved below ${condition.key}`);
  }

  // 2 / 3. The question, directly above its list.
  if (!question) {
    // Shown under the same conditions as the list. A list shown even when its condition is not asked (there is no pool, the roof could
    // not be seen) takes the condition's, so a required question never appears for something that was not inspected.
    const gate = list.gate ?? condition?.gate;
    const equals = repeat.requireWhen?.equals;
    fields.splice(fields.indexOf(list), 0, {
      key: questionKey,
      type: 'yesno',
      label: 'Any damage / defects?',
      order: 0,
      required: true,
      options: [
        { label: 'Yes', value: 'yes' },
        { label: 'No', value: 'no' },
      ],
      ...(gate ? { gate: JSON.parse(JSON.stringify(gate)) } : {}),
      ...(condition && equals ? { autoYesWhen: { fieldKey: condition.key, equals: [...equals] } } : {}),
      ...(list.sectionLetter ? { sectionLetter: list.sectionLetter } : {}),
    });
    out.changes.push(
      `+ ${where}${questionKey} "Any damage / defects?" (required, above ${list.key}${gate ? `, shown when ${JSON.stringify(gate)}` : ''}${
        condition && equals ? `; Yes when ${condition.key} is ${equals.join(' or ')}` : '; no condition here'
      })`,
    );
  } else {
    out.skipped.push(`${where}${questionKey}: already there`);
  }

  const onYes = { fieldKey: questionKey, equals: 'yes' };
  set(list, 'gate', onYes, out, `~ ${where}${list.key}: shown on Yes only`);
  set(repeat, 'requireWhen', { fieldKey: questionKey, equals: ['yes'] }, out, `~ ${where}${list.key}: at least one defect on Yes`);

  // 6. What every defect needs.
  const inner = (list.itemFields ??= []);
  let notes = inner.find((f) => f.key === 'notes');
  if (!notes) {
    const at = inner.findIndex((f) => f.type === 'photos');
    notes = { key: 'notes', type: 'textarea', label: 'Description', order: 0, required: true };
    const sorted = sortByOrder(inner);
    sorted.splice(at < 0 ? sorted.length : sorted.findIndex((f) => f.type === 'photos'), 0, notes);
    sorted.forEach((f, i) => (f.order = i));
    inner.splice(0, inner.length, ...sorted);
    out.changes.push(`+ ${where}${list.key}.notes "Description" (required)`);
  } else {
    set(notes, 'label', 'Description', out, `~ ${where}${list.key}.notes: "${notes.label}" is now "Description"`);
    set(notes, 'required', true, out, `~ ${where}${list.key}.notes: required`);
  }
  const defectPhotos = inner.find((f) => f.key === 'photos' && f.type === 'photos');
  if (defectPhotos?.required) set(defectPhotos, 'required', false, out, `~ ${where}${list.key}.photos: optional`);
  // A photo in each defect came back on Dec 22 2026 (align-dilap-feedback-dec22-2026.ts): kept when there.
  set(repeat, 'requiredInEach', (repeat.requiredInEach ?? []).includes('photos') ? ['notes', 'photos'] : ['notes'], out, `~ ${where}${list.key}: every defect needs its description`);

  // 5. The overview only on Yes.
  for (const suffix of OVERVIEWS) {
    const overview = fields.find((f) => f.key === `${prefix}${suffix}` && !NOT_AN_OVERVIEW.includes(f.key));
    if (overview) set(overview, 'gate', onYes, out, `~ ${where}${overview.key}: shown on Yes only`);
  }
}

/** One level of a section's questions (the section's own, or a repeating group's), in place. */
function alignLevel(fields: Field[], where: string, out: SectionResult): void {
  const lists = fields.filter((f) => f.type === 'damage-list' && !LEFT_ALONE.includes(f.key));
  if (lists.length) {
    const before = fields.map((f) => f.key).join();
    fields.splice(0, fields.length, ...sortByOrder(fields));
    for (const list of lists) alignList(fields, list, where, out);
    // 4. The questions it replaces.
    for (const key of REPLACED) {
      const at = fields.findIndex((f) => f.key === key);
      if (at < 0) continue;
      const [gone] = fields.splice(at, 1);
      out.changes.push(`- ${where}${key} "${gone!.label}" removed`);
    }
    if (fields.map((f) => f.key).join() !== before) fields.forEach((f, i) => (f.order = i));
  }
  for (const f of fields) if (f.type === 'repeating-group' && f.itemFields) alignLevel(f.itemFields, `${where}${f.key}.`, out);
}

/** Applies every change to one section's fields, in place. */
export function alignDefects(fields: Field[]): SectionResult {
  const out: SectionResult = { changes: [], skipped: [] };
  alignLevel(fields, '', out);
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
  console.log(`align-dilap-defects-dec2026 (${mode}) -- ${INSPECTION_TYPE}: ${PROPERTY_TYPES.join(', ')}`);

  if (mode === 'snapshot') {
    const path = join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json');
    const rows: SnapshotRow[] = JSON.parse(readFileSync(path, 'utf-8'));
    let n = 0;
    for (const row of rows) {
      if (row.inspectionType !== INSPECTION_TYPE || !(PROPERTY_TYPES as readonly string[]).includes(row.propertyType)) continue;
      assertProfile(row);
      const r = alignDefects(row.fields);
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
      const r = alignDefects(fields);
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
