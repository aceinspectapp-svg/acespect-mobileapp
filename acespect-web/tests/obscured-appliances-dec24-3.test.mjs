// Manager feedback 24 Dec 2026, part 3, point 16: "Appliances" in the internal areas' obscured lists of Dilapidation House, Apartment and
// Commercial (align-manager-dec24-3-2026.ts). It prints like the list's other answers. PPI House has no obscured list.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { flattenSectionToDraft } = await server.ssrLoadModule("/src/web/templateFields.ts");

const snap = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const latest = new Map();
for (const t of snap) {
  const k = `${t.inspectionType}|${t.propertyType}|${t.sectionKey}`;
  if (!latest.has(k) || latest.get(k).version < t.version) latest.set(k, t);
}
const every = (fields, out = []) => {
  for (const f of fields) {
    out.push(f);
    if (f.itemFields) every(f.itemFields, out);
  }
  return out;
};
const LISTS = {
  "dilapidation|residential_house|internal_areas": ["obscuredBy"],
  "dilapidation|apartment|internal_areas": ["obscuredBy"],
  "dilapidation|commercial_properties|internal_areas": ["wh_obscuredBy", "prod_obscuredBy", "hard_obscuredBy", "pfl_obscuredBy"],
};
const draft = (id, answers) => {
  const [inspectionType, propertyType, key] = id.split("|");
  return flattenSectionToDraft(latest.get(id).fields, answers, key, { inspectionType, propertyType }).reportText;
};

describe('"Appliances" in the internal areas\' obscured lists', () => {
  it("is offered in each of them, once, before \"Other\" where the list has one", () => {
    for (const [id, keys] of Object.entries(LISTS)) {
      const lists = every(latest.get(id).fields).filter((f) => keys.includes(f.key));
      assert.equal(lists.length, keys.length, id);
      for (const f of lists) {
        const labels = f.options.map((o) => o.label);
        assert.equal(labels.filter((l) => l === "Appliances").length, 1, `${id} ${f.key}`);
        if (labels.includes("Other")) assert.equal(labels.indexOf("Appliances"), labels.indexOf("Other") - 1, `${id} ${f.key}`);
        else assert.equal(labels.at(-1), "Appliances", `${id} ${f.key}`);
      }
    }
  });

  it("prints like the other answers", () => {
    const room = { present: "yes", condition: "fair", obscuredBy: ["furniture", "appliances"] };
    for (const id of ["dilapidation|residential_house|internal_areas", "dilapidation|apartment|internal_areas"]) {
      const tab = latest.get(id).fields.find((f) => f.key === "rooms").repeat.fixedInstances[0].key;
      assert.match(draft(id, { rooms: { [tab]: room } }), /Sections were obscured by furniture and appliances\./, id);
    }
    assert.match(draft("dilapidation|commercial_properties|internal_areas", { wh_generalCondition: "fair", wh_obscuredBy: ["shelving", "appliances"] }), /Sections were obscured by shelving and appliances\./);
  });

  it("is in no other obscured list, and PPI House has none", () => {
    for (const [id, t] of latest) {
      if (LISTS[id]) continue;
      for (const f of every(t.fields).filter((f) => /obscuredBy$/.test(f.key) && f.options)) {
        // Dilapidation House and Commercial elevations already had it.
        if (/\|elevations$/.test(id) && /^dilapidation\|(residential_house|commercial_properties)\|/.test(id)) continue;
        assert.ok(!f.options.some((o) => o.value === "appliances"), `${id} ${f.key}`);
      }
    }
    const ppiHouse = [...latest.entries()].filter(([id]) => id.startsWith("pre_purchase|residential_house|"));
    assert.ok(ppiHouse.length > 0);
    for (const [id, t] of ppiHouse) assert.ok(!every(t.fields).some((f) => /obscuredBy$/.test(f.key)), id);
  });
});
