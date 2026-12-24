// Dilapidation House report wording asked for on Dec 24 2026:
//   - a garage answered "Attached to house" reads "attached to the house" (it said "There is a garage to the house");
//   - under INTERNAL: no "Internal Areas" heading, and not the two statements every ordinary inspection printed there;
//   - a single storey house prints no "GROUND FLOOR" heading.
// A report text saved before that prints the same way (savedText.ts) without the saved text being changed.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const { flattenSectionToDraft } = await server.ssrLoadModule("/src/web/templateFields.ts");
const { printedLines, printedText, linesForEditing, unprintedFixedLines } = await server.ssrLoadModule("/src/web/savedText.ts");
const { withoutRetiredSentences } = await server.ssrLoadModule("/src/web/report.ts");
const { wordingFor } = await server.ssrLoadModule("/src/web/wording/registry.ts");
const { printedHeading } = await server.ssrLoadModule("/src/web/wording/types.ts");
const { ReportSection } = await server.ssrLoadModule("/src/web/components/ReportSection.tsx");
const { createElement: h } = await import(pathToFileURL(resolve(webRoot, "node_modules/react/index.js")).href);
const { renderToStaticMarkup } = await import(pathToFileURL(resolve(webRoot, "node_modules/react-dom/server.node.js")).href);

const snapshot = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const HOUSE = { inspectionType: "dilapidation", propertyType: "residential_house" };
const text = (p, key, answers) => {
  const { fields } = snapshot.find((t) => t.inspectionType === p.inspectionType && t.propertyType === p.propertyType && t.sectionKey === key);
  return flattenSectionToDraft(fields, answers, key, p).reportText;
};
const paras = (t) => t.split("\n\n").filter(Boolean);

const CONDITION = "There are other general condition issues in the internal areas, which are in satisfactory condition.";
const MOVEMENT = "No bouncy floors were observed. No sloping floors were observed. No binding doors were observed. No binding windows were observed.";
const NOTHING_FOUND = { generalConditionComments: "satisfactory", bouncyFloors: "no", slopingFloors: "no", bindingDoors: "no", bindingWindows: "no" };
const ROOMS = {
  kitchen: { present: "yes", floorLevel: "ground_floor", generalCondition: "satisfactory" },
  laundry: { present: "yes", floorLevel: "ground_floor", generalCondition: "fair" },
};
const section = (key, reportText, answers = {}, extra = {}) => ({
  id: key, key, name: key === "internal_areas" ? "Internal Areas" : key, status: "complete", reviewStatus: "approved", reviewComment: "",
  reportText, photos: [], damages: [], fields: {}, answers, ...extra,
});
const inspectionOf = (constructionIs, internalText, over = {}) => ({
  id: "i", type: "Dilapidation", propertyType: "Residential House",
  sections: [section("description", "The property is a house.", constructionIs === undefined ? null : { constructionIs }), section("internal_areas", internalText)],
  ...over,
});
const printed = (inspection) => withoutRetiredSentences(inspection).sections.find((s) => s.key === "internal_areas").reportText;

describe("a garage attached to the house", () => {
  const garage = (over) => paras(text(HOUSE, "garage_carport_sheds", { structures: { garage: { present: "yes", attachment: "attached_to_house", ...over } } }));
  it('says "attached to the house", with and without where', () => {
    assert.ok(garage({ position: "front", condition: "satisfactory" }).some((p) => p.startsWith("There is a garage attached to the house at the front")));
    assert.ok(garage({}).some((p) => p.startsWith("There is a garage attached to the house")));
  });
  it("carport, shed and granny flat say it too; a name that already says it does not say it twice", () => {
    for (const [slot, name] of [["carport", "carport"], ["shed", "shed"], ["granny_flat", "granny flat"]]) {
      const t = text(HOUSE, "garage_carport_sheds", { structures: { [slot]: { present: "yes", attachment: "attached_to_house", position: "rear" } } });
      assert.ok(t.includes(`There is a ${name} attached to the house at the rear`), t);
    }
    const typed = text(HOUSE, "garage_carport_sheds", { structures: { shed: { present: "yes", structureName: "Attached workshop", attachment: "attached_to_house", position: "rear" } } });
    assert.ok(typed.includes("There is an attached workshop to the house at the rear"), typed);
  });
  it("a text saved before prints the corrected sentence", () => {
    const saved = (line) => printedText({ ...inspectionOf("single_storey_house", ""), sections: [] }, section("garage_carport_sheds", line));
    assert.equal(saved("There is a garage to the house at the front, constructed of brick."), "There is a garage attached to the house at the front, constructed of brick.");
    assert.equal(saved("There is a carport to the house, and is generally in fair state of repair."), "There is a carport attached to the house, and is generally in fair state of repair.");
    assert.equal(saved("There is a lean-to to the house at the rear."), "There is a lean-to attached to the house at the rear.");
    for (const as of [
      "There is a garage attached to the house at the front.",
      "There is an attached workshop to the house at the rear.",
      "There is a garage connected to the house by a walkway.",
      "There is a garage connected to the house at the rear.",
      "There is a shed located at the rear of the property.",
      "The path runs from the garage to the house.",
    ]) assert.equal(saved(as), as);
  });
});

