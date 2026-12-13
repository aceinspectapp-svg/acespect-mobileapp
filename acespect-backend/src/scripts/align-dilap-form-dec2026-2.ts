// Form changes from the client's December 2026 feedback, round 2 (Dilapidation House first; the same patterns elsewhere):
//   1. The combined "Bouncy floors / sloping floors / binding doors & windows" question (Internal Areas) becomes four questions --
//      Bouncy floors? / Sloping floors? / Binding doors? / Binding windows? -- each Yes / No / No access / Not in scope / Other, with a
//      "Where? Describe" box on Yes. Dilapidation House (movementObserved) and Dilapidation Commercial (gen_movementObserved).
//   2. "No visible significant damage" is an answer to the element questions that have their own photos (cladding, windows / doors,
//      eaves, downpipes / gutters), exclusive of the defects listed with it.
//   3. Dilapidation House Internal Areas: the rooms come first, then the general questions.
//   PPI House (Pre-Purchase / Residential House): two yes/no checks (alfresco sagging and movement, pool subsidence) get No access /
//      Not in scope / Other; "No visible significant damage" on its element checklists; each group's photos move above its condition.
//   4. One order inside every section / repeated item: description and material -> photos -> condition -> no defects observed? ->
//      defects -> overview -> sections obscured by -> element questions (each with its photos) -> notes.
// The target order of every list is in align-dilap-form-dec2026-2.data.json. The report keeps its own order (acespect-web
// src/web/reportFieldOrder.ts): only the form changes.
//
// Fields are found by key, never by position. A field the target order doesn't name (added later in the template editor) stays right
// after the field it follows now. Anything not found is skipped and listed. Only the report types in the data file are ever touched.
// Idempotent: a second run changes nothing. Old inspections keep their answers: no answered key is renamed, and the removed movement
// questions are still read by the website for inspections that answered them (acespect-web/src/web/retiredFields.ts).
//
//   npx tsx src/scripts/align-dilap-form-dec2026-2.ts              # dry run against the database (the default): prints what would change
//   npx tsx src/scripts/align-dilap-form-dec2026-2.ts --apply      # publish new template versions (localhost databases only)
//   node dist/scripts/align-dilap-form-dec2026-2.js --apply --production   # on the live server (Kudu SSH): the extra flag allows a
//                                                                          # non-localhost database, so it is never written to by accident
//   npx tsx src/scripts/align-dilap-form-dec2026-2.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import type { Field, Option } from './lib/align-helpers';

interface ProfilePlan {
  /** section -> list path ("" = the section's own fields, "rooms", "parts", ...) -> the keys in their new order. */
  orders: Record<string, Record<string, string[]>>;
  /** The Internal Areas movement question's key prefix ("" or "gen_"), when this report type has it. */
  movementPrefix?: string;
  /** section -> list path -> the element questions that get "No visible significant damage". */
  noVisibleDamage?: Record<string, Record<string, string[]>>;
  /** section -> list path -> yes/no checks that also get No access / Not in scope / Other (PPI House). Values yes / no are kept. */
  moreAnswers?: Record<string, Record<string, string[]>>;
}
export const DATA: { profiles: Record<string, ProfilePlan> } = JSON.parse(readFileSync(join(__dirname, 'align-dilap-form-dec2026-2.data.json'), 'utf-8'));
export const PROFILES = Object.keys(DATA.profiles);

export const MOVEMENT_QUESTIONS = [
  { key: 'bouncyFloors', label: 'Bouncy floors?' },
  { key: 'slopingFloors', label: 'Sloping floors?' },
  { key: 'bindingDoors', label: 'Binding doors?' },
  { key: 'bindingWindows', label: 'Binding windows?' },
] as const;
export const MOVEMENT_ANSWERS: Option[] = [
  { label: 'Yes', value: 'yes' },
  { label: 'No', value: 'no' },
  { label: 'No access', value: 'no_access' },
  { label: 'Not in scope', value: 'not_in_scope' },
];
export const NO_VISIBLE_DAMAGE: Option = { label: 'No visible significant damage', value: 'no_visible_significant_damage', exclusive: true };

