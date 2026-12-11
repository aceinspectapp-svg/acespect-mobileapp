// PPI House (Pre-Purchase / Residential House) Pool / Spa: "There are signs of subsidence?" was asked but never printed (the section is
// written by the pool sentence alone, which had no subsidence sentence). It now prints right after the pool sentence. The only other
// report type whose pool asks it, Pre-Purchase / Commercial, already printed it and is unchanged. Run with: npm test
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
const ppi = (subsidence) => pool("pre_purchase", "residential_house", { present: "yes", construction: "concrete", subsidence });
const POOL = "There is a pool/spa located at the property, constructed of concrete.";

describe("PPI House: pool subsidence prints", () => {
  const cases = [
    ["yes", "There are signs of subsidence around the pool/spa."],
    ["no", "There are no signs of subsidence around the pool/spa."],
    ["no_access", "The pool/spa could not be checked for subsidence as there was no access."],
    ["not_in_scope", "Checking the pool/spa for subsidence was not within the scope of this inspection."],
    ["__other__:Slight drop at the coping", "Subsidence: Slight drop at the coping."],
  ];
  for (const [answer, sentence] of cases) {
    it(`${answer}: its own paragraph, straight after the pool sentence`, () => assert.equal(ppi(answer), `${POOL}\n\n${sentence}`));
  }
  it("unanswered, or Other with nothing typed: nothing added", () => {
    assert.equal(ppi(""), POOL);
    assert.equal(ppi(undefined), POOL);
    assert.equal(ppi("__other__:"), POOL);
  });
  it("no pool: still only the absence sentence", () => {
    assert.equal(pool("pre_purchase", "residential_house", { present: "no", subsidence: "yes" }), "There is no pool or spa to the property.");
  });
});

describe("the other report types' pools", () => {
  it("only PPI House and Pre-Purchase / Commercial ask about subsidence", () => {
    const asks = [...latest.entries()].filter(([k, t]) => k.endsWith("|pool_spa") && JSON.stringify(t.fields).toLowerCase().includes("subsidence")).map(([k]) => k).sort();
    assert.deepEqual(asks, ["pre_purchase|commercial_properties|pool_spa", "pre_purchase|residential_house|pool_spa"]);
  });
  it("a pool form without the question says nothing about subsidence, even with a stray answer (Dilapidation / House)", () => {
    assert.doesNotMatch(pool("dilapidation", "residential_house", { present: "yes", subsidence: "yes" }), /subsidence/i);
  });
});
