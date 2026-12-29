// Each repeated item's photos print under that item, in every report type (PPI House is switched on too, Dec 2026; it has no repeated items):
// the item's text, then its own photos, then its elements' photos (cladding, windows, eaves, downpipes, wide views, ...), then its defects,
// each with its own photos. Nothing else changes -- not a sentence, not a paragraph break: only WHERE the photos print (and so their numbers).
//
// "Before" is fixtures/item-photos-before-524169e.json: the test inspection of every report type (fixtures/item-photos-inspection.mjs),
// composed with main at 524169e, before this change -- and with the wording changed on purpose since (the last: Dec 30 2026, every answer
// reaches the report: tests/answers-reach-the-report.test.mjs, construction-answers-reach-the-report.test.mjs). Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestServer } from "./fixtures/vite-test-server.mjs";
import { PROFILES, inspectionFor } from "./fixtures/item-photos-inspection.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { flattenSectionToDraft } = await server.ssrLoadModule("/src/web/templateFields.ts");
const { withItemPhotoMarks, withoutPhotoMarks, markedPhotos, PHOTOS_RE } = await server.ssrLoadModule("/src/web/reportParts.ts");
const { wordingFor } = await server.ssrLoadModule("/src/web/wording/registry.ts");
const { ReportSection } = await server.ssrLoadModule("/src/web/components/ReportSection.tsx");
const { PhotoNumberProvider } = await server.ssrLoadModule("/src/web/components/reportKit.tsx");
const BEFORE = JSON.parse(readFileSync(resolve(webRoot, "tests/fixtures/item-photos-before-524169e.json"), "utf8"));

const name = (p) => `${p.inspectionType}/${p.propertyType}`;
/** The report types whose photos now print under each item. */
const CHANGED = ["dilapidation/residential_house", "dilapidation/public_assets", "pre_purchase/apartment", "investigations/residential_house", "investigations/apartment", "investigations/commercial_properties"];
/** Unchanged: PPI House (switched on, but it has no repeated items), and the types that already printed each item's photos under it. */
const UNCHANGED = ["pre_purchase/residential_house", "pre_purchase/commercial_properties", "dilapidation/apartment", "dilapidation/commercial_properties", "construction_stage/residential_house", "construction_stage/apartment"];
const composed = Object.fromEntries(
  PROFILES.map((p) => [name(p), inspectionFor(p).map((s) => ({ ...flattenSectionToDraft(s.fields, s.answers, s.key, p), key: s.key, name: s.name, answers: s.answers, templateFields: s.fields }))]),
);
const paragraphs = (t) => t.split("\n\n");

describe("the report text does not change -- in any report type", () => {
  for (const p of PROFILES) {
    it(`${name(p)}: every section reads exactly as before, paragraph for paragraph (photo marks aside)`, () => {
      for (const s of composed[name(p)]) {
        assert.deepEqual(paragraphs(withoutPhotoMarks(s.reportText)), paragraphs(withoutPhotoMarks(BEFORE[name(p)][s.key])), `${name(p)} ${s.key}`);
      }
    });
  }
  for (const k of UNCHANGED) {
    it(`${k}: unchanged altogether, photo marks included`, () => {
      for (const s of composed[k]) assert.equal(s.reportText, BEFORE[k][s.key], `${k} ${s.key}`);
    });
  }
  it("PPI House is switched on, and still prints no item photo marks: it has no repeated items", () => {
    assert.equal(wordingFor({ inspectionType: "pre_purchase", propertyType: "residential_house" }).itemPhotos, true);
    for (const s of composed["pre_purchase/residential_house"]) assert.ok(!s.templateFields.some((f) => f.type === "repeating-group"), s.key);
    for (const s of composed["pre_purchase/residential_house"]) assert.doesNotMatch(s.reportText, /PHOTOS::/m, s.key);
  });
});

describe("each item's photos print under the item", () => {
  /** Every photo of a repeated item's own photo questions (not a defect's), in the answers. */
  const itemPhotosOf = (fields, answers) => {
    const out = [];
    for (const f of fields) {
      if (f.type !== "repeating-group") continue;
      const v = answers[f.key];
      const items = Array.isArray(v) ? v : Object.values(v ?? {});
      for (const it of items) for (const g of f.itemFields ?? []) if (g.type === "photos") out.push(...(it[g.key] ?? []));
    }
    return out;
  };
  for (const k of CHANGED) {
    it(`${k}: every repeated item's photos are marked to print with their item`, () => {
      let items = 0;
      for (const s of composed[k]) {
        const want = itemPhotosOf(s.templateFields, s.answers);
        if (!want.length || !s.reportText) continue;
        items += 1;
        const marked = new Set(paragraphs(s.reportText).flatMap((x) => PHOTOS_RE.exec(x)?.[1].split(",") ?? []));
        for (const url of want) assert.ok(marked.has(url), `${k} ${s.key}: ${url} not printed under its item`);
      }
      assert.ok(items > 0, `${k} has repeated items with photos`);
    });
  }
  it("item text, then the item's own photos, then each element's photos, then the defects; every paragraph kept as it was", () => {
    const fields = [{ key: "downpipesGuttersPhotos", type: "photos" }, { key: "photos", type: "photos" }, { key: "claddingPhotos", type: "photos" }];
    const inst = { photos: ["/m/1?sig=a", "/m/2"], claddingPhotos: ["/m/3"], downpipesGuttersPhotos: ["/m/4"] };
    const text = "COND::#d97706::Fair\n\nThe front elevation is in fair condition. Cladding: paint is flaking.\n\nDEFECT::0::A crack.\n\nDEFECT::1::Another.\n\nSome notes.";
    assert.equal(
      withItemPhotoMarks(text, fields, inst),
      "COND::#d97706::Fair\n\nThe front elevation is in fair condition. Cladding: paint is flaking.\n\nPHOTOS::/m/1,/m/2\n\nPHOTOS::/m/4\n\nPHOTOS::/m/3\n\nDEFECT::0::A crack.\n\nDEFECT::1::Another.\n\nSome notes.",
    );
    // No defects: at the end of the item. No photos: as it was. A composer that places its own photos: left alone.
    assert.equal(withItemPhotoMarks("A fence.", fields, { photos: ["/m/9"] }), "A fence.\n\nPHOTOS::/m/9");
    assert.equal(withItemPhotoMarks("A fence.", fields, {}), "A fence.");
    assert.equal(withItemPhotoMarks("A part.\n\nPHOTOS::/m/9", fields, { photos: ["/m/8"] }), "A part.\n\nPHOTOS::/m/9");
    assert.equal(withoutPhotoMarks(withItemPhotoMarks(text, fields, inst)), text);
  });
  it("a photo the reviewer left out of the report stays out (it is no longer in the section's list)", () => {
    const section = { photos: ["/m/1?sig=x", "/m/3"], damages: [{ photos: ["/m/3"] }], answers: {} };
    assert.deepEqual(markedPhotos(section, ["/m/1", "/m/2", "/m/3"]), ["/m/1?sig=x"]);
  });
});

