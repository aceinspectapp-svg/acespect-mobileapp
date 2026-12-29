// Manager feedback Dec 2026, item 10: a single-storey property's report prints no "Ground Floor" sub-heading. The floor question is
// required on every room, so a single-storey inspection always answers "Ground floor"; the room text is composed one section at a time
// and cannot see Description's storeys, so the heading is left out where the report draws it (ReportSection, from report.ts
// isSingleStorey), on the report page (PDF, Word) and in the reviewer's view. Two storeys, and report types with no storey question
// (Investigations, Pre-Purchase), print as before.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { pageText, reportPageRenderer, walkingAnswers } from "./fixtures/render-report-page.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const r = await reportPageRenderer(webRoot);
after(() => r.close());
const { isSingleStorey } = await r.server.ssrLoadModule("/src/web/report.ts");
const { ReportSection } = await r.server.ssrLoadModule("/src/web/components/ReportSection.tsx");

const walked = (P) => Object.fromEntries([...r.formsOf(P.inspectionType, P.propertyType)].map(([k, t]) => [k, walkingAnswers(t.fields, 0)]));
const room = (floorLevel) => ({ present: "yes", floorLevel, generalCondition: "fair", condition: "fair", hasDefects: "no" });
const H = { inspectionType: "dilapidation", propertyType: "residential_house" };
const A = { inspectionType: "dilapidation", propertyType: "apartment" };
const C = { inspectionType: "dilapidation", propertyType: "commercial_properties" };
const I = { inspectionType: "investigations", propertyType: "residential_house" };
const page = (P, edit) => { const a = walked(P); edit(a); return pageText(r.render(P, a)); };
const headings = (lines) => lines.filter((l) => /^ground floor$|^first floor$/i.test(l));
const houseRooms = (two) => ({ front_entry_hallway: room("ground_floor"), kitchen: room("ground_floor"), bedroom: room(two ? "1st_floor" : "ground_floor") });
const ground = (a) => {
  for (const p of ["wh", "prod", "hard", "pfl"]) a.internal_areas[`${p}_floorLevel`] = "ground_floor";
  for (const v of Object.values(a.pool_spa.areas ?? {})) if (v && typeof v === "object") v.floorLevel = "ground_floor";
};

describe("item 10: no Ground Floor heading for a single-storey property", () => {
  it("Dilapidation / House, single storey: no GROUND FLOOR band; the rooms print as before", () => {
    const lines = page(H, (a) => { a.description.constructionIs = "single_storey_house"; a.internal_areas.rooms = houseRooms(false); });
    assert.deepEqual(headings(lines), []);
    for (const h of ["Entry and Hallway", "Kitchen, Living and Dining", "Bedroom 1"]) assert.ok(lines.includes(h), h);
  });
  it("Dilapidation / House, double storey: GROUND FLOOR then FIRST FLOOR, as before (also when only ground-floor rooms were recorded)", () => {
    assert.deepEqual(headings(page(H, (a) => { a.description.constructionIs = "double_storey_house"; a.internal_areas.rooms = houseRooms(true); })), ["GROUND FLOOR", "FIRST FLOOR"]);
    assert.deepEqual(headings(page(H, (a) => { a.description.constructionIs = "double_storey_house"; a.internal_areas.rooms = houseRooms(false); })), ["GROUND FLOOR"]);
  });
  it("Dilapidation / Apartment: 1 storey, no band; 2 storeys, as before", () => {
    const rooms = (two) => ({ entry_hallway: room("ground_floor"), kitchen: room("ground_floor"), bedroom_1: room(two ? "first_floor" : "ground_floor") });
    assert.deepEqual(headings(page(A, (a) => { a.description.storeys = "1"; a.internal_areas.rooms = rooms(false); })), []);
    assert.deepEqual(headings(page(A, (a) => { a.description.storeys = "2"; a.internal_areas.rooms = rooms(true); })), ["GROUND FLOOR", "FIRST FLOOR"]);
  });
  it("Dilapidation / Commercial, single storey: no Ground Floor under each area; every area keeps its own heading", () => {
    const one = page(C, (a) => { a.description.buildingDesign = "single_storey"; ground(a); });
    const two = page(C, (a) => { a.description.buildingDesign = "two_storey"; ground(a); });
    assert.deepEqual(headings(one), []);
    assert.ok(headings(two).length >= 9, "two storeys print each area's floor");
    // Only the Ground Floor lines go: the rest of the page is the same, line for line.
    assert.deepEqual(one, two.filter((l) => l !== "Ground Floor").map((l) => (l === two.find((x) => /^The property is/.test(x)) ? one.find((x) => /^The property is/.test(x)) : l)));
  });
  it("Investigations (no storey question): unchanged", () => {
    const lines = page(I, (a) => { a.internal_areas.rooms = Object.fromEntries(Object.keys(a.internal_areas.rooms ?? {}).slice(0, 2).map((k) => [k, room("ground")])); });
    assert.deepEqual(headings(lines), ["GROUND FLOOR"]);
  });
  it("isSingleStorey reads Description's answer", () => {
    const of = (answers) => isSingleStorey({ sections: [{ id: "d", key: "description", answers }] });
    assert.equal(of({ constructionIs: "single_storey_house" }), true);
    assert.equal(of({ constructionIs: "double_storey_house" }), false);
    assert.equal(of({ constructionIs: "townhouse" }), false);
    assert.equal(of({ buildingDesign: "single_storey" }), true);
    assert.equal(of({ buildingDesign: "split_level" }), false);
    for (const s of ["1", " One ", "single", "1 storey", "single-storey"]) assert.equal(of({ storeys: s }), true, s);
    for (const s of ["2", "3 storeys", "", "10"]) assert.equal(of({ storeys: s }), false, s);
    assert.equal(of(undefined), false);
    assert.equal(isSingleStorey({ sections: [] }), false);
  });
  it("the reviewer's view draws the same: ReportSection with singleStorey leaves out only Ground Floor", () => {
    const section = { id: "s", key: "internal_areas", name: "Internal Areas", reportText: "GROUND FLOOR\n\nROOMHEAD::Kitchen\n\nIt is in fair condition.\n\nFIRST FLOOR\n\nROOMHEAD::Bedroom 1\n\nIt is in fair condition.", photos: [], damages: [], fields: {}, reviewStatus: "approved" };
    const text = (singleStorey) => pageText(renderToStaticMarkup(createElement(ReportSection, { section, compact: true, singleStorey })));
    assert.ok(text(false).includes("GROUND FLOOR"));
    assert.deepEqual(text(true), text(false).filter((l) => l !== "GROUND FLOOR"));
    assert.ok(text(true).includes("FIRST FLOOR"), "a floor other than the ground floor still prints");
  });
});
