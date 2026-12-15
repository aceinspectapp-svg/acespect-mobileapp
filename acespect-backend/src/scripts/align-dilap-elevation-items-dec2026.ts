// Dilapidation House and Commercial, Dec 15 2026 (inspector requests):
//
//   1. Elevations and Garage / Carport / Sheds: Cladding, Windows / Doors, Eaves and Downpipes / gutters (and their photos) are asked
//      only when "Any damage / defects?" is Yes. On No they are hidden, as they confused inspectors. They keep their place in the
//      form (align-dilap-form-dec2026-2.ts puts each section in the report's order).
//   2. Garage / Carport / Sheds: those questions and their photos are optional and get a "Not applicable" button (exclusive), as the
//      elevations already have (align-dilap-inspector-requests-dec2026.ts).
//   3. Elevations: "Could only be partly inspected to the" is optional.
//
// The report leaves the four items out for an elevation or structure answered No (acespect-web templateFields.ts liveScope), so an
// answer given before switching to No does not print. Apartment and Public Assets have none of these questions.
//
// Idempotent: run it twice and the second run changes nothing. No field key is renamed or removed.
//
//   npx tsx src/scripts/align-dilap-elevation-items-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//   npx tsx src/scripts/align-dilap-elevation-items-dec2026.ts              # dry run against the database
//   npx tsx src/scripts/align-dilap-elevation-items-dec2026.ts --apply      # publish new template versions
//   node dist/scripts/align-dilap-elevation-items-dec2026.js [--apply]      # the same, on the server
import { runAlignment, type Field } from './lib/align-helpers';

const PROFILES = [
  { inspectionType: 'dilapidation', propertyType: 'residential_house' },
  { inspectionType: 'dilapidation', propertyType: 'commercial_properties' },
] as const;
const SECTIONS = ['elevations', 'garage_carport_sheds'] as const;
/** The repeating group each section's items live in. */
const GROUP: Record<string, string> = { elevations: 'sides', garage_carport_sheds: 'structures' };

export const ITEMS = ['cladding', 'windowsDoors', 'eaves', 'downpipesGutters'] as const;
export const NOT_APPLICABLE_ITEM = { value: 'not_applicable_item', label: 'Not applicable', exclusive: true };
const NO_DAMAGE = 'no_visible_significant_damage';

type Gate = { fieldKey: string; equals?: string; equalsAny?: string[]; also?: Gate };
const isItem = (key: string): boolean => ITEMS.some((k) => key === k || key === `${k}Photos`);

/** Shown on "Any damage / defects? Yes", and still only where the elevation / structure is in scope. */
function onDefects(f: Field, defectGate: Gate | undefined): boolean {
  const gate = f.gate as Gate | undefined;
  if (gate?.fieldKey === 'hasDefects' && gate.equals === 'yes') return false;
  const scope = defectGate ?? gate;
  f.gate = scope ? { fieldKey: 'hasDefects', equals: 'yes', also: scope } : { fieldKey: 'hasDefects', equals: 'yes' };
  return true;
}

function withNotApplicable(f: Field): boolean {
  if (!f.options || f.options.some((o) => o.value === NOT_APPLICABLE_ITEM.value)) return false;
  const at = f.options.findIndex((o) => o.value === NO_DAMAGE);
  f.options.splice(at >= 0 ? at + 1 : 0, 0, { ...NOT_APPLICABLE_ITEM });
  return true;
}

export function alignSection(sectionKey: string, fields: Field[]): boolean {
  const group = fields.find((f) => f.key === GROUP[sectionKey]);
  const items = group?.itemFields;
  if (!items) return false;
  const defects = items.find((f) => f.key === 'hasDefects');
  if (!defects) return false; // a form without the defect question (align-dilap-defects-dec2026.ts not run): leave it
  let changed = false;

  if (sectionKey === 'elevations') {
    const partly = items.find((f) => f.key === 'partialInspection');
    if (partly?.required) {
      partly.required = false;
      changed = true;
    }
  }

  const moving = items.filter((f) => isItem(f.key));
  for (const f of moving) {
    if (onDefects(f, defects.gate as Gate | undefined)) changed = true;
    if (sectionKey === 'garage_carport_sheds') {
      if (f.required) {
        f.required = false;
        changed = true;
      }
      if (f.type === 'chip-multiselect' && withNotApplicable(f)) changed = true;
    }
  }

  return changed;
}

if (require.main === module) {
  (async () => {
    for (const profile of PROFILES) {
      console.log(`== ${profile.inspectionType} / ${profile.propertyType}`);
      await runAlignment(profile, SECTIONS, alignSection);
    }
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
