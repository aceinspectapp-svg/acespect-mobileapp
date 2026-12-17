// Pre-Purchase, Dec 2026: the forms asked as the source forms have them (acespect-backend/src/scripts/align-ppi-source-dec2026.ts), and
// the report says the new answers in the template's words:
//   Commercial -- the building sentence, the roof's OH&S access sentences, the recoating / valley-iron choices, gutters and valleys to be
//                 cleaned, driveway / paving condition and defects, settlement "Where?", retaining-wall location, Trees, pool areas of
//                 concern, carport hardstand, the plumbing / gas / electrical "If ..." answers, the structural / major defects described,
//                 the Notes box and the client list;
//   Apartment  -- the General Description's building sentence and renovations, and Common Areas' Driveway, External paving, Pool / Spa
//                 and Fences.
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
const { flattenSectionToDraft } = await server.ssrLoadModule("/src/web/templateFields.ts");
const C = await server.ssrLoadModule("/src/web/wording/pre_purchase.commercial_properties.ts");
const A = await server.ssrLoadModule("/src/web/wording/pre_purchase.apartment.ts");

const SNAP = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const fieldsOf = (propertyType, sectionKey) => {
  let best;
  for (const t of SNAP) if (t.inspectionType === "pre_purchase" && t.propertyType === propertyType && t.sectionKey === sectionKey && (!best || best.version < t.version)) best = t;
  return best.fields;
};
const COMMERCIAL = { inspectionType: "pre_purchase", propertyType: "commercial_properties" };
const APARTMENT = { inspectionType: "pre_purchase", propertyType: "apartment" };
const text = (p, key, answers) => flattenSectionToDraft(fieldsOf(p.propertyType, key), answers, key, p).reportText.replace(/DEFECT::\d+::/g, "");

