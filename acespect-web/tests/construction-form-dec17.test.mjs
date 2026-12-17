// Construction Stage form, December 17 2026 (acespect-backend/src/scripts/align-construction-form-dec17-2026.ts), every stage, House and Apartment:
//   - every checklist section has its own "Photos" and "Notes" at the top: the Notes print under the section's heading, the Photos with the
//     section's photographs (first, under the section's name); neither is a row;
//   - every Roof section ends with "Other" (OK / Defect, with a required "Describe" box on a defect): printed like the other roof rows -- a
//     defect is a row and a numbered defect named by what was typed; OK prints nothing;
//   - Description no longer asks Plans & specifications, Client list of issues or for the neighbouring-properties photos, and asks Safety last;
//   - an old inspection (answers made on the form as it was, tests/fixtures/construction-pre-dec17.json) prints word for word as before.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const { createElement } = await import(pathToFileURL(resolve(webRoot, "node_modules/react/index.js")).href);
const { renderToStaticMarkup } = await import(pathToFileURL(resolve(webRoot, "node_modules/react-dom/server.node.js")).href);
const { buildConstructionReport } = await server.ssrLoadModule("/src/web/construction/reportModel.ts");
const { ConstructionReportBody } = await server.ssrLoadModule("/src/web/construction/ConstructionReport.tsx");
const { constructionPhotoGroups } = await server.ssrLoadModule("/src/web/construction/photoGroups.ts");
const { flattenSectionToDraft, meetsAllRequiredFields, isGateSatisfied } = await server.ssrLoadModule("/src/web/templateFields.ts");
const { withRetiredFields, isRetiredField } = await server.ssrLoadModule("/src/web/retiredFields.ts");

const STAGES = ["pp", "sd", "sf", "fr", "lu", "lf", "fx", "pci"];
const PROPS = ["residential_house", "apartment"];
const ROOFS = ["fr_roof_frame", "sf_roof_frame", "lu_roofing", "lf_roofing", "pci_roof"];
const REMOVED = ["plansSpecs", "plansSpecsOther", "clientIssuesList", "neighbourPhotos"];
const latest = new Map();
for (const t of JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"))) {
  if (t.inspectionType !== "construction_stage") continue;
  const k = `${t.propertyType}|${t.sectionKey}`;
  if (!latest.has(k) || latest.get(k).version < t.version) latest.set(k, t);
}
const PRE = JSON.parse(readFileSync(resolve(webRoot, "tests/fixtures/construction-pre-dec17.json"), "utf8")).sections;
const pre = (prop, key) => PRE[`construction_stage|${prop}|${key}`]?.fields;
const now = (prop, key) => latest.get(`${prop}|${key}`).fields;
const keysOf = (prop, stage) => [...latest.keys()].filter((k) => k.startsWith(`${prop}|${stage}_`)).map((k) => k.split("|")[1]);

const HEADER = { reportDate: "1 Nov 2026", clientName: "C", yourReference: "", ourReference: "R", property: "P", inspectionDate: "1 Nov 2026", weather: "Fine", inspector: "I", inspectorRegistration: "", purpose: "" };
const INSP = { id: "i", jobNo: "R", address: "", suburb: "", client: "C", inspectorId: "u", reviewerId: null, date: "", submittedAt: null, type: "Construction Stage", propertyType: "x", status: "submitted", overallProgress: 0, sections: [], notes: "", photoArchiveUrl: null };

/** An answer for every field the form shows: the n-th option of each choice (so defects too), typed text, a photo each. */
function answersFor(fields, n) {
  const a = {};
  let p = 0;
  for (let pass = 0; pass < 3; pass++) for (const f of [...fields].sort((x, y) => x.order - y.order)) {
    if (a[f.key] !== undefined || (f.gate && !isGateSatisfied(f, a))) continue;
    const opts = f.options ?? [];
    switch (f.type) {
      case "pill-select": case "select": case "radio": case "yesno": case "color-select":
        if (opts.length) a[f.key] = opts[n % opts.length].value; else a[f.key] = n % 2 ? "no" : "yes"; break;
      case "chip-multiselect": case "tile-multiselect": if (opts.length) a[f.key] = [opts[n % opts.length].value]; break;
      case "text": case "textarea": a[f.key] = `Typed ${f.key} ${n}`; break;
      case "numeric": a[f.key] = String(100 + n); break;
      case "photos": a[f.key] = [`/api/v1/media/${f.key}-${n}-${++p}`]; break;
      default: break;
    }
  }
  return a;
}

