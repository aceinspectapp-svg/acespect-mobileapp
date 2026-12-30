// Construction Stage: what the inspector answers on the phone reaches the printed report, and the report states nothing the inspector did
// not (Dec 2026). A checklist row prints its name and a status (CHECKED & OK, IN PROGRESS, REFER NOTES ...), so an answer that says more
// than its status ("Roughed in", "Not on plan", "Visible at front and rear") is printed under the row's name; what was typed under
// "Other" is a note, never "Checked and okay"; and an item answered N/A is not one that was checked.
// Read from the real forms (templates-snapshot.json) through the report code the website prints from.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pageText, reportPageRenderer } from "./fixtures/render-report-page.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const r = await reportPageRenderer(webRoot);
after(() => r.close());
const { flattenSectionToDraft } = await r.server.ssrLoadModule("/src/web/templateFields.ts");
const { buildConstructionReport, jobInfoComments } = await r.server.ssrLoadModule("/src/web/construction/reportModel.ts");
const { ConstructionReportBody } = await r.server.ssrLoadModule("/src/web/construction/ConstructionReport.tsx");
const { kindOfKey } = await r.server.ssrLoadModule("/src/web/construction/stages.ts");

const PROPS = ["residential_house", "apartment"];
const formOf = (propertyType, key) => r.formsOf("construction_stage", propertyType).get(key);
function modelOf(propertyType, key, answers, opts = {}) {
  const t = formOf(propertyType, key);
  const d = flattenSectionToDraft(t.fields, answers, key, { inspectionType: "construction_stage", propertyType });
  return buildConstructionReport([{ key, name: t.name, approved: true, reportText: d.reportText, damages: d.damages, answers, fields: t.fields, excludedPhotos: [] }], null, { apartment: propertyType === "apartment", ...opts });
}
const rowsOf = (model) => model.tables.flatMap((t) => t.groups.flatMap((g) => g.items));
const defectsOf = (model) => model.defectGroups.flatMap((g) => g.entries ?? g.defects ?? []);
/** One section's rows by name -- "ok | Roughed in." -- with its defects and notes. */
function said(propertyType, key, answers) {
  const model = modelOf(propertyType, key, answers);
  return {
    rows: Object.fromEntries(rowsOf(model).map((i) => [i.heading, i.after ? `${i.status} | ${i.after}` : i.status])),
    defects: defectsOf(model).map((e) => `${e.heading}: ${e.description ?? e.text}`),
    notes: model.notes,
  };
}
const HOUSE = "residential_house", APARTMENT = "apartment";
/** The stage tile tapped on the phone, saved with Job Information as `constructionStage`. */
const STAGES = ["pre_pour", "slab", "framework", "slab_frame", "lock_up", "fixing", "lock_fix", "pci"];