describe("printed: photo numbers run on, and every reference names the photos under it", () => {
  for (const k of CHANGED) {
    it(`${k}: numbers 1, 2, 3, ... in print order; each "Please refer to Photographs X to Y" is followed by exactly X..Y`, () => {
      const s = composed[k].find((x) => x.key === "elevations") ?? composed[k][0];
      const urls = [...new Set(JSON.stringify(s.answers).match(/\/api\/v1\/media\/[\w-]+/g) ?? [])];
      const section = { id: s.key, key: s.key, name: s.name, reportText: s.reportText, photos: urls, damages: s.damages.map((d, i) => ({ id: `d${i}`, ...d })), answers: s.answers, reviewStatus: "approved", excludedPhotoUrls: [] };
      const html = renderToStaticMarkup(React.createElement(PhotoNumberProvider, null, React.createElement(ReportSection, { section })));
      const numbers = [...html.matchAll(/Photo (\d+)</g)].map((m) => Number(m[1]));
      assert.ok(numbers.length > 4, `${k}: photos printed`);
      assert.deepEqual(numbers, numbers.map((_, i) => i + 1), `${k}: continuous`);
      for (const m of html.matchAll(/Please refer to Photographs? (\d+)(?: to (\d+))?/g)) {
        const [from, to] = [Number(m[1]), Number(m[2] ?? m[1])];
        const after = [...html.slice(m.index).matchAll(/Photo (\d+)</g)].slice(0, to - from + 1).map((x) => Number(x[1]));
        assert.deepEqual(after, Array.from({ length: to - from + 1 }, (_, i) => from + i), `${k}: ${m[0]}`);
      }
      // Every photo printed once.
      assert.equal(new Set(numbers).size, numbers.length);
    });
  }
});

describe("the reviewer's compare view of a changed section", () => {
  it("shows the sentences, not where the photos print", async () => {
    const { ChangedSectionCompare } = await server.ssrLoadModule("/src/web/components/ReviewRound.tsx");
    const text = "COND::#d97706::Fair\n\nThe front elevation is in fair condition.\n\nPHOTOS::/m/1,/m/2\n\nDEFECT::0::A crack.";
    const previous = { round: 1, reportText: text, reviewStatus: "approved" };
    const html = renderToStaticMarkup(React.createElement(ChangedSectionCompare, { round: 2, previous, newText: text, newWithEdits: null, busy: false, onUse: () => {} }));
    assert.doesNotMatch(html, /PHOTOS::|\/m\/1/);
    assert.match(html, /The front elevation is in fair condition\./);
    assert.match(html, /A crack\./);
  });
});

describe("an old Dilapidation House inspection (retired cladding, windows / doors and eaves answers)", () => {
  it("still prints those sentences, and their photos follow the side's own photos, in the form's order, before the side's defects", () => {
    const profile = { inspectionType: "dilapidation", propertyType: "residential_house" };
    const s = inspectionFor(profile).find((x) => x.key === "elevations");
    const answers = structuredClone(s.answers);
    Object.assign(answers.sides.front, {
      cladding: ["paint_is_flaking_from_sections"], claddingPhotos: ["/m/clad1", "/m/clad2"],
      windowsDoors: ["broken_glazing"], windowsDoorsPhotos: ["/m/win1"],
      eaves: ["water_stains"], eavesPhotos: ["/m/eave1"],
    });
    const { reportText } = flattenSectionToDraft(s.fields, answers, s.key, profile);
    const front = reportText.split("ROOMHEAD::")[1];
    assert.match(front, /flaking/i);
    assert.match(front, /glazing/i);
    assert.match(front, /water stain/i);
    const paras = front.split("\n\n");
    const at = (needle) => paras.findIndex((p) => p.includes(needle));
    const own = at(answers.sides.front.photos[0]);
    const order = [own, at("/m/clad1"), at("/m/win1"), at("/m/eave1"), at(answers.sides.front.downpipesGuttersPhotos[0]), at("DEFECT::")];
    assert.ok(order.every((n) => n > 0), JSON.stringify(order));
    assert.deepEqual([...order].sort((a, b) => a - b), order, "side photos, cladding, windows / doors, eaves, downpipes, then the defects");
    // Every sentence of the side comes before its photos: nothing is split.
    assert.ok(paras.slice(0, own).every((p) => !p.startsWith("PHOTOS::")));
  });
});
