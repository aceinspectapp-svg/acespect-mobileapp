// Dilapidation, every property type, Dec 16 2026 (inspector requests):
//
//   1. Taking photos is never compulsory: every photo question is optional, and a recorded defect needs its description but no
//      longer a photo ("photos" leaves `repeat.requiredInEach`). Since Dec 22 2026 a defect recorded under "Any damage / defects? Yes"
//      needs a photo again (align-dilap-feedback-dec22-2026.ts): those lists are left as they are, so running this again keeps it.
//   2. One "please specify" box per "Other", not two. A question that has its own "If Other — please specify" box (a companion
//      question gated on "other") also showed the app's built-in box (`allowOther`). The built-in box goes and a plain "Other"
//      option takes its place (as fix-parts-other-gating.ts did for Public Assets' road parts), so the "Other" button stays and its
//      companion box -- the one with "Write with AI" -- is the only one. Answers typed in the old box ("__other__:<text>") still print.
//   3. Every "specify / define" box is a multi-line box, which is where the app offers "Write with AI" (they were one-line boxes).
//   4. "Colorbond" is a choice wherever a fence or a roof is described and it was missing.
//   5. Public Assets: "If so, please describe" and "If so, where and why" are asked only when their question is answered Yes.
//
// Nothing is renamed or removed and the other inspection types are left alone. Every field is found by its key, never by its
// position. Idempotent: run it twice and the second run changes nothing.
//
//   npx tsx src/scripts/align-dilap-requests-dec16-2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//   npx tsx src/scripts/align-dilap-requests-dec16-2026.ts              # dry run against the database
//   npx tsx src/scripts/align-dilap-requests-dec16-2026.ts --apply      # publish new template versions
//   node dist/scripts/align-dilap-requests-dec16-2026.js [--apply]      # the same, on the server
import { PUBLIC_ASSET_LISTS } from './align-crack-photos-dec24-2026';
import { runAlignment, type Field } from './lib/align-helpers';

export const PROPERTY_TYPES = ['residential_house', 'commercial_properties', 'apartment', 'public_assets'] as const;
export const SECTIONS = [
  'job-info',
  'description',
  'elevations',
  'roof_chimneys',
  'internal_areas',
  'garage_carport_sheds',
  'driveway',
  'paving_paths',
  'fences',
  'retaining_walls',
  'pool_spa',
  'custom_structure',
  'notes',
] as const;

type Gate = { fieldKey?: string; equals?: unknown; equalsAny?: unknown[]; also?: Gate };
const OTHER = { value: 'other', label: 'Other' };
export const COLORBOND = { value: 'colorbond', label: 'Colorbond' };

/** Fence and roof material questions without Colorbond, by property type and section: the path to the question. */
export const COLORBOND_AT: Record<string, Record<string, string[]>> = {
  commercial_properties: { fences: ['items.material'], internal_areas: ['roofin_coveringOf'] },
  public_assets: {
    fences: ['items.material'],
    elevations: ['parts.fenceleft_material', 'parts.fenceright_material'],
    garage_carport_sheds: ['structures.roofConstruction'],
    roof_chimneys: ['sections.coveringType'],
    pool_spa: ['items.fenceType'],
  },
  apartment: { pool_spa: ['items.fenceType'] },
  residential_house: { pool_spa: ['poolFence'] },
};

/** Public Assets' "If so" boxes and the yes / no question each belongs to. */
export const ON_YES: Record<string, Record<string, Record<string, string>>> = {
  public_assets: { description: { safetyAssessedNotes: 'safetyAssessed', scopeLimitationsNotes: 'scopeLimitations' } },
};

const asksOther = (g: Gate | undefined, key: string): boolean =>
  !!g && g.fieldKey === key && (g.equals === 'other' || (Array.isArray(g.equalsAny) && g.equalsAny.includes('other')));

/**
 * 1. Every photo question optional, and no photo needed per defect -- except under "Any damage / defects?" (Dec 22 2026) and in the Public
 * Assets street lists (guard rails, retaining walls, bridges: Dec 24 2026, align-crack-photos-dec24-2026.ts). True when something changed.
 */
