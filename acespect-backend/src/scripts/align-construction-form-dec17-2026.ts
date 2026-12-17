// Construction Stage form changes (17 December 2026), all 8 stages (pp, sd, fr, lu, fx, pci, sf, lf), House and Apartment:
//   1. Every checklist section gets two optional fields at the top: "Photos" (sectionPhotos), then "Notes" (sectionNotes, a text box).
//      Not Job Information, Description, Defects, Previous Defects, Client List of Issues, Statement & Notes or Part 2: Identified
//      Defects (PCI's typical-defects list). Existing photo fields ("Photo showing the digital level" ...) stay where they are.
//   2. Every Roof section (fr/sf Roof Frame, lu/lf Roofing, pci Roof) ends with an "Other" item (roof_other): the section's own answer
//      buttons (OK / No — defect on Frame, OK / Defect on Roofing, OK / N/A / Defect on PCI), counted as a defect like the others
//      (defectOn), with a required "Describe" text box (roof_other_note) shown only when it is a defect. PCI House already had both:
//      its "Other — describe" box becomes that required "Describe" box.
//   3. Description: "Plans & specifications" (plansSpecs) and its "Other plans or documents — specify" (plansSpecsOther), and the "Client
//      list of issues" question (clientIssuesList), are removed. The Client List of Issues section stays.
//   4. Description: the neighbouring-properties photos (neighbourPhotos) are removed.
//   5. Description: "Safety issues" and its "Describe safety matters" move to the bottom of the section.
//   6. "Describe safety matters" shows, and is required, only when "Safety issues" is Yes.
//
// The removed questions still print for an inspection that answered them (acespect-web/src/web/retiredFields.ts).
//
// Production templates may have been changed in the template editor since the snapshot, so fields are found by key, never by position.
// A section whose fields are not as expected is skipped and listed -- never guessed at.
//
// Idempotent: run it twice and the second run changes nothing.
//
//   npx tsx src/scripts/align-construction-form-dec17-2026.ts              # dry run against the database (the default)
//   npx tsx src/scripts/align-construction-form-dec17-2026.ts --apply      # publish new template versions
//   npx tsx src/scripts/align-construction-form-dec17-2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//
// --apply publishes a new version of each changed section (the old one is archived), so an inspection already in progress on a phone
// keeps the version it started with.
import { readFileSync, writeFileSync } from 'fs';
import { isDeepStrictEqual } from 'util';
import { join } from 'path';
import type { Field, Option } from './lib/align-helpers';

export const STAGES = ['pp', 'sd', 'fr', 'lu', 'fx', 'pci', 'sf', 'lf'] as const;
export const PROPERTY_TYPES = ['residential_house', 'apartment'] as const;
const INSPECTION_TYPE = 'construction_stage';

/** Sections that are not checklists: no Photos / Notes. */
const NOT_CHECKLIST = /^(job-info|.+_(description|defects|previous_defects|client_issues|summary|typical_defects))$/;
export const ROOF_SECTIONS = ['fr_roof_frame', 'sf_roof_frame', 'lu_roofing', 'lf_roofing', 'pci_roof'] as const;

export const PHOTOS = 'sectionPhotos';
export const NOTES = 'sectionNotes';
export const OTHER = 'roof_other';
export const DESCRIBE = 'roof_other_note';
export const REMOVED = ['plansSpecs', 'plansSpecsOther', 'clientIssuesList', 'neighbourPhotos'] as const;
const SAFETY = 'safetyIssues';
const SAFETY_DESCRIBE = 'safetyDescribe';

