// A crack needs a photo (manager feedback, Dec 24 2026; acespect-backend/src/scripts/align-crack-photos-dec24-2026.ts), on the website:
// what it asks for, that it answers nothing on its own, and that "Render cracking photos" print under their side. The report text is
// unchanged for the same answers (report-ppi-apartment-unchanged.test.mjs, report-item-photos.test.mjs). The phone apps' side is in their
// own tests/missing.test.mjs.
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
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const web = await server.ssrLoadModule("/src/web/templateFields.ts");
const { withAutoAnswers } = await server.ssrLoadModule("/src/web/defectQuestion.ts");
const { SectionFieldEditor } = await server.ssrLoadModule("/src/web/components/SectionFieldEditor.tsx");
const { wordingFor } = await server.ssrLoadModule("/src/web/wording/registry.ts");
const snap = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const latest = new Map();
for (const t of snap) {
  const k = `${t.inspectionType}|${t.propertyType}|${t.sectionKey}`;
  if (!latest.has(k) || latest.get(k).version < t.version) latest.set(k, t);
}
const form = (id) => latest.get(id).fields;
/** The level (the section's own questions, or a repeated item's) that holds the field `ok` accepts. */
const levelWith = (fields, ok) => (fields.some(ok) ? fields : fields.map((f) => f.itemFields && levelWith(f.itemFields, ok)).find(Boolean));
const html = (fields, scope) => renderToStaticMarkup(createElement(SectionFieldEditor, { fields, scope, onChange() {}, readOnly: false, showMissing: true }));
const RENDER_TYPES = ["investigations|residential_house", "investigations|apartment", "investigations|commercial_properties", "pre_purchase|apartment", "pre_purchase|commercial_properties"];

describe('"Notable Cracking?" Yes', () => {
  for (const t of ["investigations|residential_house", "investigations|apartment", "investigations|commercial_properties", "pre_purchase|apartment"]) {
    it(`${t}: needs at least one crack, each with a photo; No needs none`, () => {
      const fields = levelWith(form(`${t}|fences`), (f) => f.key === "cracks");
      const cracks = fields.find((f) => f.key === "cracks");
      const photo = cracks.itemFields.find((f) => f.key === "photos").label;
      const has = (a, m) => web.listMissingItems(fields, a).some((x) => x.includes(m));
      assert.ok(has({ condition: "fair", notableCracking: "yes" }, "record at least one defect"));
      assert.ok(!has({ condition: "fair", notableCracking: "yes", cracks: [{ photos: ["p.jpg"] }] }, "record at least one defect"));
      assert.ok(has({ condition: "fair", notableCracking: "yes", cracks: [{}] }, photo), "a crack needs its photo");
      assert.ok(!has({ condition: "poor", notableCracking: "no" }, "record at least one defect"), "Poor alone no longer asks for a crack");
      assert.ok(html(fields, { condition: "fair", notableCracking: "yes" }).includes("Add at least one defect, with a photo."));
    });
  }
});

describe("a condition's defect list", () => {
  it("keeps its reason on the website, and asks for a photo in each defect", () => {
    const isList = (f) => f.type === "damage-list" && f.repeat?.requireWhen?.fieldKey === "condition";
    const fields = levelWith(form("investigations|residential_house|driveway"), isList);
    const list = fields.find((f) => f.type === "damage-list" && f.repeat?.requireWhen?.fieldKey === "condition");
    assert.deepEqual(list.repeat.requiredInEach, ["photos"]);
    const a = { condition: "poor", [list.gate.fieldKey]: "yes" };
    assert.match(html(fields, a), /Add at least one defect — required because condition is/);
    const photo = list.itemFields.find((f) => f.key === "photos").label;
    assert.ok(web.listMissingItems(fields, { ...a, [list.key]: [{}] }).some((m) => m.includes(photo)));
  });
  it("answers nothing on its own: a defect recorded with its question unanswered leaves it unanswered", () => {
    for (const [id, t] of latest) {
      if (!/^(investigations|pre_purchase)\|/.test(id)) continue;
      for (const l of t.fields.filter((f) => f.type === "damage-list" && f.gate && f.repeat?.requireWhen?.fieldKey !== f.gate.fieldKey)) {
        const a = { [l.key]: [{}] };
        assert.equal(withAutoAnswers(t.fields, a), a, `${id} ${l.key}`);
      }
    }
  });
});