describe("what an answer says beyond its status is printed under the row", () => {
  it("Slab Down: pegs, setbacks, slab sizes, what is not on the plan or not in scope", () => {
    const { rows, notes } = said(HOUSE, "sd_measurements", {
      boundaryPegs: ["front", "rear"], frontDatum: "brick_wall", frontPlan: "5000", frontSite: "4990", frontResult: "variation_okay",
      slabWidthPlan: "12.4 m", slabWidthSite: "12.5 m", slabWidthResult: "ok", slabLengthPlan: "20 m", slabLengthSite: "20.4 m", slabLengthResult: "builder_to_recheck",
      slabDimensions: "variation_okay", porchSlab: "not_on_plan", inGroundPool: "not_in_scope",
    });
    assert.deepEqual(rows, {
      "Boundary survey pegs": "ok | Visible at front and rear.",
      "Front setback": "ok | Estimated using brick wall. Setbacks on plan are 5000 millimetres and on site are approximately 4990 millimetres. Variation appears to be okay.",
      "Slab dimensions": "ok | Variation appears to be okay.",
      "Slab dimensions — width": "ok | Slab width on plan is 12.4 m and on site is 12.5 m.",
      "Slab dimensions — length": "note | Slab length on plan is 20 m and on site is 20.4 m. Builder to re-check.",
      "Porch slab": "na | Not on plan.",
      "Inground pool": "na | Not in scope.",
    });
    assert.deepEqual(notes, ["The slab length is to be re-checked by the builder. On plan it is 20 m and on site it is approximately 20.4 m."]);
  });
  it("Pre-pour: the template's wording for the power supply and the kitchen bench", () => {
    assert.equal(said(HOUSE, "pp_site_facilities", { powerSupply: "yes_ok" }).rows["Power supply to site"], "ok | Meter & Pole at Slab");
    const { rows } = said(HOUSE, "pp_formwork", { kitchenBenchPenetrations: "yes_ok", garageSlab: "part_of_main_pour_and_ok" });
    assert.equal(rows["Garage slab formed"], "ok | Part of main pour.");
    assert.match(rows["Kitchen bench supply penetrations correct"], /^ok \| Positions are estimates only from formwork\./);
  });
  it("Frame, Lock-up and Fixing, Fixing", () => {
    assert.equal(said(HOUSE, "fr_services", { plumbing: "roughed_in", electrical: "not_yet" }).rows.Plumbing, "ok | Roughed in.");
    assert.deepEqual(said(HOUSE, "lf_doors_windows", { doorsInstalled: "temp_builder_s_doors", frontDoor: "temp_door_only", doorsHungStraight: "off_hinges_for_painting", garageDoors: "ok" }).rows, {
      "Front door & sidelights correct": "progress | Temp door only.",
      "External doors installed & secure": "progress | Temp builder's doors.",
      "Garage doors": "ok",
      "Doors hung straight": "progress | Off hinges for painting.",
    });
    assert.deepEqual(said(HOUSE, "fx_walls_ceilings", { cornices: "square_set", backBlocking: "not_sighted", plasterComplete: "part_done_to_first_floor_only" }).rows, {
      "Plaster — complete": "progress | Part done to first floor only.",
      "Back blocking to ceilings": "notcomplete | Not sighted.",
      "Cornices straight": "ok | Square set.",
    });
  });
  it("Lock-up: a roof looked at from the scaffold", () => {
    assert.equal(said(HOUSE, "lu_roofing", { upperRoofFrom: "scaffold", upperRoofAppears: "satisfactory", lowerRoofLadder: "satisfactory" }).rows["Roof covering"], "ok | The upper roof covering was inspected from the scaffold.");
  });
  it("PCI: what the gutters, downpipes and fascias are made of", () => {
    const { rows, defects } = said(HOUSE, "pci_roof", {
      roof_gutters: "ok", roof_gutters_material: "colorbond", roof_downpipes: "defect", roof_downpipes__defect: { location: "Front", comments: "Loose" }, roof_downpipes_material: "__other__:PVC",
      roof_fascias_straight_fixed: "ok", roof_fascias_straight_fixed_material: "timber",
    });
    assert.deepEqual(rows, { Gutters: "ok | The gutters are constructed of colorbond.", Downpipes: "defect | The downpipes are constructed of PVC.", "Fascias — straight, fixed": "ok | The fascias are constructed of timber." });
    assert.deepEqual(defects, ["Front: Downpipes. Loose."]);
  });
  it("the status itself is never said again under the row", () => {
    const again = /^(?:ok(?:ay)?|checked|n\/a|not applicable|yes|no|in progress|incomplete|not yet|not complete)\.?$/i;
    for (const propertyType of PROPS) for (const [key, form] of r.formsOf("construction_stage", propertyType)) for (const f of form.fields.filter((x) => x.type === "pill-select" && !x.gate)) for (const o of f.options ?? []) {
      for (const row of rowsOf(modelOf(propertyType, key, { [f.key]: o.value }) ?? { tables: [] })) assert.doesNotMatch(row.after ?? "", again, `${propertyType} ${key}.${f.key} = ${o.label}`);
    }
  });
});