const GREEN = '#1FA463';
const RED = '#E63329';
const GREY = '#94A1B2';
/** The roof sections' own answer buttons. */
function roofOptions(sectionKey: string): { options: Option[]; defect: string } {
  if (sectionKey.startsWith('pci_')) {
    return { options: [{ color: GREEN, label: 'OK', value: 'ok' }, { color: GREY, label: 'N/A', value: 'n_a' }, { color: RED, label: 'Defect', value: 'defect' }], defect: 'defect' };
  }
  if (sectionKey.endsWith('_roof_frame')) {
    return { options: [{ color: GREEN, label: 'OK', value: 'ok' }, { color: RED, label: 'No — defect', value: 'no_defect' }], defect: 'no_defect' };
  }
  return { options: [{ color: GREEN, label: 'OK', value: 'ok' }, { color: RED, label: 'Defect', value: 'defect' }], defect: 'defect' };
}

export interface SectionResult {
  changes: string[];
  skipped: string[];
}

const byOrder = (fields: Field[]): Field[] =>
  fields.map((f, i) => ({ f, i })).sort((a, b) => (a.f.order ?? 0) - (b.f.order ?? 0) || a.i - b.i).map((x) => x.f);
/** Puts `sorted` back into `fields` with orders 0, 1, 2 ... */
const renumber = (fields: Field[], sorted: Field[]): void => {
  sorted.forEach((f, i) => (f.order = i));
  fields.splice(0, fields.length, ...sorted);
};

export const isChecklist = (sectionKey: string): boolean => !NOT_CHECKLIST.test(sectionKey);

/** 1. Photos then Notes at the top of a checklist section. */
function addPhotosAndNotes(fields: Field[], out: SectionResult): void {
  const sorted = byOrder(fields);
  const top: Field[] = [];
  if (!fields.some((f) => f.key === PHOTOS)) {
    top.push({ key: PHOTOS, type: 'photos', label: 'Photos', order: 0, required: false });
    out.changes.push(`+ ${PHOTOS} "Photos" (photos, optional, top of the section)`);
  }
  if (!fields.some((f) => f.key === NOTES)) {
    top.push({ key: NOTES, type: 'textarea', label: 'Notes', order: 0, required: false });
    out.changes.push(`+ ${NOTES} "Notes" (text box, optional, under Photos)`);
  }
  if (!top.length) {
    // Already added: fine where they are at the top; elsewhere (moved in the template editor), left where the office put them.
    const [a, b] = sorted;
    if (a?.key !== PHOTOS || b?.key !== NOTES) out.skipped.push(`${PHOTOS} / ${NOTES}: already there, not at the top: left where they are`);
    return;
  }
  // Photos first, then Notes, then everything else as it was.
  const rest = sorted.filter((f) => f.key !== PHOTOS && f.key !== NOTES);
  const keep = [PHOTOS, NOTES].map((k) => fields.find((f) => f.key === k) ?? top.find((f) => f.key === k)!);
  renumber(fields, [...keep, ...rest]);
}

