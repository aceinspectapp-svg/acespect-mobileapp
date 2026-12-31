// An area the inspector adds on the phone ("Garden shed") is saved as "custom_garden_shed" and filled in with the one "custom_structure" form.
// The website asked for a form called "custom_garden_shed", which does not exist: the report printed the phone's raw questions and answers.
// Read from the real forms (templates-snapshot.json).
//
// Run with: npm test
import { after, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const snapshot = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
/** The server: the published form of a section, or a 404. */
const asked = [];
globalThis.fetch = async (url) => {
  const [inspectionType, propertyType, sectionKey] = String(url).split("/templates/active/")[1].split("/").map(decodeURIComponent);
  asked.push(sectionKey);
  const template = snapshot.find((t) => t.inspectionType === inspectionType && t.propertyType === propertyType && t.sectionKey === sectionKey);
  return new Response(JSON.stringify(template ? { template } : { error: { code: "NOT_FOUND" } }), { status: template ? 200 : 404 });
};

const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { fetchActiveTemplate } = await server.ssrLoadModule("/src/web/templateFields.ts");
const { composePhoneSections } = await server.ssrLoadModule("/src/web/recomposeText.ts");
beforeEach(() => void (asked.length = 0));

const RAW = "Brief description of this item: garden shed built since the last inspection. Material: timber. Condition: new. Any damage / defects?: no. Notes: client asked for it to be recorded.";
const answers = { description: "garden shed built since the last inspection", locatedAt: "at_the_rear_of_the_property", material: ["timber"], condition: "new", hasDefects: "no", significantDamage: "no", photos: ["/a"], notes: "client asked for it to be recorded" };
const inspection = (type, propertyType) => ({ id: "i", type, propertyType, sections: [{ id: "s", key: "custom_garden_shed", name: "Garden shed", reviewStatus: "pending", reportText: RAW, fields: {}, answers, photos: [], damages: [] }] });

describe("an area the inspector added", () => {
  for (const [propertyType, sentence] of [
    ["Residential House", "There is a garden shed built since the last inspection, constructed of timber, which is new."],
    ["Commercial Properties", "There is a garden shed built since the last inspection, constructed of timber, which is new."],
    ["Apartment", "There is a garden shed built since the last inspection located at the rear of the property, constructed of timber, which is new. There is no visible significant damage."],
    ["Public Assets", "There is a garden shed built since the last inspection, constructed of timber, which is new."],
  ]) {
    it(`Dilapidation, ${propertyType}: is worded from its form`, async () => {
      const { inspection: now, changed } = await composePhoneSections(inspection("Dilapidation", propertyType));
      assert.deepEqual(asked, ["custom_structure"]);
      assert.equal(changed.length, 1);
      const text = now.sections[0].reportText;
      assert.ok(text.split("\n\n").includes(sentence), text);
      assert.doesNotMatch(text, /Any damage|Brief description|Material:/);
    });
  }

  it("post-dilapidation of public assets: the notes without their question, whatever was typed", async () => {
    const { label } = snapshot.filter((t) => t.inspectionType === "dilapidation" && t.propertyType === "public_assets" && t.sectionKey === "notes").at(-1).fields[0];
    const now = async (typed, over) => {
      const notes = { id: "n", key: "notes", name: "Notes", reviewStatus: "pending", reportText: `${label}: ${typed}.`, fields: {}, answers: { publicAssetSafetyMatters: typed }, photos: [], damages: [] };
      return (await composePhoneSections({ ...inspection("Dilapidation", "Public Assets"), sections: [notes], ...over })).inspection.sections[0].reportText;
    };
    assert.equal(await now("loose paver at the bus stop, a trip hazard", { baselineReportId: "o" }), "loose paver at the bus stop, a trip hazard.");
    assert.match(await now("loose paver", {}), /^Any safety matters\?/); // an ordinary report keeps the text it has
  });

  it("a type without that form keeps the text it has", async () => {
    const i = inspection("Pre-Purchase", "Residential House");
    const { inspection: now, changed } = await composePhoneSections(i);
    assert.equal(now, i);
    assert.deepEqual(changed, []);
  });

  it("every other section is asked for by its own name; one that belongs to the original report never", async () => {
    assert.ok((await fetchActiveTemplate("Dilapidation", "Residential House", "notes")).fields.length);
    assert.equal(await fetchActiveTemplate("Dilapidation", "Residential House", "pd_custom_shed"), null);
    assert.deepEqual(asked, ["notes"]);
  });
});
