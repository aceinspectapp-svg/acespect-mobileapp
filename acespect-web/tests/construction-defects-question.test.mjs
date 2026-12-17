// "Any defects identified at this stage?" on the Defects section of every Construction Stage stage, House and Apartment (December 2026,
// acespect-backend/src/scripts/align-construction-defects-dec2026.ts). The question reuses the Dilapidation "Any damage / defects?" rules
// (src/web/defectQuestion.ts): Yes shows the list and needs a defect, No hides it. The report wording is unchanged:
//   - an old inspection (no answer to the question) prints word for word as it did with the form from before the question, every stage;
//   - Yes prints the defects as before; No (or an empty list) prints "No defects were identified at the time of inspection.";
//   - No with defects still saved from an earlier Yes prints none of them;
//   - the question itself never prints.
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
const { flattenSectionToDraft, meetsAllRequiredFields, meetsAllRequireWhen } = await server.ssrLoadModule("/src/web/templateFields.ts");

const LABEL = "Any defects identified at this stage?";
const NONE = "No defects were identified at the time of inspection.";
const STAGES = ["pp", "sd", "fr", "lu", "fx", "pci", "sf", "lf"];
const PROPS = ["residential_house", "apartment"];

const latest = new Map();
for (const t of JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"))) {
  const k = `${t.inspectionType}|${t.propertyType}|${t.sectionKey}`;
  if (!latest.has(k) || latest.get(k).version < t.version) latest.set(k, t);
}
const PRE = JSON.parse(readFileSync(resolve(webRoot, "tests/fixtures/construction-defects-pre-question.json"), "utf8")).sections;

const HEADER = { reportDate: "1 Nov 2026", clientName: "C", yourReference: "", ourReference: "R", property: "P", inspectionDate: "1 Nov 2026", weather: "Fine", inspector: "I", inspectorRegistration: "", purpose: "" };
const INSP = { id: "i", jobNo: "R", address: "", suburb: "", client: "C", inspectorId: "u", reviewerId: null, date: "", submittedAt: null, type: "Construction Stage", propertyType: "x", status: "submitted", overallProgress: 0, sections: [], notes: "", photoArchiveUrl: null };
const DEFECTS = [
  { location: "Front left corner", description: "cracked slab edge, 2 mm wide", photos: [] },
  { location: "Kitchen", description: "frame out of plumb by 12 mm", photos: [] },
];

/** The whole stage report, with the Defects section answered `answers` on `fields`. */
function stageReport(prop, stage, fields, answers) {
  const keys = [...latest.keys()].filter((k) => k.startsWith(`construction_stage|${prop}|${stage}_`)).map((k) => k.split("|")[2]);
  const sections = keys.map((key) => {
    const own = key === `${stage}_defects`;
    const f = own ? fields : latest.get(`construction_stage|${prop}|${key}`).fields;
    const a = own ? answers : {};
    const d = flattenSectionToDraft(f, a, key, { inspectionType: "construction_stage", propertyType: prop });
    return { key, name: latest.get(`construction_stage|${prop}|${key}`).name, fields: f, answers: a, approved: true, reportText: d.reportText, damages: d.damages };
  });
  const model = buildConstructionReport(sections, null, { apartment: prop === "apartment" });
  return renderToStaticMarkup(createElement(ConstructionReportBody, { inspection: INSP, model, header: HEADER }));
}

describe("Construction Stage: \"Any defects identified at this stage?\"", () => {
  for (const prop of PROPS) for (const stage of STAGES) {
    const key = `${stage}_defects`;
    const before = PRE[`construction_stage|${prop}|${key}`].fields;
    const now = latest.get(`construction_stage|${prop}|${key}`).fields;
    const printedBefore = stageReport(prop, stage, before, { defects: DEFECTS });
    const emptyBefore = stageReport(prop, stage, before, {});

    it(`${prop} ${stage}: the form asks it above the defects list; nothing else on the form changed`, () => {
      assert.deepEqual(now.map((f) => f.key), ["hasDefects", "defects"]);
      assert.equal(now[0].label, LABEL);
      const strip = (f) => ({ ...f, order: 0, gate: undefined, repeat: { ...f.repeat, requireWhen: undefined, requiredInEach: undefined } });
      assert.deepEqual(strip(now[1]), strip(before.find((f) => f.key === "defects")));
    });

    it(`${prop} ${stage}: an old inspection prints word for word as before, with defects and with none`, () => {
      assert.ok(/cracked slab edge/i.test(printedBefore) && !printedBefore.includes(NONE), printedBefore.match(/.{0,80}lab edge.{0,40}/i)?.[0] ?? printedBefore.match(/No defects.{0,60}/)?.[0] ?? "neither");
      assert.ok(emptyBefore.includes(NONE));
      assert.equal(stageReport(prop, stage, now, { defects: DEFECTS }), printedBefore);
      assert.equal(stageReport(prop, stage, now, {}), emptyBefore);
      assert.equal(stageReport(prop, stage, now, { defects: [] }), emptyBefore);
    });

    it(`${prop} ${stage}: Yes prints the defects as before; No prints that none were identified, even with defects still saved`, () => {
      assert.equal(stageReport(prop, stage, now, { hasDefects: "yes", defects: DEFECTS }), printedBefore);
      assert.equal(stageReport(prop, stage, now, { hasDefects: "no" }), emptyBefore);
      assert.equal(stageReport(prop, stage, now, { hasDefects: "no", defects: DEFECTS }), emptyBefore);
    });

    it(`${prop} ${stage}: the question never prints`, () => {
      for (const answers of [{ hasDefects: "yes", defects: DEFECTS }, { hasDefects: "no" }]) {
        const html = stageReport(prop, stage, now, answers);
        assert.ok(!html.includes(LABEL) && !/defects identified at this stage/i.test(html));
        const d = flattenSectionToDraft(now, answers, key, { inspectionType: "construction_stage", propertyType: prop });
        assert.ok(!d.reportText.includes(LABEL));
      }
    });

    it(`${prop} ${stage}: required; Yes needs a defect with its location, description and photos; No needs nothing more`, () => {
      const done = (a) => meetsAllRequiredFields(now, a) && meetsAllRequireWhen(now, a);
      assert.equal(done({}), false, "unanswered");
      assert.equal(done({ hasDefects: "yes" }), false, "Yes, no defect");
      assert.equal(done({ hasDefects: "yes", defects: [{ location: "Kitchen" }] }), false, "a defect without its description and photos");
      assert.equal(done({ hasDefects: "yes", defects: [{ location: "Kitchen", description: "crack", photos: ["/api/v1/media/p1"] }] }), true);
      assert.equal(done({ hasDefects: "no" }), true, "No");
      // An inspection from before the question with defects recorded reads as Yes.
      assert.equal(done({ defects: [{ location: "Kitchen", description: "crack", photos: ["/api/v1/media/p1"] }] }), true);
    });
  }
});
