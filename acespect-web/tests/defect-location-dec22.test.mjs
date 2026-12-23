// Run with: npm test
// Client feedback, Dec 22 2026, point 4: in Dilapidation House, Commercial, Apartment and Public Assets a defect's Location is chosen from
// the inspection's sections and areas, starting at the one the defect is logged in, with "Other (type your own)" (areaChoices.ts; the
// template marks it `areaPicker`, acespect-backend align-dilap-feedback-dec22-2026.ts). The answer is still words: old typed locations
// print as they are. Construction and PPI House keep free text. The phone apps use the same file.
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
const { OTHER_LOCATION, areaChoices, areaName, choiceOf, firstLocation, locationValue, placeName } = await server.ssrLoadModule("/src/web/areaChoices.ts");
const { AreaContext, SectionFieldEditor } = await server.ssrLoadModule("/src/web/components/SectionFieldEditor.tsx");

const snap = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const form = (inspectionType, propertyType, sectionKey) => snap.filter((t) => t.inspectionType === inspectionType && t.propertyType === propertyType && t.sectionKey === sectionKey).sort((a, b) => b.version - a.version)[0];
const HOUSE = ["Job Information", "Description & Overview", "Driveway", "Paving & Paths", "Fences", "Retaining Walls", "Garage / Carport / Sheds", "Pool / Spa", "Elevations (Front/Left/Rear/Right)", "Roof Covering & Chimneys", "Internal Areas", "Notes / Post Project / Defects", "Report Summary & Sign-Off"];

describe("the choices", () => {
  it("the place the inspector is in first, then its section's other areas, then the other sections; not Job Information, Description, Notes or Sign-Off", () => {
    const sides = ["Front", "Left", "Rear", "Right"];
    assert.deepEqual(areaChoices({ section: "Elevations (Front/Left/Rear/Right)", sections: HOUSE, area: "Rear", areas: sides }), [
      "Rear elevation", "Elevations", "Front elevation", "Left elevation", "Right elevation",
      "Driveway", "Paving & Paths", "Fences", "Retaining Walls", "Garage / Carport / Sheds", "Pool / Spa", "Roof Covering & Chimneys", "Internal Areas",
    ]);
    assert.deepEqual(areaChoices({ section: "Driveway", sections: HOUSE }).slice(0, 2), ["Driveway", "Paving & Paths"]);
    assert.deepEqual(areaChoices({ section: "Internal Areas", sections: HOUSE, area: "Kitchen", areas: ["Kitchen", "Bedroom 2"] }).slice(0, 4), ["Kitchen", "Internal Areas", "Bedroom 2", "Driveway"]);
  });
  it("an area named by where it is goes with its section; a room or structure keeps its own name", () => {
    assert.equal(areaName("Fences", "Rear"), "Rear fence");
    assert.equal(areaName("Retaining Walls", "left"), "Left retaining wall");
    assert.equal(areaName("Roof Covering & Chimneys", "Upper"), "Upper roof covering");
    assert.equal(areaName("Garage / Carport / Sheds", "Carport"), "Carport");
    assert.equal(placeName("Internal (rooms by floor)"), "Internal");
  });
  it("is saved as a sentence reads it, and found again whatever its case; typed words are the inspector's own", () => {
    assert.equal(locationValue("Rear elevation"), "rear elevation");
    assert.equal(locationValue("NBN pit"), "NBN pit");
    assert.equal(locationValue("Paving & Paths"), "paving & paths");
    assert.equal(locationValue("Bedroom 2"), "bedroom 2");
    const choices = ["Rear elevation", "Driveway"];
    assert.equal(choiceOf("rear elevation", choices), "Rear elevation");
    assert.equal(choiceOf("Driveway", choices), "Driveway");
    assert.equal(choiceOf("near the tap", choices), null);
    assert.equal(choiceOf("", choices), null);
  });
  it("a new defect starts at the place the inspector is in; a list without the picker starts empty", () => {
    const list = form("dilapidation", "residential_house", "elevations").fields.find((f) => f.key === "sides").itemFields.find((f) => f.key === "damages");
    assert.deepEqual(firstLocation(list.itemFields, { section: "Elevations (Front/Left/Rear/Right)", sections: HOUSE, area: "Left", areas: ["Front", "Left"] }), { location: "left elevation" });
    assert.equal(firstLocation(list.itemFields, null), undefined);
    assert.equal(firstLocation([{ key: "location", type: "text" }], { section: "Driveway", sections: HOUSE }), undefined);
  });
});

