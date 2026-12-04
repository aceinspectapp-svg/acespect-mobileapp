// "Not applicable (N/A)" on every presence question, in every inspection type except Construction Stage (its checklist rows already
// carry their own N/A). An inspector answers Yes, No or N/A:
//   - Yes: the item is there and inspected (the questions under it show, as before).
//   - No: the item is not there ("There is no pool"), as before.
//   - N/A: the item is outside this inspection's scope. Its questions hide, its text is left out of the report, and the report
//     lists every N/A item together in one sentence in the Scope of Inspection (acespect-web notApplicable.ts).
//
// What it changes:
//   1. Presence questions ("Is there a pool or spa?", "Is there a fence to this side?", "Present on site?", "Present / inspected?",
//      "Available for Inspection?", "Was this elevation inspected?", ...) get a third answer, value NA_VALUE. Observations such as
//      "Damage present?", "Agent on site?" or "Any safety issues?" are left alone.
//   2. A presence question that hides nothing today (no sibling opens on it) makes its siblings open on "Yes" only, so No and N/A hide
//      them. Groups whose author already gated some siblings keep their own design.
//   3. Front/Left/Rear/Right-style tab groups with no presence question get one, first in each tab (after the tab's name box), with
//      Yes / No / N/A, and the tab's questions open on "Yes".
//
// Idempotent: run it twice and the second run changes nothing. No field key is renamed or removed.
//
//   npx tsx src/scripts/align-not-applicable.ts --snapshot   # rewrite prisma/templates-snapshot.json
//   npx tsx src/scripts/align-not-applicable.ts              # dry run against the database
//   npx tsx src/scripts/align-not-applicable.ts --apply      # publish new template versions
import { runAlignment, type Field } from './lib/align-helpers';

export const NA_VALUE = 'not_applicable_scope';
// Shown on the button. Short so Yes / No / N/A fit on one line on a phone (it was "Not applicable (N/A)", which wrapped to three).
export const NA_OPTION = { value: NA_VALUE, label: 'N/A' };
const YES_NO = [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }];

/** Questions that ask whether something is there (or could be inspected) -- not what was observed on it. */
const PRESENCE = /^(is there one\??$|is there (a|an|any)? ?(pool|fence|driveway|chimney|paving|external paving|garage|carport|shed)|are there (any )?(fences|retaining walls|trees)|present\??$|present on site\??$|present \/ inspected\??$|available for inspection\??$|was this elevation inspected\??$|was this part of the roof inspected\??$)/i;
/** A Yes/No question, or a pill choice whose answers are Yes and No (Dilapidation / Apartment adds "Not inspected"). */
const isYesNo = (f: Field): boolean => {
  if (f.type === 'yesno') return true;
  const values = ((f.options as { value: string }[] | undefined) ?? []).map((o) => o.value);
  return f.type === 'pill-select' && values.includes('yes') && values.includes('no');
};
export const isPresenceQuestion = (f: Field): boolean => isYesNo(f) && PRESENCE.test(String(f.label ?? '').trim());

/** Tab groups that get their own presence question, by section key: the question asked in each tab. */
const TAB_QUESTION: Record<string, string> = {
  elevations: 'Was this elevation inspected?',
  fences: 'Is there a fence to this side?',
  paving_paths: 'Is there paving to this side?',
  roof_chimneys: 'Was this part of the roof inspected?',
  garage_carport_sheds: 'Present on site?',
};
const TAB_KEY = 'inScope';

const PROFILES: { inspectionType: string; propertyType: string }[] = [
  ...['residential_house', 'apartment', 'commercial_properties', 'public_assets'].map((p) => ({ inspectionType: 'dilapidation', propertyType: p })),
  ...['residential_house', 'apartment', 'commercial_properties'].map((p) => ({ inspectionType: 'pre_purchase', propertyType: p })),
  ...['residential_house', 'apartment', 'commercial_properties'].map((p) => ({ inspectionType: 'investigations', propertyType: p })),
];
const SECTIONS = ['job-info', 'description', 'driveway', 'paving_paths', 'fences', 'retaining_walls', 'garage_carport_sheds', 'pool_spa', 'elevations', 'roof_chimneys', 'internal_areas', 'notes', 'custom_structure'];

/** Gives a presence question its N/A answer (and Yes / No when it had no options of its own). */
function addNotApplicable(f: Field): boolean {
  const options = (f.options as { value: string; label: string }[] | undefined)?.length ? [...(f.options as { value: string; label: string }[])] : [...YES_NO];
  const existing = options.find((o) => o.value === NA_VALUE);
  if (existing) {
    // Forms published with the earlier, longer label get the current one.
    if (existing.label === NA_OPTION.label) return false;
    f.options = options.map((o) => (o.value === NA_VALUE ? { ...o, label: NA_OPTION.label } : o));
    return true;
  }
  f.options = [...options, NA_OPTION];
  return true;
}

/** Siblings that open only on "Yes" of the presence question (only when none opens on it today). */
function gateSiblings(list: Field[], presenceKey: string, titleKey?: string): boolean {
  if (list.some((g) => (g.gate as { fieldKey?: string } | undefined)?.fieldKey === presenceKey)) return false;
  let changed = false;
  for (const g of list) {
    if (g.key === presenceKey || g.key === titleKey || g.gate) continue;
    g.gate = { fieldKey: presenceKey, equals: 'yes' };
    changed = true;
  }
  return changed;
}

/**
 * A question shown only on some tabs ("Party wall abutting next property?" on Left / Right, gated on the tab itself) also hides when
 * the tab is answered No or N/A: its gate gets a second condition (`also`). Apps that predate `also` keep showing it, as before.
 */
function alsoOnPresence(list: Field[], presenceKey: string): boolean {
  let changed = false;
  for (const g of list) {
    const gate = g.gate as { fieldKey?: string; also?: unknown } | undefined;
    if (!gate || gate.fieldKey !== '__instanceKey' || gate.also) continue;
    gate.also = { fieldKey: presenceKey, equals: 'yes' };
    changed = true;
  }
  return changed;
}

function alignList(sectionKey: string, list: Field[], titleKey?: string): boolean {
  let changed = false;
  for (const f of list) {
    if (isPresenceQuestion(f)) {
      if (addNotApplicable(f)) changed = true;
      if (gateSiblings(list, f.key, titleKey)) changed = true;
      if (alsoOnPresence(list, f.key)) changed = true;
    }
    if (f.type === 'repeating-group' && f.itemFields) {
      const repeat = (f.repeat ?? {}) as { presentation?: string; titleFieldKey?: string };
      const items = f.itemFields;
      // A tab group with no presence question gets one, first in each tab after the tab's name box.
      if (repeat.presentation === 'fixed-tabs' && TAB_QUESTION[sectionKey] && !items.some((i) => isPresenceQuestion(i) || i.key === TAB_KEY)) {
        const at = items[0] && items[0].key === repeat.titleFieldKey ? 1 : 0;
        items.splice(at, 0, { key: TAB_KEY, type: 'yesno', label: TAB_QUESTION[sectionKey], required: true, options: [...YES_NO, NA_OPTION], order: at, sectionLetter: items[0]?.sectionLetter } as Field);
        items.forEach((x, i) => (x.order = i));
        gateSiblings(items, TAB_KEY, repeat.titleFieldKey);
        changed = true;
      }
      if (alignList(sectionKey, items, repeat.titleFieldKey)) changed = true;
    }
  }
  return changed;
}

export function alignSection(sectionKey: string, fields: Field[]): boolean {
  return alignList(sectionKey, fields);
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
