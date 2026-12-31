// Whole sections missing from an inspection are named before it goes for review (job V260731, Dec 2026: the phone never saved Internal,
// Roof or Notes, the website listed only what was saved, and it was submitted with no warning).
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const src = (p) => readFileSync(resolve(webRoot, p), "utf8").replace(/\r\n/g, "\n");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { expectedSections, isStarted, missingSections, sectionsWithMissing } = await server.ssrLoadModule("/src/web/missingSections.ts");
const { sectionsForNewInspection } = await server.ssrLoadModule("/src/web/constants/sectionLayout.ts");
const { MissingSectionsDialog } = await server.ssrLoadModule("/src/web/components/MissingSectionsDialog.tsx");

const section = (key, over = {}) => ({
  id: `row-${key}`, key, name: key, icon: "", status: "complete", reviewStatus: "pending", reviewComment: "", reportText: "", fields: {}, answers: { a: "b" }, damages: [], photos: [], ...over,
});
const blank = (key, over = {}) => section(key, { status: "pending", answers: null, ...over });
const job = (keys, over = {}) => ({ type: "Dilapidation", propertyType: "Residential House", status: "draft", sections: keys.map((k) => (typeof k === "string" ? section(k) : k)), ...over });
const HOUSE = sectionsForNewInspection("dilapidation", "residential_house").map((s) => s.key);
const keys = (list) => list.map((s) => s.key);
const listKeys = (inspection, original) => sectionsWithMissing(inspection, original).map((x) => (x.stored ? "" : "+") + x.section.key);

describe("which sections are missing", () => {
  it("V260731: the phone saved nine sections; Roof, Internal and Notes are named", () => {
    const i = job(HOUSE.slice(0, 9));
    assert.deepEqual(missingSections(i).map((s) => s.name), ["Roof Covering & Chimneys", "Internal Areas", "Notes / Post Project / Defects"]);
    assert.deepEqual(listKeys(i), [...HOUSE.slice(0, 9), "+roof_chimneys", "+internal_areas", "+notes"]);
  });

  it("nothing is missing from a full inspection, and its list is unchanged", () => {
    assert.deepEqual(missingSections(job(HOUSE)), []);
    assert.deepEqual(listKeys(job(HOUSE)), HOUSE);
  });

  it("a missing section is put where it belongs, whatever order the stored ones are in", () => {
    assert.deepEqual(listKeys(job(HOUSE.filter((k) => k !== "driveway" && k !== "job-info"))).slice(0, 4), ["+job-info", "description", "+driveway", "paving_paths"]);
    const swapped = listKeys(job(["description", "job-info"]));
    assert.deepEqual(swapped.slice(0, 3), ["description", "+driveway", "+paving_paths"]);
    assert.equal(swapped.length, HOUSE.length);
  });

  it("a section stored with nothing in it is missing too; one with any answer, photo or defect is not", () => {
    const i = (notes) => missingSections(job([...HOUSE.slice(0, -1), notes])).map((s) => s.key);
    assert.deepEqual(i(blank("notes")), ["notes"], "a draft started on the website holds every section, blank");
    assert.deepEqual(i(blank("notes", { answers: { text: " ", photos: [], rooms: { a: { note: "" } }, tick: false }, reportText: "standard words" })), ["notes"]);
    for (const over of [{ answers: { rooms: { a: { note: "x" } } } }, { answers: { n: 0 } }, { photos: ["u"] }, { damages: [{}] }, { pendingPhotos: 2 }, { reportText: "typed" }, { fields: { a: "b" } }, { status: "complete" }]) {
      assert.equal(isStarted(blank("notes", over)), true, JSON.stringify(over));
      assert.deepEqual(i(blank("notes", over)), []);
    }
  });

  it("custom sections and sections of an older form stay in the list and are never missing", () => {
    const i = job([...HOUSE.slice(0, 11), "custom_1", "old_section"]);
    assert.deepEqual(keys(missingSections(i)), ["notes"]);
    const list = listKeys(i);
    assert.ok(list.includes("custom_1") && list.includes("old_section"));
  });

  it("a record from before sections had keys is matched by name, not called missing", () => {
    const i = job([...HOUSE.slice(0, 11), section(undefined, { id: "uuid", name: "notes / post project / defects" })]);
    assert.deepEqual(missingSections(i), []);
    const empty = job([...HOUSE.slice(0, 11), blank(undefined, { id: "uuid", name: "Notes / Post Project / Defects" })]);
    assert.deepEqual(keys(missingSections(empty)), ["uuid"], "named under the id the page knows it by");
  });

  it("each report type has its own list: an apartment is not asked for a Driveway, a public asset only for its survey", () => {
    assert.deepEqual(keys(missingSections(job(["job-info", "description"], { propertyType: "Apartment" }))), ["fences", "retaining_walls", "garage_carport_sheds", "internal_areas", "notes"]);
    assert.deepEqual(missingSections(job(["job-info", "description"], { propertyType: "Public Assets" })).map((s) => s.name), ["Site Survey"]);
    assert.deepEqual(expectedSections(job([], { type: "Something old" })), [], "an unknown report type: nothing can be said");
    assert.deepEqual(expectedSections(job([], { type: undefined, propertyType: undefined })), []);
  });

  it("a returned inspection is checked the same way", () => {
    assert.deepEqual(keys(missingSections(job(HOUSE.slice(0, 11), { returned: { at: "2026-12-21T00:00:00Z", byId: "r", reason: "Notes missing" }, returnCount: 1 }))), ["notes"]);
  });
});