describe("Pre-Purchase / Commercial: the new questions in the template's words", () => {
  it("the building sentence", () => {
    const d = fieldsOf("commercial_properties", "description");
    assert.equal(C.buildingSentence({ design: "single_storey", commercialType: "warehouse", builtAround: "1985" }, d), "The building is a single storey warehouse built around 1985.");
    assert.equal(C.buildingSentence({ design: "with_mezzanine_floor", commercialType: "offices", builtAround: "1990s" }, d), "The building is an office building with a mezzanine floor built around 1990s.");
    assert.equal(C.buildingSentence({ builtAround: "1985" }, d), "The building was built around 1985.");
    assert.equal(C.buildingSentence({}, d), "", "nothing answered: nothing said");
  });

  it("roof: no safe access says so and nothing more; limited observations goes on to the covering", () => {
    const none = text(COMMERCIAL, "roof_chimneys", { roofcov_applicability: "no_safe_access_flat", roofcov_condition: "fair" });
    assert.match(none, /Due to OH&S there was no safe access and the flat\/low pitch roof design could not be observed from the ground\./);
    assert.doesNotMatch(none, /condition of the covering/);
    const some = text(COMMERCIAL, "roof_chimneys", { roofcov_applicability: "limited_observations", roofcov_covering: "item0", roofcov_condition: "fair", roofcov_requires: "item0" });
    assert.match(some, /From limited observations the following details are noted\. The roof covering is constructed of/);
  });

  it("the recoating, valley irons and cleaning choices", () => {
    const t = text(COMMERCIAL, "roof_chimneys", {
      roofcov_applicability: "applicable", roofcov_checks0: ["item3"], roofcov_recoatWithin: "3_to_5_years",
      guttersvalleys_applicability: "applicable", guttersvalleys_checks0: ["item4"], guttersvalleys_valleyIrons: "to_be_replaced", guttersvalleys_gutterCleaning: "yes",
    });
    assert.match(t, /require recoating in 3 to 5 years\./);
    assert.doesNotMatch(t, /1 to 2 years \//);
    assert.match(t, /The valley irons are rusted and need to be replaced\./);
    assert.match(t, /The gutters need to be cleaned\./);
  });

  it("driveway and paving: condition, defects, settlement where", () => {
    const d = text(COMMERCIAL, "driveway", { pp_driveway_applicability: "applicable", pp_driveway_condition: "poor", pp_driveway_damages: [{ damageType: "crack", notes: "Wide crack at the gate", photos: [] }] });
    assert.match(d, /It is in poor condition\./);
    assert.match(d, /Wide crack at the gate/);
    const p = text(COMMERCIAL, "paving_paths", { pp_paving_applicability: "applicable", pp_paving_condition: "fair", pp_paving_checks0: ["item3"], pp_paving_settlementWhere: "the rear car park" });
    assert.match(p, /External paving is in fair condition\./);
    assert.match(p, /The settlement is at the rear car park\./);
  });

  it("retaining walls' location, and the trees", () => {
    const t = text(COMMERCIAL, "retaining_walls", {
      pp_retaining_applicability: "applicable", pp_retaining_location: "the rear boundary",
      trees_present: "yes", trees_affectFoundations: "yes", trees_describe: "A gum tree by the loading dock.", trees_checks0: ["item0"],
    });
    assert.match(t, /There are retaining walls at the rear boundary\./);
    assert.match(t, /PART::Trees/);
    assert.match(t, /There are trees and\/or vegetation\. They currently affect the foundations\. A gum tree by the loading dock\./);
    assert.doesNotMatch(text(COMMERCIAL, "retaining_walls", { pp_retaining_applicability: "applicable", trees_present: "no" }), /Trees/);
  });

  it("plumbing, gas and electrical: what failed and where, as found", () => {
    const t = text(COMMERCIAL, "internal_areas", {
      plumbing_waterSupplyOn: "yes", plumbing_tapsNormal: "no", plumbing_whichFailed: "The staff toilet", plumbing_waterLeaks: "yes", plumbing_leakWhere: "the kitchen sink",
      gas_applicability: "applicable", gas_gasSupplyOn: "yes", gas_supplyType: "item0", gas_detectedLeaks: "yes", gas_leakLocation: "the hot water unit",
      electrical_powerOn: "yes", electrical_appliancesOperated: "no", electrical_whichFailed: "The exhaust fan",
    });
    assert.match(t, /The staff toilet did not operate normally\./);
    assert.match(t, /There are water leaks at the kitchen sink\./);
    assert.match(t, /There are detectable leaks at the hot water unit\./);
    assert.match(t, /The exhaust fan did not operate correctly\./);
  });

  it("an 'If ...' answer saved under the other answer is not printed", () => {
    const t = text(COMMERCIAL, "internal_areas", { plumbing_waterSupplyOn: "yes", plumbing_tapsNormal: "yes", plumbing_whichFailed: "The staff toilet" });
    assert.doesNotMatch(t, /staff toilet/);
  });
});

describe("Pre-Purchase / Apartment: the new questions in the template's words", () => {
  it("General Description: the apartment's storeys, when it was built, and renovations", () => {
    const lines = A.apartmentGeneralDescription({ design: "double_storey", builtAround: "1995", renovations: "yes" });
    assert.equal(lines[0], "The apartment is double storey and was built around 1995.");
    assert.match(lines[1], /^The inspector recommends if the property has renovations or extensions/);
    assert.deepEqual(A.apartmentGeneralDescription({}), [], "an inspection from before the questions: nothing said");
  });

  it("Common Areas: Driveway, External paving, Pool / Spa and Fences", () => {
    const t = text(APARTMENT, "paving_paths", {
      driveway_present: "yes", driveway_construction: "concrete", driveway_condition: "fair", driveway_checks0: ["item0", "item3"],
      paving_present: "no",
      pool_present: "yes", pool_type: ["pool"], pool_construction: "concrete", pool_fencingAdequate: "no", pool_checks0: ["item0"], pool_areasOfConcern: "the north gate",
      fences_present: "not_applicable",
    });
    assert.equal(
      t,
      [
        "The driveway is constructed of concrete. It is in fair condition. Minor cracking.",
        "There is no external paving.",
        "There is a pool constructed of concrete. The pool fencing does not appear to be adequate. The pool safety barrier is compromised in places. The areas of concern are the north gate.",
      ].join("\n\n"),
    );
  });

  it("Common Areas: a Condition Summary row for the driveway and the paving", () => {
    const d = flattenSectionToDraft(fieldsOf("apartment", "paving_paths"), { driveway_present: "yes", driveway_condition: "fair", paving_present: "yes", paving_condition: "poor" }, "paving_paths", APARTMENT);
    assert.deepEqual(d.fields.conditionSummary.map((r) => [r.subLabel, r.conditionLabel]), [["Driveway", "Fair"], ["External Paving", "Poor"]]);
  });
});