/** The whole stage report, each section answered by `answers(key)` on `fieldsOf(key)`. */
function stageReport(prop, stage, fieldsOf, answers) {
  const sections = keysOf(prop, stage).map((key) => {
    const f = fieldsOf(key);
    const a = answers(key);
    const d = flattenSectionToDraft(f, a, key, { inspectionType: "construction_stage", propertyType: prop });
    return { key, name: latest.get(`${prop}|${key}`).name, fields: f, answers: a, approved: true, reportText: d.reportText, damages: d.damages };
  });
  const model = buildConstructionReport(sections, null, { apartment: prop === "apartment" });
  return { model, html: renderToStaticMarkup(createElement(ConstructionReportBody, { inspection: INSP, model, header: HEADER })) };
}

describe("an old inspection prints word for word as before", () => {
  for (const prop of PROPS) for (const stage of STAGES) for (const n of [0, 1, 2]) {
    it(`${prop} ${stage} (answers ${n}): the form as it was and the form now print the same report`, () => {
      const oldFields = (key) => pre(prop, key) ?? now(prop, key);
      const answers = (key) => answersFor(oldFields(key), n);
      const before = stageReport(prop, stage, oldFields, answers).html;
      const after = stageReport(prop, stage, (key) => now(prop, key), answers).html;
      assert.equal(after, before);
    });
  }
  it("House PCI: an old 'Other' answered OK with a note typed in the old optional box still prints that note", () => {
    const fields = pre("residential_house", "pci_roof");
    const a = { ...answersFor(fields, 0), roof_other: "ok", roof_other_note: "Whirlybird loose" };
    const before = stageReport("residential_house", "pci", (k) => (k === "pci_roof" ? fields : now("residential_house", k)), (k) => (k === "pci_roof" ? a : {})).html;
    const after = stageReport("residential_house", "pci", (k) => now("residential_house", k), (k) => (k === "pci_roof" ? a : {})).html;
    assert.match(before, /Whirlybird loose/);
    assert.equal(after, before);
  });
});

describe("the form", () => {
  for (const prop of PROPS) for (const [k, t] of [...latest].filter(([k]) => k.startsWith(`${prop}|`))) {
    const key = k.split("|")[1];
    const checklist = !/^(job-info|.+_(description|defects|previous_defects|client_issues|summary|typical_defects))$/.test(key);
    it(`${prop} ${key}: ${checklist ? "Photos then Notes at the top, both optional" : "no section Photos / Notes"}`, () => {
      const sorted = [...t.fields].sort((a, b) => a.order - b.order);
      if (!checklist) return assert.ok(!t.fields.some((f) => f.key === "sectionPhotos" || f.key === "sectionNotes"));
      assert.deepEqual(sorted.slice(0, 2).map((f) => [f.key, f.type, f.label, !!f.required]), [["sectionPhotos", "photos", "Photos", false], ["sectionNotes", "textarea", "Notes", false]]);
    });
  }
  for (const prop of PROPS) for (const key of ROOFS) {
    it(`${prop} ${key}: ends with "Other" (the section's own answers) and a required "Describe" box on a defect`, () => {
      const sorted = [...now(prop, key)].sort((a, b) => a.order - b.order);
      const [other, note] = sorted.slice(-2);
      assert.equal(other.key, "roof_other");
      assert.equal(other.label, "Other");
      // The same buttons (labels, values, colours) and the same defect answer as other items of the section.
      const buttons = (f) => JSON.stringify([f.options.map((o) => [o.label, o.value, o.color]), f.defectOn]);
      const sibling = sorted.find((f) => f.type === "pill-select" && f.key !== "roof_other" && buttons(f) === buttons(other));
      assert.ok(sibling, buttons(other));
      assert.deepEqual(other.options.map((o) => o.label).filter((l) => l !== "N/A"), ["OK", /roof_frame/.test(key) ? "No — defect" : "Defect"]);
      assert.equal(note.key, "roof_other_note");
      assert.equal(note.type, "textarea", "a multi-line box (Write with AI adds itself to these)");
      assert.equal(note.label, "Describe");
      assert.equal(note.required, true);
      const defect = sibling.defectOn[0] ?? sibling.defectOn;
      assert.deepEqual(note.gate, { fieldKey: "roof_other", equals: defect });
      const ok = sibling.options[0].value;
      assert.equal(meetsAllRequiredFields([other, note], { roof_other: ok }), true, "OK: no Describe needed");
      assert.equal(meetsAllRequiredFields([other, note], { roof_other: defect }), false, "Defect: Describe needed");
      assert.equal(meetsAllRequiredFields([other, note], { roof_other: defect, roof_other_note: "Flashing lifted" }), true);
    });
  }
  for (const prop of PROPS) for (const stage of STAGES) {
    const key = `${stage}_description`;
    it(`${prop} ${key}: the removed questions are gone, Safety is last and its description only shows (and is needed) on Yes`, () => {
      const sorted = [...now(prop, key)].sort((a, b) => a.order - b.order);
      assert.deepEqual(sorted.filter((f) => REMOVED.includes(f.key)), []);
      assert.ok(pre(prop, key).some((f) => REMOVED.includes(f.key)), "the old form asked at least one of them");
      assert.deepEqual(sorted.slice(-2).map((f) => f.key), ["safetyIssues", "safetyDescribe"]);
      assert.deepEqual(sorted.at(-1).gate, { fieldKey: "safetyIssues", equals: "yes" });
      assert.equal(sorted.at(-1).required, true);
      // An old inspection's answers to them still show on its review screens.
      const shown = withRetiredFields({ inspectionType: "construction_stage", propertyType: prop }, key, now(prop, key));
      for (const r of pre(prop, key).filter((f) => REMOVED.includes(f.key))) {
        const back = shown.find((f) => f.key === r.key);
        assert.ok(back && isRetiredField(back), r.key);
        assert.equal(back.label, r.label);
      }
    });
  }
});