describe("a defect answer that says what is wrong is printed with the defect", () => {
  const slab = (key, slabDimensions, defect) => said(HOUSE, key, { slabDimensions, slabDimensions__defect: defect }).defects;
  it("before the inspector's comments, or by itself", () => {
    assert.deepEqual(slab("sd_measurements", "overhangs", { location: "Rear", comments: "By about 40mm" }), ["Rear: Slab dimensions: overhangs. By about 40mm."]);
    assert.deepEqual(slab("sf_measurements", "overhangs", { location: "Rear", comments: "By about 40mm" }), ["Rear: Overhangs. By about 40mm."]);
    assert.deepEqual(slab("sd_measurements", "too_short", { location: "" }), ["Slab dimensions: Slab dimensions: too short."]);
  });
  it("each a sentence of its own, also in the section's text on the review page", () => {
    const answers = { slabDimensions: "overhangs", slabDimensions__defect: { location: "Rear", comments: "by about 40mm" } };
    assert.deepEqual(slab("sd_measurements", "overhangs", answers.slabDimensions__defect), ["Rear: Slab dimensions: overhangs. By about 40mm."]);
    for (const key of ["sd_measurements", "sf_measurements"]) {
      const text = flattenSectionToDraft(formOf(HOUSE, key).fields, answers, key, { inspectionType: "construction_stage", propertyType: HOUSE }).reportText;
      assert.ok(text.includes("Slab dimensions — Rear. Overhangs. By about 40mm."), text);
    }
  });
  it("not twice, when the comments say it already", () => {
    assert.deepEqual(slab("sf_measurements", "overhangs", { location: "Rear", comments: "Slab overhangs by 40mm" }), ["Rear: Slab overhangs by 40mm."]);
  });
});

describe('typed under "Other": a note in the inspector\'s own words, never "Checked and okay"', () => {
  it("the plastic (polyethylene) at the slab edge", () => {
    for (const key of ["sd_quality", "sf_quality"]) {
      const { rows, notes } = said(HOUSE, key, { polythene: "__other__:Visible on the north side only" });
      assert.deepEqual(Object.values(rows), ["note"], key);
      assert.deepEqual(notes, ["Polyethylene: Visible on the north side only."], key);
    }
  });
  it("a setback's result", () => {
    const { rows, notes } = said(HOUSE, "sd_measurements", { rightDatum: "retaining_wall", rightPlan: "1200", rightSite: "1190", rightResult: "__other__:Peg has been moved" });
    assert.deepEqual(rows, { "Right side setback": "note | Estimated using retaining wall. Setbacks on plan are 1200 millimetres and on site are approximately 1190 millimetres." });
    assert.deepEqual(notes, ["Right side setback: Peg has been moved."]);
  });
  it("every question of every stage that lets the inspector type an answer prints what was typed, and does not call it okay", () => {
    let tried = 0;
    for (const propertyType of PROPS) for (const [key, form] of r.formsOf("construction_stage", propertyType)) {
      if (["description", "client", "previous", "defects", "typical", "summary"].includes(kindOfKey(key))) continue;
      // (what a gutter or downpipe is made of is not a check: "The gutters are constructed of PVC.", above)
      for (const f of form.fields.filter((x) => x.type === "pill-select" && x.allowOther && !x.gate && !x.key.endsWith("_material"))) {
        tried += 1;
        const at = `${propertyType} ${key}.${f.key}`;
        const model = modelOf(propertyType, key, { [f.key]: "__other__:Zebra crossing" });
        const all = JSON.stringify([rowsOf(model), defectsOf(model), model.notes]);
        assert.match(all, /zebra crossing/i, at);
        for (const row of rowsOf(model)) assert.notEqual(row.status, "ok", at);
      }
    }
    assert.ok(tried > 20, `${tried} questions`);
  });
});

