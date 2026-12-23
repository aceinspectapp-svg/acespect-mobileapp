// Run with: npm test
// Client feedback, Dec 22 2026, point 3: in Dilapidation House, Commercial, Apartment and Public Assets, an answer that means the item has a
// defect ("Leaning", "Cracked tiles", a pool fence in Poor condition, a damaged street asset) sets "Any damage / defects?" to Yes and locks
// it, as an Average or Poor condition already does (`autoYesWhenAny`, acespect-backend align-dilap-feedback-dec22-2026.ts). While it is Yes,
// a defect is needed, with a description and a photo. The phone apps have the same rule; this checks they agree with the website.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true, fs: { strict: false } }, logLevel: "error" });
after(() => server.close());
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const web = await server.ssrLoadModule("/src/web/templateFields.ts");
const { autoYesCause, autoYesReason, withAutoAnswers } = await server.ssrLoadModule("/src/web/defectQuestion.ts");
const { SectionFieldEditor } = await server.ssrLoadModule("/src/web/components/SectionFieldEditor.tsx");
// The phone files load without their app's tsconfig (it extends expo's, which only the mobile job installs), as the app-*.test.mjs checks do:
// the same source, so the check is unchanged.
const phoneServer = await createServer({ root: webRoot, server: { middlewareMode: true, fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{}}' }, optimizeDeps: { noDiscovery: true, entries: [] }, logLevel: "error" });
after(() => phoneServer.close());
const phone = (app) => phoneServer.ssrLoadModule(resolve(webRoot, `../${app}/src/components/inspection/fieldRenderers/types.ts`).replaceAll("\\", "/"));
const android = await phone("acespect-mobile");
const ios = await phone("acespect-ios");

const snap = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const form = (propertyType, sectionKey) => snap.filter((t) => t.inspectionType === "dilapidation" && t.propertyType === propertyType && t.sectionKey === sectionKey).sort((a, b) => b.version - a.version)[0];
const PROFILE = (propertyType) => ({ inspectionType: "dilapidation", propertyType });
const ASK = "Any damage / defects?";

describe("an answer that means a defect sets Yes and locks it", () => {
  const pool = form("residential_house", "pool_spa");
  const q = pool.fields.find((f) => f.key === "hasDefects");
  const base = { present: "yes", condition: "fair", hasDefects: "no", fenceCondition: "fair", pavingCondition: "fair" };

  it("the House pool's fence or paving in Average / Poor condition", () => {
    assert.equal(autoYesCause(q, base), null);
    for (const [key, value] of [["fenceCondition", "poor"], ["pavingCondition", "average"]]) {
      assert.equal(autoYesCause(q, { ...base, [key]: value })?.fieldKey, key);
      assert.equal(withAutoAnswers(pool.fields, { ...base, [key]: value }).hasDefects, "yes");
    }
    assert.equal(autoYesReason(q, pool.fields, { ...base, fenceCondition: "poor" }), "of the answer “Poor” (Pool / spa fence condition)");
    assert.equal(autoYesReason(q, pool.fields, { ...base, condition: "poor" }), "the condition is Average or Poor");
  });

  it("is shown locked on the website, with the reason, and asks for a defect with a description and a photo", () => {
    const html = (answers) => renderToStaticMarkup(createElement(SectionFieldEditor, { fields: pool.fields, scope: answers, onChange() {}, readOnly: false, showMissing: true }));
    assert.ok(html({ ...base, fenceCondition: "poor" }).includes("Set to Yes because of the answer “Poor” (Pool / spa fence condition)."));
    assert.ok(!html(base).includes("Set to Yes because"));
    const missing = (answers) => web.listMissingItems(pool.fields, answers).filter((m) => m === ASK || /defect/i.test(m));
    assert.deepEqual(missing({ ...base, fenceCondition: "poor" }), ["record at least one defect"]);
    const photos = pool.fields.find((f) => f.key === "damages").itemFields.find((f) => f.key === "photos").label;
    assert.deepEqual(missing({ ...base, fenceCondition: "poor", damages: [{ notes: "Gate latch broken" }] }), [`Defect 1: ${photos}`]);
    assert.deepEqual(missing({ ...base, fenceCondition: "poor", damages: [{ notes: "Gate latch broken", photos: ["p.jpg"] }] }), []);
  });

  it("goes back to an open question once the answer is changed back (the Yes and the defects stay)", () => {
    const set = withAutoAnswers(pool.fields, { ...base, fenceCondition: "poor" });
    assert.equal(autoYesCause(q, { ...set, fenceCondition: "fair" }), null);
    assert.equal(withAutoAnswers(pool.fields, { ...set, fenceCondition: "fair" }).hasDefects, "yes");
  });

  it("Public Assets: a street asset that prints, with a defect noted or in Average / Poor condition; not one counted as Nil", () => {
    const parts = form("public_assets", "elevations").fields.find((f) => f.key === "parts").itemFields;
    const pq = parts.find((f) => f.key === "kerbs_hasDefects");
    const asset = (extra) => ({ itemsPresent: ["item2"], kerbs_condition: "fair", kerbs_hasDefects: "no", kerbs_assets: [{ assetType: "item2", count: "item1", condition: "fair", defectKind: "ok", ...extra }] });
    assert.equal(autoYesCause(pq, asset({})), null);
    assert.ok(autoYesCause(pq, asset({ defectKind: "crack" })));
    assert.ok(autoYesCause(pq, asset({ condition: "poor" })));
    assert.equal(autoYesCause(pq, asset({ defectKind: "crack", count: "item0" })), null, "Nil");
    assert.equal(autoYesReason(pq, parts, asset({ defectKind: "graffiti" })), "a street asset is damaged or in Average or Poor condition");
  });

  it("never: the ordinary answers, and (for now) paint is weathered, surface wear, typical weathering and some gaps", () => {
    const fences = form("residential_house", "fences").fields.find((f) => f.key === "items").itemFields;
    const fq = fences.find((f) => f.key === "hasDefects");
    assert.equal(autoYesCause(fq, { present: "yes", condition: "fair", conditionDetails: ["typical_weathering_and_some_gaps"] }), null);
    assert.ok(autoYesCause(fq, { present: "yes", condition: "fair", conditionDetails: ["typical_weathering_and_some_gaps", "leaning"] }));
    const paths = form("public_assets", "paving_paths").fields.find((f) => f.key === "areas").itemFields;
    const paq = paths.find((f) => f.key === "hasDefects");
    assert.equal(autoYesCause(paq, { condition: "fair", defects: ["surface_wear"] }), null);
    assert.ok(autoYesCause(paq, { condition: "fair", defects: ["trip_hazard"] }));
    const garage = form("residential_house", "garage_carport_sheds").fields.find((f) => f.key === "structures").itemFields;
    const gq = garage.find((f) => f.key === "hasDefects");
    assert.equal(autoYesCause(gq, { present: "yes", wallsCondition: "fair", hasDefects: "yes", cladding: ["paint_is_weathered"] }), null);
    assert.ok(autoYesCause(gq, { present: "yes", wallsCondition: "fair", hasDefects: "yes", cladding: ["timber_is_cracked"] }), "asked on Yes: it keeps it Yes");
  });
});

describe("the report", () => {
  it("an older phone build that saved No beside a defect answer: the report prints the item as Yes, its defects described", () => {
    const fences = form("residential_house", "fences");
    const item = (hasDefects) => ({ items: { front: { present: "yes", material: ["timber_pickets"], condition: "fair", conditionDetails: ["leaning"], hasDefects, damages: [{ location: "the gate", damageType: "impact_damage", notes: "Seen near the gate post" }] } } });
    const text = (answers) => web.flattenSectionToDraft(fences.fields, answers, "fences", PROFILE("residential_house")).reportText;
    assert.equal(text(item("no")), text(item("yes")));
    assert.match(text(item("no")), /Seen near the gate post/);
  });
});

describe("the phone apps decide the same as the website, for every Dilapidation question", () => {
  const SAMPLES = ["average", "poor", "fair", "leaning", "decayed", "typical_weathering_and_some_gaps", "cracked_tiles", "paint_is_weathered", "trip_hazard", "surface_wear", "staining", "water_stains"];
  it("on the real forms", () => {
    let checked = 0;
    const walk = (fields) => {
      for (const q of fields) {
        if (q.itemFields) walk(q.itemFields);
        if (q.type !== "yesno" || !/(^|_)hasDefects$/.test(q.key)) continue;
        const keys = [q.autoYesWhen?.fieldKey, ...(q.autoYesWhenAny ?? []).map((r) => r.fieldKey)].filter(Boolean);
        for (const key of keys) {
          const f = fields.find((x) => x.key === key);
          for (const v of SAMPLES) {
            const scope = { [key]: f?.type === "chip-multiselect" ? [v] : f?.type === "repeating-group" ? [{ count: "item1", defectKind: v === "poor" ? "crack" : "ok", condition: v }] : v };
            const want = !!autoYesCause(q, scope);
            assert.equal(!!android.autoYesCause(q, scope), want, `android ${q.key} ${key} ${v}`);
            assert.equal(!!ios.autoYesCause(q, scope), want, `ios ${q.key} ${key} ${v}`);
            assert.equal(android.autoYesReason(q, fields, scope).replace("Average or Poor", "X"), autoYesReason(q, fields, scope).replace("Average or Poor", "X"), `${q.key} ${key} ${v}`);
            checked += 1;
          }
        }
      }
    };
    for (const t of snap.filter((x) => x.inspectionType === "dilapidation")) walk(t.fields);
    assert.ok(checked > 1000, String(checked));
  });
});
