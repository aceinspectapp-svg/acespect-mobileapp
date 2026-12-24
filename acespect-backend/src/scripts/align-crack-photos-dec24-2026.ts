// Manager feedback of 24 December 2026, point C: an answer that means a crack needs a photo. The template side, for the report types the
// Dilapidation work of Dec 22 (align-dilap-feedback-dec22-2026.ts) did not cover. Run it AFTER that script: --apply refuses while the
// Dilapidation templates still need it.
//
//   1. A photo in every defect record (`repeat.requiredInEach` gains "photos"), as the Dilapidation lists have since Dec 22:
//      every defect list of Investigations House, Apartment and Commercial and of PPI House, Apartment and Commercial, and the Public
//      Assets street lists that had none: guard rails, retaining walls and bridges.
//   2. "Notable Cracking?" = Yes needs at least one crack recorded (the Cracks list's `repeat.requireWhen` becomes that answer; it was the
//      condition being Average or Poor, which only applied once Yes had opened the list anyway). With 1, each crack needs a photo.
//   3. A crack answer whose photo was optional opens a photo question of its own, which must be answered:
//        - "Render cracking" (Cladding observations) on each elevation: Investigations House, Apartment and Commercial, PPI Apartment and
//          Commercial -- "Render cracking photos";
//        - PPI House: the driveway's "Minor cracking" / "Major cracking or subsidence ...", the fences' "Brickwork fences cracking" and the
//          paving's "Minor cracking" / "Significant cracking or subsidence ..." -- "Cracking photos";
//        - Construction's Typical defects "Roof tiles cracked / chipped": its photos, already asked, become required.
//
// Production templates may have been changed in the template editor since the snapshot, so every field is found by its key and every
// crack answer by its label in that field's options. Anything not there is skipped -- never guessed at. Only the report types below are
// read or written. Idempotent: run it twice and the second run changes nothing. Old inspections keep their answers: nothing is renamed or
// removed, and nothing prints differently -- a new photo question's photos print with the item's other photos.
//
//   npx tsx src/scripts/align-crack-photos-dec24-2026.ts              # dry run against the database (the default): prints what would change
//   npx tsx src/scripts/align-crack-photos-dec24-2026.ts --apply      # publish new template versions
//   npx tsx src/scripts/align-crack-photos-dec24-2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with.
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { isDeepStrictEqual } from 'util';
import type { Field } from './lib/align-helpers';
import { alignFeedback, INSPECTION_TYPE as DILAP, PROPERTY_TYPES as DILAP_TYPES } from './align-dilap-feedback-dec22-2026';

type Profile = { inspectionType: string; propertyType: string };
type Rules = {
  /** 1: every defect list, or only those named. */
  everyDefectPhoto?: true | string[];
  /** 2: "Notable Cracking?" = Yes needs a crack. */
  notableCracking?: boolean;
  /** 3: by section, the questions whose crack answers open a photo question of their own. */
  crackPhotos?: Record<string, { key: string; photoKey: string; label: string }[]>;
  /** 3: a photo question already opened by a crack answer becomes required (Construction's Typical defects). */
  crackPhotosRequired?: boolean;
};

const RENDER_CRACKING = { elevations: [{ key: 'claddingObs', photoKey: 'renderCrackingPhotos', label: 'Render cracking photos' }] };
/** PPI House: the driveway's, fences' and paving's cracking answers (their "checks"). */
const PPI_HOUSE_CRACKING = Object.fromEntries(['driveway', 'fences', 'paving_paths'].map((s) => [s, [{ key: 'checks', photoKey: 'crackingPhotos', label: 'Cracking photos' }]]));
/** The Public Assets street lists with no "Any damage / defects?" of their own, so Dec 22 left them out. */
export const PUBLIC_ASSET_LISTS = ['guardRailsDamages', 'retainingWallsDamages', 'bridgesDamages'];