describe("N/A, and what is still to be done, are not CHECKED & OK", () => {
  it("N/A on every question of every stage", () => {
    let tried = 0;
    for (const propertyType of PROPS) for (const [key, form] of r.formsOf("construction_stage", propertyType)) for (const f of form.fields.filter((x) => x.type === "pill-select")) {
      const na = f.options?.find((o) => /^(?:n\/a|not applicable)$/i.test(o.label));
      if (!na) continue;
      tried += 1;
      const open = f.gate ? { [f.gate.fieldKey]: f.gate.equals ?? f.gate.equalsAny[0] } : {};
      const row = rowsOf(modelOf(propertyType, key, { ...open, [f.key]: na.value }) ?? { tables: [] }).find((i) => i.key === f.key);
      if (row) assert.equal(row.status, "na", `${propertyType} ${key}.${f.key}`);
    }
    assert.ok(tried > 100, `${tried} questions`);
    assert.equal(said(APARTMENT, "lf_doors_windows", { doorsInstalled: "ok", garageDoors: "n_a" }).rows["Garage doors"], undefined, "an apartment without a garage has no garage doors row to check");
  });
  it("boundary survey pegs: none visible", () => {
    const { rows, notes } = said(HOUSE, "sd_measurements", { boundaryPegs: ["none_visible"] });
    assert.deepEqual(rows, { "Boundary survey pegs": "note" });
    assert.deepEqual(notes, ["No boundary survey pegs were visible at the time of inspection."]);
  });
  it("PCI: a final site clean that is still required", () => {
    const required = said(HOUSE, "pci_site_facilities", { finalSiteClean: "yes_required" });
    assert.deepEqual([required.rows["Final site clean"], required.notes], ["note", ["Final builder's clean to be completed."]]);
    const done = said(HOUSE, "pci_site_facilities", { finalSiteClean: "no_ok" });
    assert.deepEqual([done.rows["Final site clean"], done.notes], ["ok", []]);
  });
});

describe('Job Information\'s "Comments" print in the report\'s Notes', () => {
  const notes = (comments) => modelOf(HOUSE, "fr_services", { plumbing: "roughed_in" }, { comments }).notes;
  it("each line typed as a sentence of its own", () => {
    assert.deepEqual(notes("access through the rear gate only"), ["Access through the rear gate only."]);
    assert.deepEqual(notes("Access through the rear gate only\ndog on site."), ["Access through the rear gate only. Dog on site."]);
    assert.deepEqual(notes("Still to be done:\nthe rear gate"), ["Still to be done: the rear gate."]);
    assert.deepEqual(notes(""), []);
  });
  it("the reviewer's own words, blank included, in place of the inspector's", () => {
    const form = formOf(HOUSE, "job-info").fields;
    const inspectors = { constructionStage: "framework", comments: "Dog on site" };
    assert.equal(jobInfoComments(inspectors, undefined, form), "Dog on site");
    assert.equal(jobInfoComments(inspectors, { comments: "Dog on site" }, form), "Dog on site");
    assert.equal(jobInfoComments(inspectors, { comments: "There was a dog on the site." }, form), "There was a dog on the site.");
    assert.equal(jobInfoComments(inspectors, { comments: "" }, form), "");
    assert.equal(jobInfoComments(null, undefined, form), "");
  });
  it("not when the stage was changed to one whose form does not ask for them", () => {
    for (const propertyType of PROPS) {
      const form = formOf(propertyType, "job-info").fields;
      const printed = STAGES.filter((s) => jobInfoComments({ constructionStage: s, comments: "Dog on site" }, undefined, form) === "Dog on site");
      assert.deepEqual(printed, form.find((f) => f.key === "comments").gate.equalsAny, propertyType);
      assert.ok(printed.length > 0 && printed.length < STAGES.length, propertyType);
    }
  });
});

describe("the printed page", () => {
  it("has the words under the rows and the notes", () => {
    const answers = { boundaryPegs: ["front", "rear"], rightDatum: "retaining_wall", rightPlan: "1200", rightSite: "1190", rightResult: "__other__:Peg has been moved" };
    const model = modelOf(HOUSE, "sd_measurements", answers, { comments: "dog on site" });
    const inspection = { id: "i", jobNo: "T", address: "", suburb: "", client: "C", inspectorId: "u", reviewerId: null, date: "", submittedAt: null, type: "Construction Stage", propertyType: "Residential House", status: "approved", overallProgress: 100, sections: [], notes: "", photoArchiveUrl: null };
    const header = { reportDate: "30 Dec 2026", clientName: "C", yourReference: "", ourReference: "T", property: "P", inspectionDate: "30 Dec 2026", weather: "Dry", inspector: "I", inspectorRegistration: "", purpose: "" };
    const page = pageText(renderToStaticMarkup(createElement(ConstructionReportBody, { inspection, model, header }))).join("\n");
    for (const words of ["Visible at front and rear.", "Right side setback: Peg has been moved.", "Dog on site."]) assert.ok(page.includes(words), words);
  });
});