describe("the website form", () => {
  const elevations = form("dilapidation", "residential_house", "elevations");
  const side = elevations.fields.find((f) => f.key === "sides");
  const list = side.itemFields.find((f) => f.key === "damages");
  const place = { section: "Elevations (Front/Left/Rear/Right)", sections: HOUSE };
  const html = (location, where = place) => {
    const answers = { sides: { front: { inScope: "yes", condition: "fair", hasDefects: "yes", damages: [{ location, notes: "x" }] } } };
    const editor = createElement(SectionFieldEditor, { fields: elevations.fields, scope: answers, onChange() {}, readOnly: false });
    return renderToStaticMarkup(where ? createElement(AreaContext.Provider, { value: where }, editor) : editor);
  };
  it("shows the choices for the side the defect is on, with the saved one chosen", () => {
    const h = html("front elevation");
    assert.match(h, /<select[^>]*aria-label="Location"/);
    assert.match(h, /<option value="Front elevation" selected="">Front elevation<\/option>/);
    assert.ok(h.includes(`<option value="${OTHER_LOCATION}">`));
    assert.ok(!h.includes("(your own words)"));
  });
  it("an older defect's typed location shows as Other, its words kept", () => {
    const h = html("near the garden tap");
    assert.match(h, new RegExp(`<option value="${OTHER_LOCATION.replace(/[()]/g, "\\$&")}" selected="">`));
    assert.match(h, /aria-label="Location \(your own words\)"[^>]*value="near the garden tap"/);
  });
  it("without a page that says where the form is, Location is a text box as before", () => {
    const h = html("near the garden tap", null);
    assert.ok(!/<select[^>]*aria-label="Location"/.test(h));
    assert.match(h, /value="near the garden tap"/);
  });
  it("Location is still required", () => {
    assert.equal(list.itemFields.find((f) => f.key === "location").required, true);
  });
});

describe("the report", () => {
  const driveway = form("dilapidation", "residential_house", "driveway");
  const text = (location) => web.flattenSectionToDraft(driveway.fields, { present: "yes", locatedAt: driveway.fields.find((f) => f.key === "locatedAt").options[0].value, material: driveway.fields.find((f) => f.key === "material").options[0].value, condition: "fair", hasDefects: "yes", damages: [{ location, damageType: "impact_damage", notes: "Seen near the gate" }] }, "driveway", { inspectionType: "dilapidation", propertyType: "residential_house" }).reportText;
  it("a chosen place prints as words, and an old typed location prints exactly as before", () => {
    assert.match(text("driveway"), /At the driveway, there is/);
    assert.match(text("front corner of the slab"), /At the front corner of the slab, there is/);
  });
});

describe("only the four Dilapidation report types", () => {
  it("Construction and Pre-Purchase (PPI House among them) keep a typed location", () => {
    const others = snap.filter((t) => t.inspectionType !== "dilapidation" || !["residential_house", "commercial_properties", "apartment", "public_assets"].includes(t.propertyType));
    assert.ok(!JSON.stringify(others.map((t) => t.fields)).includes("areaPicker"));
  });
  it("the website and both phone apps share the same choices file", () => {
    const own = readFileSync(resolve(webRoot, "src/web/areaChoices.ts"), "utf8");
    for (const app of ["acespect-mobile", "acespect-ios"]) assert.equal(readFileSync(resolve(webRoot, `../${app}/src/utils/areaChoices.ts`), "utf8"), own, app);
    assert.equal(readFileSync(resolve(webRoot, "../acespect-ios/src/components/inspection/fieldRenderers/areaPlace.tsx"), "utf8"), readFileSync(resolve(webRoot, "../acespect-mobile/src/components/inspection/fieldRenderers/areaPlace.tsx"), "utf8"));
  });
});