export const RULES: Record<string, Rules> = {
  'investigations|residential_house': { everyDefectPhoto: true, notableCracking: true, crackPhotos: RENDER_CRACKING },
  'investigations|apartment': { everyDefectPhoto: true, notableCracking: true, crackPhotos: RENDER_CRACKING },
  'investigations|commercial_properties': { everyDefectPhoto: true, notableCracking: true, crackPhotos: RENDER_CRACKING },
  'pre_purchase|apartment': { everyDefectPhoto: true, notableCracking: true, crackPhotos: RENDER_CRACKING },
  'pre_purchase|commercial_properties': { everyDefectPhoto: true, notableCracking: true, crackPhotos: RENDER_CRACKING },
  // Confirmed separately by the manager (PPI House is otherwise left as it is): its form only -- the report prints as before.
  'pre_purchase|residential_house': { everyDefectPhoto: true, crackPhotos: PPI_HOUSE_CRACKING },
  'dilapidation|public_assets': { everyDefectPhoto: PUBLIC_ASSET_LISTS },
  'construction_stage|residential_house': { crackPhotosRequired: true },
  'construction_stage|apartment': { crackPhotosRequired: true },
};
export const PROFILES: Profile[] = Object.keys(RULES).map((k) => {
  const [inspectionType, propertyType] = k.split('|') as [string, string];
  return { inspectionType, propertyType };
});

export interface SectionResult {
  changes: string[];
  skipped: string[];
}

const CRACK = /crack/i;
type Repeat = { requireWhen?: { fieldKey: string; equals: string[] }; requiredInEach?: string[]; [k: string]: unknown };
type Gate = { fieldKey: string; equals?: string; equalsAny?: string[]; also?: unknown };

function set(target: Record<string, unknown>, prop: string, value: unknown, out: SectionResult, what: string): void {
  if (isDeepStrictEqual(target[prop], value)) return;
  target[prop] = value;
  out.changes.push(what);
}

/** Every level of a form: the section's own fields and each repeated item's. */
function levels(fields: Field[], where = '', out: { fields: Field[]; where: string }[] = []): { fields: Field[]; where: string }[] {
  out.push({ fields, where });
  for (const f of fields) if (f.type === 'repeating-group' && f.itemFields) levels(f.itemFields, `${where}${f.key}.`, out);
  return out;
}

/** Puts `field` straight after `after`, in the list and in the form's order (what came after it moves down one). */
function insertAfter(fields: Field[], after: Field, field: Field): void {
  for (const f of fields) if (f.order > after.order) f.order += 1;
  fields.splice(fields.indexOf(after) + 1, 0, { ...field, order: after.order + 1 });
}