describe("construction stages", () => {
  const stage = (sections) => job(sections, { type: "Construction Stage" });
  const slab = sectionsForNewInspection("construction_stage", "residential_house", "slab").map((s) => s.key);
  it("the stage recorded in Job Information decides", () => {
    assert.deepEqual(keys(missingSections(stage([section("job-info", { answers: { constructionStage: "slab" } }), "sd_description"]))), slab.slice(2));
  });
  it("without it, the stage of the sections that are there", () => {
    assert.deepEqual(keys(missingSections(stage(["job-info", "sd_defects"]))), slab.filter((k) => !["job-info", "sd_defects"].includes(k)));
  });
  it("no stage at all: never the house sections", () => assert.deepEqual(missingSections(stage(["job-info"])), []));
  it("PCI: an apartment is not asked for Site & Facilities", () => {
    const i = job([section("job-info", { answers: { constructionStage: "pci" } })], { type: "Construction Stage", propertyType: "Apartment" });
    assert.ok(!keys(missingSections(i)).includes("pci_site_facilities"));
    assert.ok(keys(missingSections(i)).includes("pci_garage_site"));
  });
});

describe("post-dilapidation made from an original report", () => {
  const part = (id, title, over = {}) => ({ id, group: "EXTERNAL", title, photos: [], paragraphs: [{ id: `${id}-1`, kind: "overview", text: "In fair condition.", photos: [] }], ...over });
  const original = { sections: [part("s1", "Front Fence"), part("s2", "Kitchen", { group: "INTERNAL", level: "Ground Floor" })] };
  const i = job(["job-info", "pd_description", "pd_s1"], { baselineReportId: "o1" });
  it("the original's own sections are expected, not the house list", () => {
    assert.deepEqual(missingSections(i, original).map((s) => [s.key, s.name]), [["pd_s2", "Kitchen (Ground Floor)"], ["notes", "Notes / Post Project / Defects"]]);
  });
  it("the previous report's notes are asked about too; a section with nothing to answer never is", () => {
    const printed = part("s3", "Survey", { paragraphs: [{ id: "w", kind: "info", text: "The survey started at the gate.", photos: [] }] });
    const notes = part("n", "NOTES", { group: "NOTES" });
    assert.deepEqual(missingSections(i, { sections: [original.sections[0], printed, notes] }).map((s) => [s.key, s.name]), [["pd_n", "Notes of the previous report"], ["notes", "Notes / Post Project / Defects"]]);
  });
  it("before the original is loaded, only the sections every such job has", () => assert.deepEqual(keys(missingSections(i, undefined)), ["notes"]));
});

describe("the question before sending", () => {
  const html = (props) => renderToStaticMarkup(React.createElement(MissingSectionsDialog, { onClose() {}, onSendAnyway() {}, ...props }));
  it("names every section and offers both ways", () => {
    const h = html({ names: ["Roof", "Internal Areas"] });
    assert.match(h, /2 sections not started/);
    assert.match(h, /<li>Roof<\/li><li>Internal Areas<\/li>/);
    assert.match(h, /Send without them/);
    assert.match(h, /Go back and fill them in/);
  });
  it("says so when the original report could not be compared", () => assert.match(html({ names: [], notChecked: true }), /could not be loaded/));

  const page = src("src/web/pages/inspector/InspectorFormEditor.tsx");
  it("Submit asks before anything is sent; only the dialog's own button goes on", () => {
    const submit = page.slice(page.indexOf("async function handleSubmit()"), page.indexOf("function goBackToMissing()"));
    assert.ok(submit.indexOf("setAskMissing(") > 0 && submit.indexOf("setAskMissing(") < submit.indexOf("await sendForReview()"));
    assert.doesNotMatch(submit, /finalizeInspection/);
    assert.equal(page.match(/await finalizeInspection\(/g).length, 1);
    assert.match(page, /onSendAnyway=\{sendForReview\} onClose=\{goBackToMissing\}/);
  });
  it("the reviewer sees the names until the inspection is approved, but not while its inspector is still doing it", () => {
    const review = src("src/web/pages/reviewer/ReviewerFormView.tsx");
    assert.match(review, /const beingDone = inspection\.status === "draft" && !returned && !sentFromPhone;/);
    assert.match(review, /inspection\.status === "approved" \|\| beingDone \? \[\] : missingSections\(inspection, postDilapOriginal\)/);
    assert.match(review, /Not filled in by the inspector:/);
  });
});

describe("one the office made, opened on the website", () => {
  it("lists every section of its type, not only the Job Information it was sent with", () => {
    const made = (type, propertyType, answers = {}) => job([section("job-info", { status: "partial", answers: { jobNumber: "V261204", ...answers } })], { type, propertyType });
    const started = sectionsWithMissing(made("Investigations", "Residential House")).filter((x) => x.stored).map((x) => x.section.key);
    assert.deepEqual(started, ["job-info"]);
    assert.deepEqual(keys(missingSections(made("Pre-Purchase", "Residential House"))), sectionsForNewInspection("pre_purchase", "residential_house").map((s) => s.key).slice(1));
    assert.deepEqual(keys(missingSections(made("Construction Stage", "Apartment", { constructionStage: "slab" }))), sectionsForNewInspection("construction_stage", "apartment", "slab").map((s) => s.key).slice(1));
  });
});
