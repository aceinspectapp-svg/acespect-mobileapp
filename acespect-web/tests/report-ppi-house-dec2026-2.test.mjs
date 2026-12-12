// PPI House (Pre-Purchase / Residential House), December 2026 round 2 (align-dilap-form-dec2026-2.ts):
//   - "There are signs of sagging and movement?" (alfresco) gained No access / Not in scope / Other: yes / no print exactly as before
//     ("...?: yes."), the new answers in the same style;
//   - "No visible significant damage" on its element checklists prints which element it is;
//   - each group's photos moved above its condition on the form: the report keeps its old order (reportFieldOrder.ts).
// Old inspections print exactly as before: report-other-stages-unchanged.test.mjs (PPI House, 3 answer sets) and
// report-dilap-form-dec2026-2.test.mjs (every changed section, old form vs new form). Run with: npm test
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
const PPI = { inspectionType: "pre_purchase", propertyType: "residential_house" };
const latest = new Map();
for (const t of JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"))) {
  if (t.inspectionType !== PPI.inspectionType || t.propertyType !== PPI.propertyType) continue;
  if (!latest.has(t.sectionKey) || latest.get(t.sectionKey).version < t.version) latest.set(t.sectionKey, t);
}
const text = (section, answers) => flattenSectionToDraft(latest.get(section).fields, answers, section, PPI).reportText;
const alfresco = (v) => text("elevations", { alfresco_applicable: "yes", alfresco_saggingMovement: v });

describe("PPI House: sagging and movement (alfresco)", () => {
  it("yes / no print exactly as before", () => {
    assert.match(alfresco("yes"), /^There are signs of sagging and movement\?: yes\.$/m);
    assert.match(alfresco("no"), /^There are signs of sagging and movement\?: no\.$/m);
  });
  it("the new answers print in the same style", () => {
    assert.match(alfresco("no_access"), /^There are signs of sagging and movement\?: no access\.$/m);
    assert.match(alfresco("not_in_scope"), /^There are signs of sagging and movement\?: not in scope\.$/m);
    assert.match(alfresco("__other__:Minor sag at the beam"), /^There are signs of sagging and movement\?: Minor sag at the beam\.$/m);
  });
  it("unanswered, or Other with nothing typed: no line", () => {
    assert.doesNotMatch(alfresco(""), /sagging/);
    assert.doesNotMatch(alfresco("__other__:"), /sagging/);
  });
});

describe('PPI House: "No visible significant damage" says which element', () => {
  const cases = [
    ["elevations", { cladding_applicable: "yes", cladding_checks: ["no_visible_significant_damage"] }, "cladding"],
    ["elevations", { windows_ext_checks: ["no_visible_significant_damage"] }, "external windows"],
    ["elevations", { other_doors_ext_checks: ["no_visible_significant_damage"] }, "external doors"],
    ["internal_areas", { int_windows_checks: ["no_visible_significant_damage"] }, "internal windows"],
    ["internal_areas", { int_doors_checks: ["no_visible_significant_damage"] }, "internal doors"],
    ["roof_chimneys", { eaves_applicable: "yes", eaves_checks: ["no_visible_significant_damage"] }, "eaves"],
    ["roof_chimneys", { gutters_applicable: "yes", gutters_checks: ["no_visible_significant_damage"] }, "gutters"],
    ["roof_chimneys", { downpipes_checks: ["no_visible_significant_damage"] }, "downpipes"],
  ];
  for (const [section, answers, element] of cases) {
    it(`${section}: ${element}`, () => {
      assert.match(text(section, answers), new RegExp(`: There is no visible significant damage to the ${element}\\.$`, "m"));
    });
  }
  it("the other answers of those lists print exactly as before", () => {
    assert.match(text("elevations", { cladding_applicable: "yes", cladding_checks: ["breakage_visible_to_cement_sheet_wall_cladding"] }),
      /^Observations & defects \(select all that apply\): Breakage visible to cement sheet wall cladding\.$/m);
  });
});

describe("PPI House: the form moved, the report did not", () => {
  it("photos now come before the condition on the form, and the report reads the same lines in the same order", () => {
    const f = latest.get("elevations").fields.slice().sort((a, b) => a.order - b.order).map((x) => x.key);
    assert.ok(f.indexOf("walls_photos") < f.indexOf("walls_condition"));
    const t = text("elevations", { walls_construction: "Brick", walls_condition: "fair", walls_comments: "ok", walls_photos: ["/api/v1/media/x"] });
    assert.ok(t.indexOf("External walls constructed of") < t.indexOf("Comments: ok."));
  });
});
