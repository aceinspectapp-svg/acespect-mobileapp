// PPI House (Pre-Purchase / Residential House) Pool / Spa (wording/ppiHousePool.ts):
//   - "It is" (above ground / in ground / recessed into timber deck) is its own sentence after the pool sentence, instead of being
//     printed as a place ("located at the in ground of the property");
//   - "The pool / spa fencing appears to be adequate?", "Pool safety concerns", "The areas of concern are" and "Comments" now print,
//     as the "Question: answer." lines every other PPI House section prints.
// No other report type's pool changes (report-other-stages-unchanged.test.mjs). Run with: npm test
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
const latest = new Map();
for (const t of JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"))) {
  const k = `${t.inspectionType}|${t.propertyType}|${t.sectionKey}`;
  if (!latest.has(k) || latest.get(k).version < t.version) latest.set(k, t);
}
const pool = (it, pt, answers) => flattenSectionToDraft(latest.get(`${it}|${pt}|pool_spa`).fields, answers, "pool_spa", { inspectionType: it, propertyType: pt }).reportText;
const ppi = (answers) => pool("pre_purchase", "residential_house", { present: "yes", construction: "concrete", ...answers });
const POOL = "There is a pool/spa located at the property, constructed of concrete.";

describe('PPI House pool: "It is" reads as a sentence', () => {
  const cases = [
    ["above_ground", "The pool/spa is an above-ground pool."],
    ["in_ground", "The pool/spa is an in-ground pool."],
    ["recessed_into_timber_deck", "The pool/spa is recessed into a timber deck."],
  ];
  for (const [position, sentence] of cases) {
    it(position, () => {
      const t = ppi({ position });
      assert.equal(t, `${POOL} ${sentence}`);
      assert.doesNotMatch(t, /located at the (above|in|recessed)/);
    });
  }
  it("unanswered: the pool sentence as before", () => assert.equal(ppi({}), POOL));
  it("no construction answered: still two sentences", () =>
    assert.equal(pool("pre_purchase", "residential_house", { present: "yes", position: "in_ground" }), "There is a pool/spa located at the property. The pool/spa is an in-ground pool."));
});

describe("PPI House pool: the answers that never printed now print, as PPI lines", () => {
  it("fencing, safety concerns (with a typed Other), areas of concern and comments, each its own line, in the form's order", () => {
    const t = ppi({
      fencingAdequate: "no",
      checks: ["the_pool_is_not_adequately_fenced_from_the_house", "__other__:Gate spring broken"],
      areasOfConcern: "rear gate",
      comments: "Pool cover in place",
    });
    assert.equal(t, [
      POOL,
      "The pool / spa fencing appears to be adequate?: no.",
      "Pool safety concerns: The pool is not adequately fenced from the house, Gate spring broken.",
      "The areas of concern are: rear gate.",
      "Comments: Pool cover in place.",
    ].join("\n\n"));
  });
  it("yes prints as before-style yes", () => assert.match(ppi({ fencingAdequate: "yes" }), /^The pool \/ spa fencing appears to be adequate\?: yes\.$/m));
  it("empty answers add nothing", () => assert.equal(ppi({ checks: [], areasOfConcern: " ", comments: "" }), POOL));
  it("no pool: only the absence sentence, whatever else is answered", () =>
    assert.equal(pool("pre_purchase", "residential_house", { present: "no", fencingAdequate: "yes", comments: "x" }), "There is no pool or spa to the property."));
});

describe("other report types' pools are not touched", () => {
  it("Dilapidation / House pool ignores these answers as before", () => {
    const t = pool("dilapidation", "residential_house", { present: "yes", fencingAdequate: "no", areasOfConcern: "rear gate" });
    assert.doesNotMatch(t, /fencing appears|areas of concern/i);
  });
});