describe("a new inspection's report", () => {
  for (const prop of PROPS) for (const stage of ["fr", "pci"]) {
    const roof = stage === "fr" ? "fr_roof_frame" : "pci_roof";
    const answers = (key) => (key === roof ? { sectionNotes: "Roof frame checked from the ceiling space only.\nAccess was limited.", sectionPhotos: ["/api/v1/media/s1", "/api/v1/media/s2"] } : {});
    const { model, html } = stageReport(prop, stage, (key) => now(prop, key), answers);
    const table = model.tables.find((t) => t.sectionKey === roof);

    it(`${prop} ${stage}: the section's Notes print under its heading, as one paragraph, not as a row`, () => {
      assert.equal(table.sectionNotes, "Roof frame checked from the ceiling space only. Access was limited.");
      assert.ok(!table.groups.some((g) => g.items.some((i) => /ceiling space only/.test(i.text) || i.heading === "Notes")));
      const at = html.indexOf("data-section-notes");
      assert.ok(at > html.indexOf(table.title.toUpperCase()) || at > 0);
      assert.match(html, /<strong>Notes:<\/strong> Roof frame checked from the ceiling space only\. Access was limited\./);
      assert.equal(html.split("data-section-notes").length, 2, "once");
    });
    it(`${prop} ${stage}: the section's Photos print with the section, first, under its name`, () => {
      assert.deepEqual(table.photos[0], { heading: table.title, photos: ["/api/v1/media/s1", "/api/v1/media/s2"] });
      assert.deepEqual(constructionPhotoGroups(now(prop, roof), answers(roof))[0].photos, ["/api/v1/media/s1", "/api/v1/media/s2"]);
    });
    it(`${prop} ${stage}: nothing typed -> no Notes line; no photos -> no Photos block`, () => {
      const plain = stageReport(prop, stage, (key) => now(prop, key), () => ({})).html;
      assert.ok(!plain.includes("data-section-notes"));
      const t = stageReport(prop, stage, (key) => now(prop, key), () => ({})).model.tables.find((x) => x.sectionKey === roof);
      assert.ok(!t || !t.photos.some((p) => p.heading === t.title));
    });
    it(`${prop} ${stage}: roof "Other" OK prints nothing; a defect prints the row and a numbered defect named by what was typed`, () => {
      const fields = now(prop, roof);
      const other = fields.find((f) => f.key === "roof_other");
      const okV = other.options[0].value;
      const defV = [other.defectOn].flat()[0];
      const plain = stageReport(prop, stage, (key) => now(prop, key), () => ({})).html;
      const ok = stageReport(prop, stage, (key) => now(prop, key), (key) => (key === roof ? { roof_other: okV } : {})).html;
      assert.equal(ok, plain);
      const d = stageReport(prop, stage, (key) => now(prop, key), (key) => (key === roof ? { roof_other: defV, roof_other_note: "Whirlybird loose at the ridge" } : {}));
      const t = d.model.tables.find((x) => x.sectionKey === roof);
      const row = t.groups.flatMap((g) => g.items).find((i) => /whirlybird/i.test(i.heading) || i.heading === "Other");
      assert.ok(row && row.status === "defect", JSON.stringify(t.groups.flatMap((g) => g.items).slice(-2)));
      assert.ok(d.model.defectGroups.flatMap((g) => g.defects).some((x) => /whirlybird loose at the ridge/i.test(`${x.heading} ${x.description} ${x.text}`)));
      assert.equal(d.model.defectCount, 1);
    });
  }
  for (const prop of PROPS) it(`${prop}: the removed Description questions print nothing new (neighbour photos come only from old answers)`, () => {
    const { model } = stageReport(prop, "fr", (key) => now(prop, key), (key) => (key === "fr_description" ? answersFor(now(prop, key), 0) : {}));
    assert.deepEqual(model.otherPhotos.filter((p) => /neighbourPhotos/.test(p)), []);
  });
});