describe("Internal: nothing is said above the rooms when nothing was found", () => {
  it("an ordinary inspection starts with the rooms", () => {
    const t = paras(text(HOUSE, "internal_areas", { ...NOTHING_FOUND, rooms: ROOMS }));
    assert.equal(t[0], "GROUND FLOOR");
    assert.ok(!t.join("\n").includes("general condition issues"));
    assert.ok(!/No (bouncy|sloping|binding)/.test(t.join("\n")));
  });
  it("what was found is still said", () => {
    const first = (a) => paras(text(HOUSE, "internal_areas", { ...NOTHING_FOUND, ...a, rooms: ROOMS }));
    assert.equal(first({ generalConditionComments: "fair" })[0], "There are other general condition issues in the internal areas, which are in fair condition.");
    assert.equal(first({ generalConditionComments: "poor" })[0], "There are other general condition issues in the internal areas, which are in poor condition.");
    assert.equal(first({ generalConditionCommentsOther: "carpet worn at the hallway" })[0], `${CONDITION} Carpet worn at the hallway.`);
    assert.equal(first({ slopingFloors: "yes", slopingFloorsWhere: "the hallway" })[0], "Sloping floors were observed at the hallway.");
    assert.equal(first({ bindingDoors: "no_access" })[0], "The doors could not be checked for binding as there was no access.");
    assert.equal(first({ renovationsInProgress: "yes", renovationsRooms: "Kitchen" })[0], "Renovations in progress to kitchen.");
    assert.match(first({ safetyAdvisories: "yes" })[0], /^A safety advisory was given to the owner/);
    assert.match(first({ movementObserved: "yes", movementWhere: "the study", bouncyFloors: undefined, slopingFloors: undefined, bindingDoors: undefined, bindingWindows: undefined })[0], /^Movement was observed in the internal areas, at the study\.$/);
  });
  it("a report type that borrows the House wording keeps its own", () => {
    for (const other of [{ inspectionType: "investigations", propertyType: "residential_house" }, { inspectionType: "pre_purchase", propertyType: "residential_house" }]) {
      const w = wordingFor(other);
      assert.equal(w.savedLines, undefined);
      assert.equal(printedHeading(w, { id: "x", key: "internal_areas", name: "Internal Areas" }), "Internal Areas");
      const fields = snapshot.find((t) => t.inspectionType === "dilapidation" && t.propertyType === "residential_house" && t.sectionKey === "internal_areas").fields;
      assert.equal(w.leadIn.compose(NOTHING_FOUND, fields), `${CONDITION}\n\n${MOVEMENT}`);
    }
  });
});

