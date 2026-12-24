// Manager feedback of 24 December 2026, part 2, point B:
//   B. The Pool and Spa Safety Disclaimer prints only when the inspection records a pool or spa. PPI House is frozen and still prints it.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const { wordingFor } = await server.ssrLoadModule("/src/web/wording/registry.ts");
const { recordsPoolOrSpa, printsPoolSpaDisclaimer } = await server.ssrLoadModule("/src/web/poolSpaPresence.ts");

describe("B. The Pool and Spa Safety Disclaimer prints only when a pool or spa is recorded", () => {
  const P = (inspectionType, propertyType) => ({ inspectionType, propertyType });
  it("each report type's setting", () => {
    // Recorded pools only: Dilapidation House and Public Assets, Investigations House, Apartment and Commercial.
    for (const p of [P("dilapidation", "residential_house"), P("dilapidation", "public_assets"), P("investigations", "residential_house"), P("investigations", "apartment"), P("investigations", "commercial_properties")]) {
      assert.equal(wordingFor(p).poolSpaDisclaimer, undefined, `${p.inspectionType}/${p.propertyType}`);
    }
    // PPI House: frozen, printed after its Pool / Spa section whatever was answered, as before.
    assert.equal(wordingFor(P("pre_purchase", "residential_house")).poolSpaDisclaimer, "always");
    // No disclaimer in their template.
    for (const p of [P("dilapidation", "apartment"), P("dilapidation", "commercial_properties"), P("pre_purchase", "commercial_properties")]) assert.equal(wordingFor(p).poolSpaDisclaimer, false);
  });
  it("one question for the section (Dilapidation House, PPI House): only Yes", () => {
    assert.equal(recordsPoolOrSpa({ present: "yes", poolKind: "pool" }), true);
    for (const present of ["no", "not_applicable_scope", ""]) assert.equal(recordsPoolOrSpa({ present }), false, present);
  });
  it("a question on each pool / spa (Public Assets, Investigations): at least one Yes", () => {
    assert.equal(recordsPoolOrSpa({ items: [{ available: "no" }, { available: "yes", name: "Spa" }] }), true);
    assert.equal(recordsPoolOrSpa({ items: [{ available: "no" }, { available: "not_applicable_scope" }] }), false);
    assert.equal(recordsPoolOrSpa({ items: [] }), false);
    // A Pool and a Spa as parts.
    assert.equal(recordsPoolOrSpa({ parts: { pool: { present: "no" }, spa: { present: "yes" } } }), true);
  });
  it("Applicability (PPI Commercial's earlier form): only Applicable", () => {
    assert.equal(recordsPoolOrSpa({ pool_applicability: "applicable" }), true);
    assert.equal(recordsPoolOrSpa({ pool_applicability: "na" }), false);
  });
  it("an empty section is no pool; answers from before answers were kept print as they always did", () => {
    assert.equal(recordsPoolOrSpa({}), false);
    assert.equal(recordsPoolOrSpa({ notes: "", photos: [] }), false);
    assert.equal(recordsPoolOrSpa(null), true);
    assert.equal(recordsPoolOrSpa(undefined), true);
  });
  it("the report's rule: false never, always always, otherwise a recorded pool or spa", () => {
    assert.equal(printsPoolSpaDisclaimer(false, { present: "yes" }), false);
    assert.equal(printsPoolSpaDisclaimer("always", { present: "no" }), true);
    assert.equal(printsPoolSpaDisclaimer(undefined, { present: "no" }), false);
    assert.equal(printsPoolSpaDisclaimer(undefined, { present: "yes" }), true);
  });
  it("the report page asks it for every pool section", () => {
    const src = readFileSync(resolve(webRoot, "src/web/pages/ReportView.tsx"), "utf8");
    assert.match(src, /slug\(s\)\.startsWith\("pool"\) && printsPoolSpaDisclaimer\(reportWording\.poolSpaDisclaimer, s\.answers\) && <ReportPoolSpaDisclaimer/);
    assert.equal(src.match(/<ReportPoolSpaDisclaimer/g).length, 1);
  });
});
