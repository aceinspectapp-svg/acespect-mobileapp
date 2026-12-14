// Dilapidation forms, Dec 2026 (inspector request): the floor level question in each room gets an "Other" button. Tapping it opens
// the "Please specify" box under the buttons, where the inspector writes the floor (e.g. "Basement", "Split level"). The app already
// supports this for single-choice questions (`allowOther`, stored as "__other__:<text>"), so no app update is needed, and the report
// prints the typed floor where it would print the chosen one (House: as the floor heading; Commercial: as the room's sub-heading).
//
// Questions changed: House Internal Areas `floorLevel`; Commercial Internal Areas `wh_/prod_/hard_/pfl_floorLevel` and the Offices
// (pool_spa slot) `floorLevel`; Public Assets Internal Areas `floorLevel`. Apartment's dilapidation form has no floor question.
//
// Idempotent: run it twice and the second run changes nothing. No field key is renamed or removed.
//
//   npx tsx src/scripts/align-dilap-floor-other-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//   npx tsx src/scripts/align-dilap-floor-other-dec2026.ts              # dry run against the database
//   npx tsx src/scripts/align-dilap-floor-other-dec2026.ts --apply      # publish new template versions
//   node dist/scripts/align-dilap-floor-other-dec2026.js [--apply]      # the same, on the server
import { runAlignment, type Field } from './lib/align-helpers';

export const PROFILES = [
  { inspectionType: 'dilapidation', propertyType: 'residential_house' },
  { inspectionType: 'dilapidation', propertyType: 'commercial_properties' },
  { inspectionType: 'dilapidation', propertyType: 'public_assets' },
] as const;
export const SECTIONS = ['internal_areas', 'pool_spa'] as const;

/** A floor level question: `floorLevel` or a Commercial area's `<prefix>_floorLevel`, answered by tapping one button. */
export const isFloorLevel = (f: Field): boolean => /(^|_)floorLevel$/.test(f.key) && f.type === 'pill-select';

/** Switches "Other" on for every floor level question in the section, rooms and tabs included. */
export function alignSection(_sectionKey: string, fields: Field[]): boolean {
  let changed = false;
  for (const f of fields) {
    if (isFloorLevel(f) && f.allowOther !== true) {
      f.allowOther = true;
      changed = true;
    }
    const nested = (f.itemFields ?? f.fields) as Field[] | undefined;
    if (Array.isArray(nested) && alignSection(_sectionKey, nested)) changed = true;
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