describe("Internal: a text saved before", () => {
  const SAVED = [CONDITION, MOVEMENT, "GROUND FLOOR", "ROOMHEAD::Kitchen", "Satisfactory and in typical condition.", "ROOMHEAD::Laundry", "It is in fair condition."].join("\n\n");
  it("prints without the two statements, and a single storey house without its floor heading", () => {
    const got = paras(printed(inspectionOf("single_storey_house", SAVED)));
    assert.deepEqual(got, ["ROOMHEAD::Kitchen", "Satisfactory and in typical condition.", "ROOMHEAD::Laundry", "It is in fair condition."]);
  });
  it("any other house keeps its floor heading", () => {
    for (const kind of ["double_storey_house", "multi_storey_house", "townhouse", "duplex", "", undefined]) {
      assert.equal(paras(printed(inspectionOf(kind, SAVED)))[0], "GROUND FLOOR", String(kind));
    }
  });
  it("a typed answer that says single storey counts", () => {
    assert.equal(paras(printed(inspectionOf("__other__:Single-storey unit", SAVED)))[0], "ROOMHEAD::Kitchen");
    assert.equal(paras(printed(inspectionOf("__other__:Single story home", SAVED)))[0], "ROOMHEAD::Kitchen");
    assert.equal(paras(printed(inspectionOf("__other__:Split level home", SAVED)))[0], "GROUND FLOOR");
  });
  it("a single storey house with a room on another floor keeps both headings", () => {
    for (const other of ["FIRST FLOOR", "BASEMENT", "MEZZANINE"]) {
      const got = paras(printed(inspectionOf("single_storey_house", `${SAVED}\n\n${other}\n\nROOMHEAD::Study\n\nIt is in fair condition.`)));
      assert.ok(got.includes("GROUND FLOOR") && got.includes(other), other);
    }
  });
  it("keeps what was found, and only takes out the sentences that say nothing was", () => {
    const got = (line) => paras(printed(inspectionOf("double_storey_house", `${line}\n\nGROUND FLOOR\n\nROOMHEAD::Kitchen`)))[0];
    for (const line of [
      "There are other general condition issues in the internal areas, which are in fair condition.",
      `${CONDITION} Carpet worn at the hallway.`,
      "Sloping floors were observed at the hallway.",
      "Movement was observed in the internal areas, at the study.",
      "Renovations in progress to kitchen.",
      "All doors were tried. No binding doors were observed.", // the reviewer's own words
    ]) assert.equal(got(line), line);
    assert.equal(
      got("No bouncy floors were observed. Sloping floors were observed at the hallway. No binding doors were observed. The windows could not be checked for binding as there was no access."),
      "Sloping floors were observed at the hallway. The windows could not be checked for binding as there was no access.",
    );
  });
  it("does not touch a room's own text", () => {
    const room = `ROOMHEAD::Kitchen\n\n${CONDITION}\n\nNo binding doors were observed.`;
    assert.equal(printed(inspectionOf("double_storey_house", `GROUND FLOOR\n\n${room}`)), `GROUND FLOOR\n\n${room}`);
  });
  it("the saved inspection is not changed, and one with nothing to change is the same object", () => {
    const i = inspectionOf("single_storey_house", SAVED);
    withoutRetiredSentences(i);
    assert.equal(i.sections[1].reportText, SAVED);
    const clean = inspectionOf("double_storey_house", "GROUND FLOOR\n\nROOMHEAD::Kitchen");
    assert.equal(withoutRetiredSentences(clean), clean);
  });
  it("no other report type is changed", () => {
    for (const [type, propertyType] of [["Dilapidation", "Commercial Properties"], ["Dilapidation", "Apartment"], ["Investigations", "Residential House"], ["Pre-Purchase", "Residential House"]]) {
      const i = inspectionOf("single_storey_house", SAVED, { type, propertyType });
      assert.equal(withoutRetiredSentences(i), i, `${type} ${propertyType}`);
    }
  });
  it("the text editor works on the sentences as printed, and keeps the fixed lines", () => {
    const i = inspectionOf("single_storey_house", SAVED);
    const s = i.sections[1];
    assert.deepEqual(linesForEditing(i, s).slice(0, 4), ["", "", "GROUND FLOOR", "ROOMHEAD::Kitchen"]);
    assert.deepEqual([...unprintedFixedLines(i, s)], ["GROUND FLOOR"]);
    const two = inspectionOf("double_storey_house", SAVED);
    assert.equal(unprintedFixedLines(two, two.sections[1]).size, 0);
  });
});

describe("Internal: the heading", () => {
  const wording = wordingFor(HOUSE);
  const s = section("internal_areas", "ROOMHEAD::Kitchen\n\nSatisfactory and in typical condition.");
  const draw = (props) => renderToStaticMarkup(h(ReportSection, { section: s, ...props }));
  it('prints no "Internal Areas" heading; the other sections keep theirs', () => {
    assert.equal(printedHeading(wording, s), "");
    assert.equal(printedHeading(wording, { id: "f", key: "fences", name: "Fences" }), "Fences");
    assert.ok(draw({}).includes("Internal Areas"), "the default is the section's name");
    assert.ok(!draw({ heading: "" }).includes("Internal Areas"));
    assert.ok(draw({ heading: "" }).includes("Kitchen"));
  });
  it("the photo archive link, where there is one, comes first and still names the section", () => {
    const html = draw({ heading: "", archiveUrl: "https://photos.example/x" });
    assert.ok(html.includes("Full photo archive for Internal Areas"));
    assert.ok(html.indexOf("Full photo archive") < html.indexOf("Kitchen"));
    const withHeading = draw({ archiveUrl: "https://photos.example/x" });
    assert.ok(withHeading.indexOf("Internal Areas") < withHeading.indexOf("Full photo archive"));
    assert.ok(withHeading.indexOf("Full photo archive") < withHeading.indexOf("Kitchen"));
  });
  it("a paragraph that is not printed keeps its place, so click-to-edit saves the right one", () => {
    const i = inspectionOf("single_storey_house", [CONDITION, MOVEMENT, "GROUND FLOOR", "ROOMHEAD::Kitchen", "It is in fair condition."].join("\n\n"));
    const lines = printedLines(i, i.sections[1]);
    assert.deepEqual(lines, ["", "", "", "ROOMHEAD::Kitchen", "It is in fair condition."]);
    const html = renderToStaticMarkup(h(ReportSection, { section: i.sections[1], heading: "", printLines: (l) => printedLines(i, i.sections[1], l) }));
    assert.ok(html.includes("It is in fair condition."));
    assert.ok(!html.includes("GROUND FLOOR") && !html.includes("general condition issues") && !html.includes("bouncy"));
  });
});