/** Applies every change to one section's fields, in place. */
export function alignCrackPhotos(profile: Profile, sectionKey: string, fields: Field[]): SectionResult {
  const out: SectionResult = { changes: [], skipped: [] };
  const rules = RULES[`${profile.inspectionType}|${profile.propertyType}`];
  if (!rules) return out;
  const wanted = rules.crackPhotos?.[sectionKey] ?? [];
  const found = new Set<string>();
  for (const { fields: level, where } of levels(fields)) {
    for (const list of level.filter((f) => f.type === 'damage-list')) {
      // 1. A photo in every defect.
      const named = rules.everyDefectPhoto === true || (Array.isArray(rules.everyDefectPhoto) && rules.everyDefectPhoto.includes(list.key));
      if (named) {
        const photos = list.itemFields?.find((f) => f.key === 'photos' && f.type === 'photos');
        const repeat = (list.repeat ?? {}) as Repeat;
        if (!photos) out.skipped.push(`${where}${list.key}: a defect has no photos to take`);
        else if (!(repeat.requiredInEach ?? []).includes('photos')) {
          list.repeat = repeat;
          set(repeat as Record<string, unknown>, 'requiredInEach', [...(repeat.requiredInEach ?? []), 'photos'], out, `${where}${list.key}: every defect needs a photo`);
        }
      }
      // 2. "Notable Cracking?" = Yes needs a crack.
      const gate = list.gate as Gate | undefined;
      if (rules.notableCracking && gate && /(^|_)notableCracking$/.test(gate.fieldKey) && gate.equals === 'yes') {
        const repeat = (list.repeat ?? {}) as Repeat;
        list.repeat = repeat;
        const was = repeat.requireWhen ? ` (was: ${repeat.requireWhen.fieldKey} ${repeat.requireWhen.equals.join(' / ')})` : '';
        set(repeat as Record<string, unknown>, 'requireWhen', { fieldKey: gate.fieldKey, equals: ['yes'] }, out, `${where}${list.key}: ${gate.fieldKey} Yes needs at least one crack${was}`);
      }
    }
    // 3. A crack answer opens a photo question of its own.
    for (const w of wanted) {
      const q = level.find((f) => f.key === w.key);
      if (!q) continue;
      found.add(w.key);
      const cracks = (q.options ?? []).filter((o) => CRACK.test(o.label)).map((o) => o.value);
      if (!cracks.length) {
        out.skipped.push(`${where}${w.key}: no crack answer among its options`);
        continue;
      }
      const field: Field = { key: w.photoKey, type: 'photos', label: w.label, order: 0, required: true, gate: { fieldKey: q.key, equalsAny: cracks } };
      if (typeof q.sectionLetter === 'string') field.sectionLetter = q.sectionLetter;
      const have = level.find((f) => f.key === w.photoKey);
      if (!have) {
        insertAfter(level, q, field);
        out.changes.push(`${where}${w.photoKey}: new "${w.label}", required, asked on ${q.key} ${cracks.join(' / ')}`);
      } else if (have.type !== 'photos') out.skipped.push(`${where}${w.photoKey}: is ${have.type}, not photos`);
      else {
        set(have as Record<string, unknown>, 'required', true, out, `${where}${w.photoKey}: required`);
        set(have as Record<string, unknown>, 'gate', field.gate, out, `${where}${w.photoKey}: asked on ${q.key} ${cracks.join(' / ')}`);
      }
    }
    // 3. Construction: a photo question opened only by crack answers is required.
    if (rules.crackPhotosRequired) {
      for (const p of level.filter((f) => f.type === 'photos' && f.gate)) {
        const gate = p.gate as Gate;
        const q = level.find((f) => f.key === gate.fieldKey);
        const values = gate.equalsAny ?? (gate.equals !== undefined ? [gate.equals] : []);
        const labels = values.map((v) => q?.options?.find((o) => o.value === v)?.label ?? '');
        if (!values.length || !labels.every((l) => CRACK.test(l))) continue;
        set(p as Record<string, unknown>, 'required', true, out, `${where}${p.key}: required (${labels.join(' / ')})`);
      }
    }
  }
  for (const w of wanted) if (!found.has(w.key)) out.skipped.push(`${w.key}: not on this form`);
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
  console.log(`align-crack-photos-dec24-2026 (${mode}) -- ${PROFILES.map((p) => `${p.inspectionType}/${p.propertyType}`).join(', ')}`);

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
      const r = alignCrackPhotos(row, row.sectionKey, row.fields);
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
  // This runs after align-dilap-feedback-dec22-2026: while the Dilapidation templates still need that one, say so (and refuse --apply).
  const pending: string[] = [];
  for (const propertyType of DILAP_TYPES) {
    const published = await prisma.inspectionTemplate.findMany({ where: { inspectionType: DILAP, propertyType, status: 'PUBLISHED' }, orderBy: [{ sectionKey: 'asc' }, { version: 'desc' }] });
    const seen = new Set<string>();
    for (const row of published) {
      if (seen.has(row.sectionKey)) continue;
      seen.add(row.sectionKey);
      if (alignFeedback(propertyType, row.sectionKey, JSON.parse(JSON.stringify(row.fields)) as Field[]).changes.length) pending.push(`${propertyType} ${row.sectionKey}`);
    }
  }
  if (pending.length) {
    console.log(`\nalign-dilap-feedback-dec22-2026 has not been applied yet (${pending.length} section(s): ${pending.join(', ')}). Run it with --apply first.`);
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
      const r = alignCrackPhotos(profile, row.sectionKey, fields);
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
