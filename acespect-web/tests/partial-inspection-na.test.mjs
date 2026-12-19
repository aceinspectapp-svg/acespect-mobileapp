// Dilapidation elevations, Dec 18 2026: "Could only be partly inspected to the" has an "N/A" button (backend
// align-partial-inspection-na-dec2026.ts). On N/A the report leaves the "Could only be partly inspected to ..." sentence out and goes
// straight on to the elevation's condition; on a party wall it says the wall is one, then its condition, instead of "could not be
// inspected".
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
const snap = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const tpl = (pt) => snap.find((t) => t.inspectionType === "dilapidation" && t.propertyType === pt && t.sectionKey === "elevations");
const text = (t, answers) => flattenSectionToDraft(t.fields, answers, t.sectionKey, { inspectionType: t.inspectionType, propertyType: t.propertyType }).reportText;
const partly = (t) => t.fields.find((f) => f.key === "sides").itemFields.find((f) => f.key === "partialInspection");
const SATISFACTORY = "satisfactory_with_typical_wear_and_tear";

for (const pt of ["residential_house", "commercial_properties"]) {
  describe(`${pt} elevations: N/A on "Could only be partly inspected to the"`, () => {
    const t = tpl(pt);
    const front = (extra) => ({ sides: { front: { inScope: "yes", orientation: "west", condition: SATISFACTORY, ...extra } } });

    it("the question offers N/A after Other, and choosing it clears the others (exclusive)", () => {
      assert.deepEqual(partly(t).options.map((o) => o.label), ["Front", "Rear", "Side", "To parapet above the roof line", "Other", "N/A"]);
      assert.equal(partly(t).options.at(-1).exclusive, true);
    });

    it("N/A: no partly-inspected sentence; the text goes straight on to the condition", () => {
      const na = text(t, front({ partialInspection: ["not_applicable_item"] }));
      assert.doesNotMatch(na, /partly inspected/i);
      assert.doesNotMatch(na, /N\/A|not applicable|the none/i);
      assert.match(na, /Satisfactory and in typical condition\./);
      // The same as not answering the question at all.
      assert.equal(na, text(t, front({})));
    });

    it("a place still writes the sentence, as before", () => {
      assert.match(text(t, front({ partialInspection: ["front", "rear"] })), /Could only be partly inspected to the front and rear\./);
      assert.match(text(t, front({ partialInspection: ["to_parapet_above_the_roof_line"] })), /Could only be partly inspected to the parapet above the roof line\./);
    });
  });
}

describe("residential_house: a party wall", () => {
  const t = tpl("residential_house");
  const left = (extra) => ({ sides: { left: { inScope: "yes", orientation: "south", condition: SATISFACTORY, partyWall: "yes", partyWallNumber: "2", ...extra } } });

  it("N/A: the wall is a party wall, then its condition -- not \"could not be inspected\", and no partly-inspected words", () => {
    const na = text(t, left({ partialInspection: ["not_applicable_item"] }));
    assert.match(na, /The left elevation is a party wall abutting the next property at No\. 2\./);
    assert.doesNotMatch(na, /could not be inspected|partly inspected/i);
    assert.match(na, /satisfactory/i);
  });

  it("nothing chosen: \"could not be inspected\", as before; a place: partly inspected to it, as before", () => {
    assert.match(text(t, left({})), /party wall abutting the next property at No\. 2 and could not be inspected\./);
    assert.match(text(t, left({ partialInspection: ["rear"] })), /party wall abutting the next property at No\. 2 and could only be partly inspected to the rear/);
  });
});
