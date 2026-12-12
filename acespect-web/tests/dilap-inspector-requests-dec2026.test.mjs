// Run with: npm test
// Dilapidation form changes asked for by the inspectors in Dec 2026 (acespect-backend/src/scripts/align-dilap-inspector-requests-dec2026.ts):
// "Constructed — year or decade" OR "under construction" (one question for the year, not split), "Not obscured" on every obscured
// question, "Not applicable" on an elevation's cladding / windows / eaves / downpipes, and no "Any rooms not accessed" in Internal Areas.
// The report writes nothing for "Not obscured" or "Not applicable", and still prints an older inspection's rooms-not-accessed answer.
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
const snap = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const tpl = (pt, sk) => snap.find((t) => t.inspectionType === "dilapidation" && t.propertyType === pt && t.sectionKey === sk);
const text = (t, answers) => flattenSectionToDraft(t.fields, answers, t.sectionKey, { inspectionType: t.inspectionType, propertyType: t.propertyType }).reportText;
const field = (fields, key) => fields.find((f) => f.key === key);

describe("constructed year or decade, or under construction", () => {
  for (const pt of ["residential_house", "commercial_properties"]) {
    it(`${pt}: one year-or-decade question, in an either/or group with "Or under construction at stage"`, () => {
      const fields = tpl(pt, "description").fields;
      assert.equal(field(fields, "constructedDecade"), undefined, "no separate decade question");
      assert.equal(field(fields, "constructedYear").label, "Constructed \u2014 year or decade");
      assert.equal(field(fields, "constructedYear").requiredGroup, "constructionAge");
      assert.equal(field(fields, "underConstructionStage").requiredGroup, "constructionAge");
    });
  }
  it("apartment: its one year question is required on its own, as before (nothing to pair it with)", () => {
    const year = field(tpl("apartment", "description").fields, "constructedYear");
    assert.equal(year.label, "Constructed year / decade");
    assert.equal(year.required, true);
    assert.equal(year.requiredGroup, undefined);
    assert.equal(field(tpl("apartment", "description").fields, "constructedDecade"), undefined);
  });
  it("a decade typed into the year question still reads", () => {
    assert.match(text(tpl("residential_house", "description"), { constructedYear: "1990s" }), /1990s/);
  });
});

describe('Internal Areas: no "Any rooms not accessed"', () => {
  const KEYS = { residential_house: "roomsNotAccessed", commercial_properties: "gen_roomsNotAccessed" };
  for (const [pt, key] of Object.entries(KEYS)) {
    it(`${pt}: a new inspection is not asked it; an older inspection's answer still prints`, () => {
      const t = tpl(pt, "internal_areas");
      assert.ok(!t.fields.some((f) => /roomsNotAccessed/.test(f.key)));
      assert.match(text(t, { [key]: "Bedroom 3 locked by the tenant" }), /Bedroom 3 locked by the tenant/);
    });
  }
});

describe('"Not obscured" and elevation "Not applicable" write nothing', () => {
  it("every obscured question is optional and offers Not obscured", () => {
    const walk = (fields, out) => fields.forEach((f) => { if (/obscuredBy$/.test(f.key) && f.type === "chip-multiselect") out.push(f); walk(f.itemFields ?? [], out); });
    const all = [];
    for (const t of snap.filter((t) => t.inspectionType === "dilapidation")) walk(t.fields, all);
    assert.ok(all.length > 20);
    for (const f of all) {
      assert.equal(f.required, false, f.key);
      assert.ok(f.options.some((o) => o.value === "not_obscured" && o.exclusive), f.key);
    }
  });
  it("residential driveway: Not obscured leaves the obscured sentence out", () => {
    const t = tpl("residential_house", "driveway");
    const base = { present: "yes", condition: "satisfactory_with_typical_wear_and_tear" };
    assert.match(text(t, { ...base, obscuredBy: ["vegetation"] }), /obscured by vegetation/i);
    assert.doesNotMatch(text(t, { ...base, obscuredBy: ["not_obscured"] }), /obscured/i);
  });
  it("residential elevation: Not applicable cladding writes nothing; a real choice still does", () => {
    const t = tpl("residential_house", "elevations");
    const side = (extra) => ({ sides: { front: { inScope: "yes", orientation: "north", condition: "fair", ...extra } } });
    const withNa = text(t, side({ cladding: ["not_applicable_item"], eaves: ["not_applicable_item"] }));
    assert.doesNotMatch(withNa, /not applicable/i);
    assert.match(text(t, side({ cladding: ["paint_is_flaking_from_sections"] })), /flaking/i);
  });
});