/** 2. "Other" + its required "Describe" box at the end of a Roof section. */
function addRoofOther(sectionKey: string, fields: Field[], out: SectionResult): void {
  const { options, defect } = roofOptions(sectionKey);
  const set = (f: Field, prop: string, value: unknown, why: string): void => {
    if (isDeepStrictEqual(f[prop], value)) return;
    if (value === undefined) delete f[prop];
    else f[prop] = value;
    out.changes.push(`~ ${f.key}: ${why}`);
  };
  let other = fields.find((f) => f.key === OTHER);
  let describe = fields.find((f) => f.key === DESCRIBE);
  if (other && other.type !== 'pill-select') {
    out.skipped.push(`${OTHER} is a ${other.type}, not answer buttons: nothing changed, look at it in the template editor`);
    return;
  }
  if (describe && describe.type !== 'textarea' && describe.type !== 'text') {
    out.skipped.push(`${DESCRIBE} is a ${describe.type}: nothing changed, look at it in the template editor`);
    return;
  }
  const sorted = byOrder(fields);
  // PCI's single group is "Roof"; on Frame and Roofing the item gets its own "Other" group (their last groups are switched on by a question).
  const sectionLetter = sectionKey.startsWith('pci_') ? (other?.sectionLetter as string | undefined) ?? 'Roof' : 'Other';
  if (!other) {
    other = { key: OTHER, type: 'pill-select', label: 'Other', order: 0, required: false, options, defectOn: [defect], sectionLetter };
    out.changes.push(`+ ${OTHER} "Other" (${options.map((o) => o.label).join(' / ')}, a defect on ${defect}, end of the section)`);
  } else if (!isDeepStrictEqual(other.defectOn, [defect]) || !other.options?.some((o) => o.value === defect)) {
    out.skipped.push(`${OTHER} is there but is not counted as a defect on "${defect}": nothing changed, look at it in the template editor`);
    return;
  }
  const gate = { fieldKey: OTHER, equals: defect };
  if (!describe) {
    describe = { key: DESCRIBE, type: 'textarea', label: 'Describe', order: 0, required: true, gate, sectionLetter: other.sectionLetter ?? sectionLetter };
    out.changes.push(`+ ${DESCRIBE} "Describe" (text box, required, shown only when Other is ${options.find((o) => o.value === defect)!.label})`);
  } else {
    set(describe, 'type', 'textarea', 'a text box of several lines');
    set(describe, 'label', 'Describe', '"Describe"');
    set(describe, 'gate', gate, `shown only when Other is ${options.find((o) => o.value === defect)!.label}`);
    set(describe, 'required', true, 'required');
  }
  // Other, then Describe, at the very end.
  renumber(fields, [...sorted.filter((f) => f.key !== OTHER && f.key !== DESCRIBE), other, describe]);
}

/** 3-6. Description. */
function alignDescription(fields: Field[], out: SectionResult): void {
  for (const key of REMOVED) {
    const i = fields.findIndex((f) => f.key === key);
    if (i === -1) continue;
    out.changes.push(`- ${key} "${fields[i]!.label}"`);
    fields.splice(i, 1);
  }
  const safety = fields.find((f) => f.key === SAFETY);
  const describe = fields.find((f) => f.key === SAFETY_DESCRIBE);
  if (!safety || !describe) {
    out.skipped.push(`${SAFETY} / ${SAFETY_DESCRIBE} not found: not moved`);
    renumber(fields, byOrder(fields));
    return;
  }
  const gate = describe.gate as { fieldKey?: string; equals?: string } | undefined;
  if (!gate || gate.fieldKey !== SAFETY || gate.equals !== 'yes') {
    describe.gate = { fieldKey: SAFETY, equals: 'yes' };
    out.changes.push(`~ ${SAFETY_DESCRIBE}: shown only when ${SAFETY} is Yes`);
  }
  if (describe.required !== true) {
    describe.required = true;
    out.changes.push(`~ ${SAFETY_DESCRIBE}: required (when shown)`);
  }
  const sorted = byOrder(fields);
  const rest = sorted.filter((f) => f !== safety && f !== describe);
  const wanted = [...rest, safety, describe];
  if (!wanted.every((f, i) => sorted[i] === f)) out.changes.push(`~ ${SAFETY}, ${SAFETY_DESCRIBE}: moved to the bottom of the section`);
  renumber(fields, wanted);
}

/** Applies every change for one section, in place. */
export function alignSection(sectionKey: string, fields: Field[]): SectionResult {
  const out: SectionResult = { changes: [], skipped: [] };
  const before = JSON.stringify(fields);
  if (sectionKey.endsWith('_description')) alignDescription(fields, out);
  else if (isChecklist(sectionKey)) {
    addPhotosAndNotes(fields, out);
    if ((ROOF_SECTIONS as readonly string[]).includes(sectionKey)) addRoofOther(sectionKey, fields, out);
  }
  // Only the order numbers changed back to what they were: nothing to publish.
  if (!out.changes.length && JSON.stringify(fields) !== before) fields.splice(0, fields.length, ...(JSON.parse(before) as Field[]));
  return out;
}