export interface SectionResult {
  changes: string[];
  skipped: string[];
}

const profileKey = (row: { inspectionType: string; propertyType: string }): string => `${row.inspectionType}/${row.propertyType}`;
const keys = (fields: Field[]): string => fields.map((f) => f.key).join(' > ');
const renumber = (fields: Field[]): void => fields.forEach((f, i) => (f.order = i));
const sortByOrder = (fields: Field[]): void => {
  const indexed = fields.map((f, i) => ({ f, i }));
  indexed.sort((a, b) => (a.f.order ?? 0) - (b.f.order ?? 0) || a.i - b.i);
  fields.splice(0, fields.length, ...indexed.map((x) => x.f));
};

/** The list at `path` ("" = the section's own fields; "rooms" or "a.b" = a repeating group's item fields), found by key. */
function listAt(fields: Field[], path: string): Field[] | undefined {
  let list: Field[] | undefined = fields;
  for (const key of path ? path.split('.') : []) {
    const g: Field | undefined = list?.find((f) => f.key === key);
    list = g?.type === 'repeating-group' ? g.itemFields : undefined;
  }
  return list;
}

/** 1. The combined movement question -> four questions, in its place. */
function splitMovement(fields: Field[], prefix: string, out: SectionResult): void {
  sortByOrder(fields);
  const where = `internal_areas.${prefix}movementObserved`;
  if (fields.some((f) => f.key === `${prefix}${MOVEMENT_QUESTIONS[0].key}`)) return void out.skipped.push(`${where}: already split`);
  const old = fields.find((f) => f.key === `${prefix}movementObserved`);
  if (!old) return void out.skipped.push(`${where}: not found: split skipped`);
  const at = fields.indexOf(old);
  const added: Field[] = MOVEMENT_QUESTIONS.flatMap((q) => [
    {
      key: `${prefix}${q.key}`,
      type: 'pill-select',
      label: q.label,
      order: 0,
      required: old.required ?? true,
      allowOther: true,
      options: MOVEMENT_ANSWERS.map((o) => ({ ...o })),
      ...(old.sectionLetter ? { sectionLetter: old.sectionLetter } : {}),
    },
    {
      key: `${prefix}${q.key}Where`,
      type: 'textarea',
      label: 'Where? Describe',
      order: 0,
      required: true,
      gate: { fieldKey: `${prefix}${q.key}`, equals: 'yes' },
      ...(old.sectionLetter ? { sectionLetter: old.sectionLetter } : {}),
    },
  ]);
  const removed = fields.filter((f) => f.key === `${prefix}movementObserved` || f.key === `${prefix}movementWhere`);
  for (const f of removed) fields.splice(fields.indexOf(f), 1);
  fields.splice(at, 0, ...added);
  renumber(fields);
  out.changes.push(
    `- ${removed.map((f) => `internal_areas.${f.key}`).join(', ')} removed (old answers still print: retiredFields.ts)\n` +
      `  + internal_areas: ${MOVEMENT_QUESTIONS.map((q) => `${prefix}${q.key} "${q.label}"`).join(', ')}` +
      ` -- Yes / No / No access / Not in scope / Other (typed), each with "Where? Describe" on Yes`,
  );
}

/** 2. "No visible significant damage", first, exclusive. */
function addNoVisibleDamage(sectionKey: string, fields: Field[], plan: Record<string, string[]>, out: SectionResult): void {
  for (const [path, fieldKeys] of Object.entries(plan)) {
    const list = listAt(fields, path);
    for (const key of fieldKeys) {
      const where = `${sectionKey}.${path ? `${path}.` : ''}${key}`;
      const f = list?.find((x) => x.key === key);
      if (!f?.options) {
        out.skipped.push(`${where}: not found: "No visible significant damage" skipped`);
        continue;
      }
      if (f.options.some((o) => o.value === NO_VISIBLE_DAMAGE.value || o.label.toLowerCase() === NO_VISIBLE_DAMAGE.label.toLowerCase())) {
        out.skipped.push(`${where}: already has "No visible significant damage"`);
        continue;
      }
      f.options.unshift({ ...NO_VISIBLE_DAMAGE });
      out.changes.push(`+ ${where} option "No visible significant damage" (exclusive)`);
    }
  }
}