describe('"Render cracking"', () => {
  for (const t of RENDER_TYPES) {
    it(`${t}: asks for its own photos; other observations do not`, () => {
      const sides = form(`${t}|elevations`).find((f) => f.key === "sides").itemFields;
      const obs = sides.find((f) => f.key === "claddingObs");
      const other = obs.options.find((o) => o.value !== "render_cracking").value;
      const asks = (claddingObs, extra = {}) => web.listMissingItems(sides, { available: "yes", claddingObs, ...extra }).includes("Render cracking photos");
      assert.ok(asks(["render_cracking"]));
      assert.ok(asks([other, "render_cracking"]));
      assert.ok(!asks(["render_cracking"], { renderCrackingPhotos: ["p.jpg"] }));
      assert.ok(!asks([other]));
      assert.ok(!asks([]));
    });
  }
  // (Pre-Purchase Commercial prints a section's photos with the part they belong to, PrePurchaseReport.tsx, these as every other.)
  it("its photos print under their side, after the side's text, where a report prints each item's photos under it", () => {
    for (const t of RENDER_TYPES) {
      const [inspectionType, propertyType] = t.split("|");
      if (!wordingFor({ inspectionType, propertyType }).itemPhotos) continue;
      const fields = form(`${t}|elevations`);
      const sides = fields.find((f) => f.key === "sides");
      const first = sides.repeat?.fixedInstances?.[0]?.key;
      const side = { available: "yes", condition: "fair", claddingObs: ["render_cracking"], renderCrackingPhotos: ["/api/v1/media/render-crack-1"] };
      const answers = { sides: first ? { [first]: side } : [side] };
      const d = web.flattenSectionToDraft(fields, answers, "elevations", { inspectionType, propertyType });
      assert.match(d.reportText, /PHOTOS::[^\n]*\/api\/v1\/media\/render-crack-1/, t);
      const without = web.flattenSectionToDraft(fields, { sides: first ? { [first]: { ...side, renderCrackingPhotos: undefined } } : [{ ...side, renderCrackingPhotos: undefined }] }, "elevations", { inspectionType, propertyType });
      assert.doesNotMatch(without.reportText, /render-crack-1/, t);
    }
  });
});

describe("the Public Assets street lists", () => {
  it("guard rails, retaining walls and bridges: each defect needs a photo; no defect is asked for", () => {
    const part = form("dilapidation|public_assets|elevations").find((f) => f.key === "parts").itemFields;
    for (const key of ["guardRailsDamages", "retainingWallsDamages", "bridgesDamages"]) {
      const list = part.find((f) => f.key === key);
      const photo = list.itemFields.find((f) => f.key === "photos").label;
      const a = { [list.gate.fieldKey]: "yes" };
      assert.ok(web.listMissingItems([list], { ...a, [key]: [{}] }).some((m) => m.includes(photo)), key);
      assert.ok(!web.listMissingItems([list], { ...a, [key]: [{ photos: ["p.jpg"] }] }).some((m) => m.includes(photo)), key);
    }
  });
});

describe("PPI House (its own commit): the driveway's, fences' and paving's cracking answers", () => {
  const CRACKS = { driveway: ["minor_cracking", "major_cracking_or_subsidence_that_may_cause_a_tripping_hazar"], fences: ["brickwork_fences_cracking"], paving_paths: ["minor_cracking", "significant_cracking_or_subsidence_that_may_cause_a_tripping"] };
  for (const [section, cracks] of Object.entries(CRACKS)) {
    it(`${section}: each asks for "Cracking photos"; other answers, or no ${section.replace("_", " ")}, do not`, () => {
      const fields = form(`pre_purchase|residential_house|${section}`);
      const checks = fields.find((f) => f.key === "checks");
      const other = checks.options.find((o) => !/crack/i.test(o.label)).value;
      const asks = (a) => web.listMissingItems(fields, a).includes("Cracking photos");
      for (const c of cracks) assert.ok(asks({ present: "yes", checks: [c] }), c);
      assert.ok(!asks({ present: "yes", checks: [cracks[0]], crackingPhotos: ["p.jpg"] }));
      assert.ok(!asks({ present: "yes", checks: [other] }));
      assert.ok(!asks({ present: "no", checks: [cracks[0]] }), "no driveway / fence / paving: not asked");
    });
  }
  it("each of its 37 defect lists needs a photo in every defect", () => {
    let n = 0;
    for (const [id, t] of latest) {
      if (!id.startsWith("pre_purchase|residential_house|")) continue;
      const lists = (fields) => fields.flatMap((f) => (f.type === "damage-list" ? [f] : f.itemFields ? lists(f.itemFields) : []));
      for (const l of lists(t.fields)) {
        assert.deepEqual(l.repeat.requiredInEach, ["photos"], `${id} ${l.key}`);
        n += 1;
      }
    }
    assert.equal(n, 37);
  });
});
