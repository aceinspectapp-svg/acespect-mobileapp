// Dilapidation / Residential House, December 2026 client feedback (acespect-backend/src/scripts/align-dilap-house-dec2026.ts):
//   * "No defects observed?" (noDefects) prints "No defects were observed." -- unless defects were added after all;
//   * Colorbond fences;
//   * Elevations no longer asks about cladding, windows & doors or eaves, but an older inspection that answered them prints and
//     shows exactly as before (src/web/retiredFields.ts).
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

const { flattenSectionToDraft, listMissingItems, meetsAllRequireWhen } = await server.ssrLoadModule("/src/web/templateFields.ts");
const { withRetiredFields, showRetired, isRetiredField } = await server.ssrLoadModule("/src/web/retiredFields.ts");
const HOUSE = { inspectionType: "dilapidation", propertyType: "residential_house" };
const snapshot = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const fieldsOf = (key) => snapshot.find((t) => t.inspectionType === "dilapidation" && t.propertyType === "residential_house" && t.sectionKey === key).fields;
const PRE = JSON.parse(readFileSync(resolve(webRoot, "tests/fixtures/dilap-house-templates-pre-dec2026.json"), "utf8")).sections;
const report = (key, answers, fields = fieldsOf(key)) => flattenSectionToDraft(fields, answers, key, HOUSE).reportText;

const SAT = "satisfactory_with_typical_wear_and_tear";
const NO_DEFECTS = "No defects were observed.";
const defect = { location: "front corner", element: "slab", damageType: "cracking", sub_cracking: "fine" };

// Each condition + damages item, answered Satisfactory (or New) with "No defects observed?" Yes and nothing else needed.
const ITEMS = {
  driveway: (x) => ({ present: "yes", locatedAt: "front_left", material: "concrete", condition: SAT, ...x }),
  pool_spa: (x) => ({ present: "yes", poolKind: "pool", condition: SAT, ...x }),
  custom_structure: (x) => ({ description: "Water tank", material: ["steel_metal"], condition: SAT, ...x }),
  elevations: (x) => ({ sides: { front: { inScope: "yes", orientation: "east", condition: SAT, ...x } } }),
  fences: (x) => ({ items: { front: { present: "yes", material: ["brick"], condition: SAT, ...x } } }),
  garage_carport_sheds: (x) => {
    const { condition, ...rest } = x;
    return { structures: { garage: { present: "yes", walls: ["brick"], wallsCondition: condition ?? SAT, ...rest } } };
  },
  internal_areas: (x) => {
    const { condition, ...rest } = x;
    return { rooms: { kitchen: { roomName: "Kitchen", present: "yes", floorLevel: "ground_floor", generalCondition: condition ?? SAT, ...rest } } };
  },
  paving_paths: (x) => ({ areas: { front: { present: "yes", material: ["concrete"], condition: SAT, ...x } } }),
  retaining_walls: (x) => ({ present: "yes", items: [{ location: "rear", materials: ["brick"], condition: SAT, ...x }] }),
  roof_chimneys: (x) => ({ sections: { upper: { inScope: "yes", coveringType: ["tile"], condition: SAT, ...x } } }),
};

describe('"No defects observed?"', () => {
  for (const [key, answers] of Object.entries(ITEMS)) {
    it(`${key}: Yes with no defect added prints "${NO_DEFECTS}"`, () => {
      assert.ok(report(key, answers({ noDefects: "yes" })).includes(NO_DEFECTS));
      assert.ok(report(key, answers({ noDefects: "yes", condition: "new" })).includes(NO_DEFECTS), "New too");
    });
    it(`${key}: not answered, or No, prints nothing about defects`, () => {
      assert.ok(!report(key, answers({})).includes(NO_DEFECTS));
      assert.ok(!report(key, answers({ noDefects: "no" })).includes(NO_DEFECTS));
    });
    it(`${key}: the question is not showing once the condition is not Satisfactory / New, so it prints nothing`, () => {
      assert.ok(!report(key, answers({ noDefects: "yes", condition: "poor", damages: [defect] })).includes(NO_DEFECTS));
      assert.ok(!report(key, answers({ noDefects: "yes", condition: "fair" })).includes(NO_DEFECTS));
    });
  }

  // Retaining walls only ask for defects once the condition is Fair or worse, so it is left out here.
  for (const key of Object.keys(ITEMS).filter((k) => k !== "retaining_walls")) {
    it(`${key}: Yes AND a defect added -- the defect is listed and "${NO_DEFECTS}" is not printed`, () => {
      const out = report(key, ITEMS[key]({ noDefects: "yes", damages: [defect] }));
      assert.ok(!out.includes(NO_DEFECTS), out);
      assert.match(out, /crack/i, out);
      assert.equal(out, report(key, ITEMS[key]({ damages: [defect] })), "prints exactly as if the question had not been answered");
    });
  }

  it("never makes a defect compulsory: Satisfactory / New with no defects is complete", () => {
    for (const [key, answers] of Object.entries(ITEMS)) {
      for (const condition of [SAT, "new"]) {
        const a = answers({ noDefects: "yes", condition });
        assert.ok(meetsAllRequireWhen(fieldsOf(key), a), `${key} ${condition}`);
        assert.ok(!listMissingItems(fieldsOf(key), a).some((m) => /defect/i.test(m)), `${key} ${condition}`);
      }
    }
  });
});