/** 1 (PPI House). A yes/no check -> Yes / No / No access / Not in scope / Other, same key, so old "yes" / "no" answers still read. */
function addMoreAnswers(sectionKey: string, fields: Field[], plan: Record<string, string[]>, out: SectionResult): void {
  for (const [path, fieldKeys] of Object.entries(plan)) {
    const list = listAt(fields, path);
    for (const key of fieldKeys) {
      const where = `${sectionKey}.${path ? `${path}.` : ''}${key}`;
      const f = list?.find((x) => x.key === key);
      if (!f) {
        out.skipped.push(`${where}: not found: extra answers skipped`);
        continue;
      }
      if (f.type === 'pill-select' && f.options?.some((o) => o.value === 'no_access')) {
        out.skipped.push(`${where}: already has the extra answers`);
        continue;
      }
      if (f.type !== 'yesno') {
        out.skipped.push(`${where}: is ${f.type}, not yes/no: extra answers skipped`);
        continue;
      }
      f.type = 'pill-select';
      f.allowOther = true;
      f.options = MOVEMENT_ANSWERS.map((o) => ({ ...o }));
      out.changes.push(`~ ${where} yes/no -> Yes / No / No access / Not in scope / Other (typed)`);
    }
  }
}

/**
 * 3 / 4. `list` in the target order. Fields the target doesn't name stay right after the field they follow now; target keys that
 * aren't there are listed as skipped.
 */
export function putInOrder(list: Field[], target: string[], where: string, out: SectionResult): void {
  sortByOrder(list);
  const before = keys(list);
  const byKey = new Map(list.map((f) => [f.key, f]));
  const missing = target.filter((k) => !byKey.has(k));
  const next: Field[] = target.filter((k) => byKey.has(k)).map((k) => byKey.get(k)!);
  const named = new Set(target);
  list.forEach((f, i) => {
    if (named.has(f.key)) return;
    const prev = list.slice(0, i).reverse().find((p) => next.includes(p));
    next.splice(prev ? next.indexOf(prev) + 1 : 0, 0, f);
  });
  list.splice(0, list.length, ...next);
  renumber(list);
  if (missing.length) out.skipped.push(`${where}: not found, left out of the order: ${missing.join(', ')}`);
  if (keys(list) !== before) out.changes.push(`~ ${where} reordered\n      before: ${before}\n      after:  ${keys(list)}`);
}

/** Applies every change for one section of one report type, in place. */
export function alignSection(profile: string, sectionKey: string, fields: Field[]): SectionResult {
  const plan = DATA.profiles[profile];
  if (!plan) throw new Error(`refusing to touch ${profile}: not one of ${PROFILES.join(', ')}`);
  const out: SectionResult = { changes: [], skipped: [] };
  if (sectionKey === 'internal_areas' && plan.movementPrefix !== undefined) splitMovement(fields, plan.movementPrefix, out);
  const more = plan.moreAnswers?.[sectionKey];
  if (more) addMoreAnswers(sectionKey, fields, more, out);
  const nv = plan.noVisibleDamage?.[sectionKey];
  if (nv) addNoVisibleDamage(sectionKey, fields, nv, out);
  for (const [path, target] of Object.entries(plan.orders[sectionKey] ?? {})) {
    const list = listAt(fields, path);
    const where = `${sectionKey}${path ? `.${path}` : ''}`;
    if (!list) {
      out.skipped.push(`${where}: not found: reorder skipped`);
      continue;
    }
    putInOrder(list, target, where, out);
  }
  return out;
}