export function photosOptional(fields: Field[]): boolean {
  let changed = false;
  for (const f of fields) {
    if (f.type === 'photos' && f.required) {
      f.required = false;
      changed = true;
    }
    const each = f.repeat?.requiredInEach;
    const underDefectQuestion = /(^|_)hasDefects$/.test(String((f.repeat?.requireWhen as { fieldKey?: string } | undefined)?.fieldKey ?? ''));
    if (Array.isArray(each) && each.includes('photos') && !underDefectQuestion && !PUBLIC_ASSET_LISTS.includes(f.key)) {
      const rest = each.filter((k) => k !== 'photos');
      if (rest.length) f.repeat!.requiredInEach = rest;
      else delete f.repeat!.requiredInEach;
      changed = true;
    }
    if (f.itemFields && photosOptional(f.itemFields)) changed = true;
  }
  return changed;
}

/** 2 and 3, at every level: one "specify" box per "Other", and every specify box multi-line. */
export function oneOtherBox(fields: Field[]): boolean {
  let changed = false;
  for (const f of fields) {
    const companions = fields.filter((g) => g !== f && asksOther(g.gate as Gate | undefined, f.key));
    if (f.allowOther && companions.length) {
      delete f.allowOther;
      if (!(f.options ?? []).some((o) => o.value === OTHER.value)) f.options = [...(f.options ?? []), { ...OTHER }];
      changed = true;
    }
    if (f.type === 'text' && /specify|define/i.test(f.label)) {
      f.type = 'textarea';
      changed = true;
    }
    if (f.itemFields && oneOtherBox(f.itemFields)) changed = true;
  }
  return changed;
}

function at(fields: Field[], path: string): Field | undefined {
  const [head, ...rest] = path.split('.');
  const f = fields.find((x) => x.key === head);
  return rest.length ? at(f?.itemFields ?? [], rest.join('.')) : f;
}

/** 4. Colorbond, after the metal choice when there is one, else last. */
export function withColorbond(propertyType: string, sectionKey: string, fields: Field[]): boolean {
  let changed = false;
  for (const path of COLORBOND_AT[propertyType]?.[sectionKey] ?? []) {
    const f = at(fields, path);
    if (!f?.options || f.options.some((o) => /colou?rbond/i.test(`${o.value} ${o.label}`))) continue;
    const metal = f.options.findIndex((o) => /metal/i.test(o.label));
    f.options.splice(metal >= 0 ? metal + 1 : f.options.length, 0, { ...COLORBOND });
    changed = true;
  }
  return changed;
}

/** 5. An "If so" box asked only on Yes. */
export function ifSoOnYes(propertyType: string, sectionKey: string, fields: Field[]): boolean {
  let changed = false;
  for (const [key, question] of Object.entries(ON_YES[propertyType]?.[sectionKey] ?? {})) {
    const f = fields.find((x) => x.key === key);
    if (!f || !fields.some((x) => x.key === question)) continue;
    const gate = f.gate as Gate | undefined;
    if (gate?.fieldKey === question && gate.equals === 'yes') continue;
    f.gate = gate ? { fieldKey: question, equals: 'yes', also: gate } : { fieldKey: question, equals: 'yes' };
    changed = true;
  }
  return changed;
}

export function alignSection(propertyType: string, sectionKey: string, fields: Field[]): boolean {
  const steps = [photosOptional(fields), oneOtherBox(fields), withColorbond(propertyType, sectionKey, fields), ifSoOnYes(propertyType, sectionKey, fields)];
  return steps.some(Boolean);
}

if (require.main === module) {
  (async () => {
    for (const propertyType of PROPERTY_TYPES) {
      const profile = { inspectionType: 'dilapidation', propertyType };
      console.log(`== ${profile.inspectionType} / ${profile.propertyType}`);
      await runAlignment(profile, SECTIONS, (sectionKey, fields) => alignSection(propertyType, sectionKey, fields));
    }
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