describe("Fences: Colorbond", () => {
  it("is a fence material and keeps its capital", () => {
    const out = report("fences", ITEMS.fences({ material: ["colorbond"] }));
    assert.ok(out.includes("The front fence is constructed of Colorbond"), out);
  });
});

describe("Elevations: cladding, windows & doors and eaves removed", () => {
  const REMOVED = ["cladding", "claddingPhotos", "windowsDoors", "windowsDoorsPhotos", "eaves", "eavesPhotos"];
  const sides = (fields) => fields.find((f) => f.key === "sides").itemFields;

  it("a new inspection is never asked for them", () => {
    for (const k of REMOVED) assert.ok(!sides(fieldsOf("elevations")).some((f) => f.key === k), k);
    const missing = listMissingItems(fieldsOf("elevations"), ITEMS.elevations({}));
    assert.ok(!missing.some((m) => /cladding|windows|eaves/i.test(m)), missing.join(" | "));
  });

  it("an older inspection's answers are still read: the questions are put back, not required, and shown only where answered", () => {
    const back = sides(withRetiredFields(HOUSE, "elevations", fieldsOf("elevations")));
    for (const k of REMOVED) {
      const f = back.find((x) => x.key === k);
      assert.ok(f && isRetiredField(f) && f.required === false, k);
      assert.equal(showRetired(f, {}), false, `${k} hidden when not answered`);
    }
    assert.equal(showRetired(back.find((x) => x.key === "cladding"), { cladding: ["timber_is_cracked"] }), true);
    assert.equal(showRetired(back.find((x) => x.key === "eavesPhotos"), { eavesPhotos: ["/api/v1/media/x"] }), true);
    // every other template, and Garage's own cladding / windows / eaves, are left alone
    assert.equal(withRetiredFields(HOUSE, "garage_carport_sheds", fieldsOf("garage_carport_sheds")), fieldsOf("garage_carport_sheds"));
    const ppi = snapshot.find((t) => t.inspectionType === "pre_purchase" && t.propertyType === "residential_house" && t.sectionKey === "elevations")?.fields ?? [];
    assert.equal(withRetiredFields({ inspectionType: "pre_purchase", propertyType: "residential_house" }, "elevations", ppi), ppi);
  });

  it("an older inspection prints exactly as it did on the earlier form (text, defects and stored fields)", () => {
    const old = {
      sides: {
        front: { inScope: "yes", orientation: "east", condition: SAT, cladding: ["paint_is_flaking_from_sections", "timber_is_cracked"], claddingPhotos: ["/api/v1/media/c1"], windowsDoors: ["broken_glazing"], eaves: ["water_stains", "__other__:sagging soffit"], eavesPhotos: ["/api/v1/media/e1"], downpipesGutters: [], photos: ["/api/v1/media/p1"] },
        left: { inScope: "yes", condition: "poor", windowsDoors: ["door_delaminating"], damages: [defect] },
      },
    };
    const before = flattenSectionToDraft(PRE.elevations.fields, old, "elevations", HOUSE);
    const now = flattenSectionToDraft(fieldsOf("elevations"), old, "elevations", HOUSE);
    assert.equal(now.reportText, before.reportText);
    assert.deepEqual(now.damages, before.damages);
    assert.deepEqual(now.fields, before.fields);
    assert.ok(now.reportText.includes("Paint is flaking from sections of the cladding. The timber cladding is cracked."));
    assert.ok(now.reportText.includes("There is broken glazing."));
  });
});
