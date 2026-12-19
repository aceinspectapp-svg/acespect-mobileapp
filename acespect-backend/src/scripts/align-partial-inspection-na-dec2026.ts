// Dilapidation House and Commercial, Dec 18 2026 (reviewer request): the elevations' "Could only be partly inspected to the" gets an
// "N/A" button, after Other.
//
// It is exclusive: choosing N/A clears Front / Rear / Side / To parapet above the roof line / Other, and choosing one of those clears N/A.
// Its value is `not_applicable_item`, which the report already treats as nothing to report (acespect-web wording/shared.ts,
// NOTHING_TO_REPORT), as it does for an elevation's cladding / windows / eaves / downpipes questions. So on N/A the sentence
// "Could only be partly inspected to the ..." is left out, and the elevation's text goes straight on to its condition
// ("Satisfactory and in typical condition. ..."). The phone, the iPhone app and the review page already handle an exclusive choice, so
// no app update is needed. Apartment and Public Assets have no such question.
//
// Idempotent: run it twice and the second run changes nothing. No field key is renamed or removed.
//
//   npx tsx src/scripts/align-partial-inspection-na-dec2026.ts --snapshot   # rewrite prisma/templates-snapshot.json
//   npx tsx src/scripts/align-partial-inspection-na-dec2026.ts              # dry run against the database
//   npx tsx src/scripts/align-partial-inspection-na-dec2026.ts --apply      # publish new template versions
//   node dist/scripts/align-partial-inspection-na-dec2026.js [--apply]      # the same, on the server
import { runAlignment, type Field } from './lib/align-helpers';

const PROFILES = [
  { inspectionType: 'dilapidation', propertyType: 'residential_house' },
  { inspectionType: 'dilapidation', propertyType: 'commercial_properties' },
] as const;
const SECTIONS = ['elevations'] as const;

/** The N/A button: the value the report leaves out (NOTHING_TO_REPORT), worded as the elevation's own "Was this elevation inspected?" N/A. */
export const PARTLY_NOT_APPLICABLE = { value: 'not_applicable_item', label: 'N/A', exclusive: true };

export function alignSection(sectionKey: string, fields: Field[]): boolean {
  if (sectionKey !== 'elevations') return false;
  const partly = fields.find((f) => f.key === 'sides')?.itemFields?.find((f) => f.key === 'partialInspection');
  if (!partly || partly.type !== 'chip-multiselect' || !partly.options) return false;
  if (partly.options.some((o) => o.value === PARTLY_NOT_APPLICABLE.value)) return false;
  partly.options.push({ ...PARTLY_NOT_APPLICABLE });
  return true;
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