/** The sections a report type's changes touch. */
export function sectionsOf(profile: string): string[] {
  const plan = DATA.profiles[profile]!;
  return [...new Set([...Object.keys(plan.orders), ...Object.keys(plan.noVisibleDamage ?? {}), ...Object.keys(plan.moreAnswers ?? {}), ...(plan.movementPrefix !== undefined ? ['internal_areas'] : [])])];
}

export function assertProfile(row: { inspectionType: string; propertyType: string }): void {
  if (!DATA.profiles[profileKey(row)]) throw new Error(`refusing to touch ${profileKey(row)}: this script only changes ${PROFILES.join(', ')}`);
}

/** --apply writes to localhost databases only, unless --production is also given (the live server, run deliberately). */
export function assertLocalDatabase(url: string | undefined, production = false): void {
  if (production) return;
  const host = url ? (() => { try { return new URL(url).hostname; } catch { return ''; } })() : '';
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error(`refusing to write to ${host || 'an unknown database'}: localhost only`);
}

function printResult(title: string, r: SectionResult, version: string): void {
  console.log(`\n## ${title} ${version}`);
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
  console.log(`align-dilap-form-dec2026-2 (${mode}) -- ${PROFILES.join(', ')} only`);

  if (mode === 'snapshot') {
    const path = join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json');
    const rows: SnapshotRow[] = JSON.parse(readFileSync(path, 'utf-8'));
    let n = 0;
    for (const profile of PROFILES) {
      for (const sectionKey of sectionsOf(profile)) {
        const row = rows.find((r) => profileKey(r) === profile && r.sectionKey === sectionKey);
        if (!row) {
          console.log(`\n## ${profile} ${sectionKey}\n  (skipped) not in the snapshot`);
          continue;
        }
        assertProfile(row);
        const r = alignSection(profile, sectionKey, row.fields);
        if (r.changes.length) {
          row.version += 1;
          n += 1;
        }
        printResult(`${profile} ${sectionKey}`, r, r.changes.length ? `v${row.version - 1} -> v${row.version}` : `v${row.version}`);
      }
    }
    if (n > 0) writeFileSync(path, JSON.stringify(rows, null, 2) + '\n');
    console.log(`\n${n} section(s) updated in ${path}`);
    return;
  }

  if (mode === 'apply') assertLocalDatabase(process.env.DATABASE_URL, process.argv.includes('--production'));
  // Database: work on whatever is PUBLISHED now, so later edits made in the template editor are kept.
  const { prisma } = await import('../lib/prisma');
  const admin = mode === 'apply' ? await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' } }) : null;
  if (mode === 'apply' && !admin) throw new Error('no ADMIN user found');
  let changed = 0;
  for (const profile of PROFILES) {
    const [inspectionType, propertyType] = profile.split('/') as [string, string];
    for (const sectionKey of sectionsOf(profile)) {
      const where = { inspectionType, propertyType, sectionKey };
      const published = await prisma.inspectionTemplate.findFirst({ where: { ...where, status: 'PUBLISHED' }, orderBy: { version: 'desc' } });
      if (!published) {
        console.log(`\n## ${profile} ${sectionKey}\n  (skipped) nothing published`);
        continue;
      }
      assertProfile(published);
      const fields = JSON.parse(JSON.stringify(published.fields)) as Field[];
      const r = alignSection(profile, sectionKey, fields);
      if (!r.changes.length) {
        printResult(`${profile} ${sectionKey}`, r, `v${published.version} (already aligned)`);
        continue;
      }
      changed += 1;
      const latest = await prisma.inspectionTemplate.findFirst({ where, orderBy: { version: 'desc' }, select: { version: true } });
      const next = Math.max(published.version, latest?.version ?? 0) + 1;
      printResult(`${profile} ${sectionKey}`, r, `v${published.version} -> ${mode === 'apply' ? 'publishing' : 'would publish'} v${next}`);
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
