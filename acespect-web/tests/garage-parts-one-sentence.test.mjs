// Manager feedback of 24 December 2026, part 2, point A:
//   A. Dilapidation House garage, carport and shed: nothing wrong with cladding, windows / doors, eaves and downpipes / gutters is one
//      sentence. Anything wrong keeps today's sentence for each part. Commercial (which borrows the House sentence) the same, naming its three parts.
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
const house = await server.ssrLoadModule("/src/web/wording/dilapidation.residential_house.ts");
const snapshot = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const HOUSE = { inspectionType: "dilapidation", propertyType: "residential_house" };
const COMMERCIAL = { inspectionType: "dilapidation", propertyType: "commercial_properties" };
const fieldsOf = (p, key) => snapshot.find((t) => t.inspectionType === p.inspectionType && t.propertyType === p.propertyType && t.sectionKey === key).fields;
const text = (p, key, answers) => flattenSectionToDraft(fieldsOf(p, key), answers, key, p).reportText;

const NV = "no_visible_significant_damage";
const NA = "not_applicable_item";
const ONE = "There are no visible significant damages or gaps to cladding, windows/doors, eaves, downpipes and gutters.";
const garage = (parts) => ({ structures: { garage: { present: "yes", walls: ["brick"], wallsCondition: "fair", hasDefects: "yes", ...parts } } });
const ALL_NV = { cladding: [NV], windowsDoors: [NV], eaves: [NV], downpipesGutters: [NV] };

describe("A. Dilapidation House garage: one sentence when nothing is wrong with the four parts", () => {
  it("all four No visible significant damage: exactly the manager's sentence, instead of four", () => {
    const t = text(HOUSE, "garage_carport_sheds", garage(ALL_NV));
    assert.ok(t.includes(ONE), t);
    assert.doesNotMatch(t, /There is no visible significant damage to the/);
  });
  it("a problem on any part keeps today's sentence for each part, the no-damage ones included", () => {
    const t = text(HOUSE, "garage_carport_sheds", garage({ ...ALL_NV, eaves: ["water_stains"] }));
    assert.ok(
      t.includes(
        "There is no visible significant damage to the cladding. There is no visible significant damage to the windows and doors. There are water stains to the eaves. There is no visible significant damage to the downpipes and gutters.",
      ),
      t,
    );
    assert.ok(!t.includes("no visible significant damages or gaps"));
  });
  it('"Paint is weathered" and a typed Other are not "no damage": each part keeps its sentence', () => {
    for (const cladding of [["paint_is_weathered"], ["__other__:Hail marks"]]) {
      const t = text(HOUSE, "garage_carport_sheds", garage({ ...ALL_NV, cladding }));
      assert.match(t, /There is no visible significant damage to the eaves\./);
      assert.ok(!t.includes("no visible significant damages or gaps"), t);
    }
  });
  it("Not applicable and unanswered parts are left out of the one sentence, as they are left out today", () => {
    assert.ok(text(HOUSE, "garage_carport_sheds", garage({ ...ALL_NV, cladding: [NA] })).includes("There are no visible significant damages or gaps to windows/doors, eaves, downpipes and gutters."));
    assert.ok(text(HOUSE, "garage_carport_sheds", garage({ cladding: [NV], eaves: [NV] })).includes("There are no visible significant damages or gaps to cladding and eaves."));
    assert.ok(text(HOUSE, "garage_carport_sheds", garage({ windowsDoors: [NA], eaves: [NV] })).includes("There are no visible significant damages or gaps to eaves."));
    // Every part Not applicable, or none answered: nothing about them, as before.
    for (const parts of [{ cladding: [NA], windowsDoors: [NA], eaves: [NA], downpipesGutters: [NA] }, {}]) {
      assert.doesNotMatch(text(HOUSE, "garage_carport_sheds", garage(parts)), /visible significant damage|cladding|eaves|gutters/);
    }
  });
  it("the Nov 2026 and the older House sentences both say it", () => {
    const fields = fieldsOf(HOUSE, "garage_carport_sheds").find((f) => f.key === "structures").itemFields;
    const inst = garage(ALL_NV).structures.garage;
    for (const composers of [house.residentialHouseComposersNov2026, house.residentialHouseComposers]) {
      const t = composers.garage_carport_sheds(inst, fields, "Garage");
      assert.ok(t.includes(ONE), t);
    }
  });
  it("Commercial's garage (no eaves question): one sentence naming only its three parts, the same rules otherwise", () => {
    const g = (parts) => text(COMMERCIAL, "garage_carport_sheds", { structures: { garage: { present: "yes", walls: ["brick"], ...parts } } });
    const nv = { cladding: [NV], windowsDoors: [NV], downpipesGutters: [NV] };
    const t = g(nv);
    assert.ok(t.includes("There are no visible significant damages or gaps to cladding, windows/doors, downpipes and gutters."), t);
    assert.doesNotMatch(t, /There is no visible significant damage to the|eaves/);
    // A problem on any part: a sentence for each part, exactly as before.
    assert.ok(
      g({ ...nv, downpipesGutters: ["rusted"] }).includes(
        "There is no visible significant damage to the cladding. There is no visible significant damage to the windows and doors. The downpipes and gutters are rusted.",
      ),
    );
    assert.ok(g({ ...nv, cladding: [NA] }).includes("There are no visible significant damages or gaps to windows/doors, downpipes and gutters."));
  });
});