export function assertProfile(row: { inspectionType: string; propertyType: string; sectionKey: string }): void {
  const stage = row.sectionKey.split('_')[0] as (typeof STAGES)[number];
  if (row.inspectionType !== INSPECTION_TYPE || !(PROPERTY_TYPES as readonly string[]).includes(row.propertyType) || !STAGES.includes(stage)) {
    throw new Error(`refusing to touch ${row.inspectionType}/${row.propertyType}/${row.sectionKey}: not one of this script's templates`);
  }
}

/** The sections this script reads: every Construction Stage section of the 8 stages, House and Apartment, except Job Information. */
export const wanted = (row: { inspectionType: string; propertyType: string; sectionKey: string }): boolean =>
  row.inspectionType === INSPECTION_TYPE &&
  (PROPERTY_TYPES as readonly string[]).includes(row.propertyType) &&
  (STAGES as readonly string[]).includes(row.sectionKey.split('_')[0]!) &&
  (row.sectionKey.endsWith('_description') || isChecklist(row.sectionKey));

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
  console.log(`align-construction-form-dec17-2026 (${mode})`);

  if (mode === 'snapshot') {
    const path = join(__dirname, '..', '..', 'prisma', 'templates-snapshot.json');
    const rows: SnapshotRow[] = JSON.parse(readFileSync(path, 'utf-8'));
    let n = 0;
    for (const row of rows.filter(wanted)) {
      assertProfile(row);
      const r = alignSection(row.sectionKey, row.fields);
      if (r.changes.length) {
        row.version += 1;
        n += 1;
      }
      printResult(`${row.propertyType} ${row.sectionKey}`, r, r.changes.length ? `v${row.version - 1} -> v${row.version}` : `v${row.version}`);
    }
    if (n > 0) writeFileSync(path, JSON.stringify(rows, null, 2) + '\n');
    console.log(`\n${n} section(s) updated in ${path}`);
    return;
  }

  // Database: work on whatever is PUBLISHED now, so later edits made in the template editor are kept.
  const { prisma } = await import('../lib/prisma');
  const admin = mode === 'apply' ? await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' } }) : null;
  if (mode === 'apply' && !admin) throw new Error('no ADMIN user found');
  const published = await prisma.inspectionTemplate.findMany({ where: { inspectionType: INSPECTION_TYPE, status: 'PUBLISHED' }, orderBy: [{ propertyType: 'asc' }, { sectionKey: 'asc' }, { version: 'desc' }] });
  const seen = new Set<string>();
  let changed = 0;
  for (const t of published) {
    const where = { inspectionType: t.inspectionType, propertyType: t.propertyType, sectionKey: t.sectionKey };
    const id = `${t.propertyType}|${t.sectionKey}`;
    if (!wanted(t) || seen.has(id)) continue;
    seen.add(id);
    assertProfile(t);
    const fields = JSON.parse(JSON.stringify(t.fields)) as Field[];
    const r = alignSection(t.sectionKey, fields);
    const name = `${t.propertyType} ${t.sectionKey}`;
    if (!r.changes.length) {
      printResult(name, r, `v${t.version} (nothing to change)`);
      continue;
    }
    changed += 1;
    const latest = await prisma.inspectionTemplate.findFirst({ where, orderBy: { version: 'desc' }, select: { version: true } });
    const next = Math.max(t.version, latest?.version ?? 0) + 1;
    printResult(name, r, `v${t.version} -> ${mode === 'apply' ? 'publishing' : 'would publish'} v${next}`);
    if (mode !== 'apply') continue;
    await prisma.$transaction(async (tx) => {
      await tx.inspectionTemplate.updateMany({ where: { ...where, status: 'PUBLISHED' }, data: { status: 'ARCHIVED' } });
      await tx.inspectionTemplate.create({
        data: {
          ...where,
          name: t.name,
          version: next,
          status: 'PUBLISHED',
          publishedAt: new Date(),
          fields: fields as object,
          ...(t.layout ? { layout: t.layout as object } : {}),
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
