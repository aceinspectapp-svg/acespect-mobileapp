// pre_purchase / residential_house -- this report type's wording.
// Its wording document has not been supplied yet, so it stands in with provisional wording (see provisional.ts).
// When the document arrives, replace the line below with this report type's own composers, as
// dilapidation.residential_house.ts does, and set status to "final".
import { provisionalWording } from "./provisional";
import { ppiHousePool } from "./ppiHousePool";

const provisional = provisionalWording({ inspectionType: "pre_purchase", propertyType: "residential_house" });

// Its Pool / Spa reads its own answers: the "It is" answer as a sentence, and the fencing / safety concerns / areas / comments lines.
export const prePurchaseResidentialHouse = {
  ...provisional,
  composers: { ...provisional.composers, pool_spa: ppiHousePool(provisional.composers.pool_spa!) },
  // Its report is frozen: the disclaimer still prints after the Pool / Spa section whatever was answered (Dec 24 2026, until the manager
  // says it should follow the other report types and print only when a pool or spa is recorded).
  poolSpaDisclaimer: "always" as const,
};
