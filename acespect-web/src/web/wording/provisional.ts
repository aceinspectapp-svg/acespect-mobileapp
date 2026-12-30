import type { ReportProfile } from "./profile";
import type { ReportWording } from "./types";
import { descriptionBlocks, dilapidationResidentialHouse, houseDamageSentences, INTERNAL_AREAS_LEAD_IN, residentialHouseComposers } from "./dilapidation.residential_house";

/**
 * Wording for a report type whose own wording has not been supplied yet. It reuses the
 * Dilapidation / Residential House sentences so those reports keep generating exactly as they
 * did before this folder existed -- but it is named, listed and flagged "provisional" in the
 * registry, so it is visible, and each report type replaces it with its own file as its wording
 * document arrives. It is not a design: do not add to it.
 */
export function provisionalWording(profile: ReportProfile): ReportWording {
  // The house sentences as they were before the Nov 2026 Residential template (that wording is for Dilapidation / Residential House only).
  return {
    ...dilapidationResidentialHouse,
    composers: residentialHouseComposers,
    damageSentences: houseDamageSentences,
    descriptionBlocks,
    // The Dilapidation House changes of Dec 24 2026 (no "Internal Areas" heading, no standing statements under it) are that report's own.
    leadIn: INTERNAL_AREAS_LEAD_IN,
    sectionTitle: undefined,
    savedLines: undefined,
    notInspected: undefined,
    absenceOf: undefined,
    descriptionLead: undefined,
    profile,
    status: "provisional",
    // Each repeated item's photos print under it (PPI House has no repeated items, so its report is unchanged by this).
    itemPhotos: true,
    ...(profile.inspectionType === "pre_purchase" && profile.propertyType === "residential_house" ? { answerLabel: ppiHouseAnswerLabel } : {}),
  };
}

/** PPI House's yes/no checks that gained No access / Not in scope / Other (Dec 2026): "yes" / "no" print as they always did. */
const PPI_HOUSE_CHECKS: Record<string, string[]> = { elevations: ["alfresco_saggingMovement"], pool_spa: ["subsidence"] };
const PPI_HOUSE_CHECK_ANSWERS: Record<string, string> = { yes: "yes", no: "no", no_access: "no access", not_in_scope: "not in scope" };
/** PPI House's element checklists with "No visible significant damage" (Dec 2026): the line says which element it is. */
const PPI_HOUSE_NO_VISIBLE_DAMAGE: Record<string, Record<string, string>> = {
  elevations: { cladding_checks: "cladding", windows_ext_checks: "external windows", other_doors_ext_checks: "external doors" },
  internal_areas: { int_windows_checks: "internal windows", int_doors_checks: "internal doors" },
  roof_chimneys: { eaves_checks: "eaves", gutters_checks: "gutters", downpipes_checks: "downpipes" },
};
function ppiHouseAnswerLabel(sectionKey: string, fieldKey: string, raw: string): string | undefined {
  if (PPI_HOUSE_CHECKS[sectionKey]?.includes(fieldKey)) return PPI_HOUSE_CHECK_ANSWERS[raw];
  const element = PPI_HOUSE_NO_VISIBLE_DAMAGE[sectionKey]?.[fieldKey];
  if (element && raw === "no_visible_significant_damage") return `There is no visible significant damage to the ${element}`;
  return undefined;
}
