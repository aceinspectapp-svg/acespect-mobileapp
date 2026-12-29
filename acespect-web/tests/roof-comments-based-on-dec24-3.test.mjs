// Manager feedback 24 Dec 2026, part 3, point 9: Dilapidation / Residential House's roof asks "Comments are based on" (three choices,
// align-manager-dec24-3-2026.ts) and the report prints one sentence from it (wording/dilapidation.residential_house.ts).
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { flattenSectionToDraft } = await server.ssrLoadModule("/src/web/templateFields.ts");
const { roofCommentsBasedOn } = await server.ssrLoadModule("/src/web/wording/dilapidation.residential_house.ts");

const snap = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const latest = (p, s) => snap.filter((t) => `${t.inspectionType}|${t.propertyType}|${t.sectionKey}` === `${p}|${s}`).sort((a, b) => b.version - a.version)[0];
const HOUSE = { inspectionType: "dilapidation", propertyType: "residential_house" };
const roof = latest("dilapidation|residential_house", "roof_chimneys");
const level = roof.fields.find((f) => f.key === "sections").itemFields;
const field = level.find((f) => f.key === "commentsBasedOn");
const [GROUND, LADDER, DRONE] = field.options.map((o) => o.value);
const text = (upper) => flattenSectionToDraft(roof.fields, { sections: { upper: { inScope: "yes", coveringType: ["tile"], condition: "fair", hasDefects: "no", ...upper }, lower: { inScope: "no" } } }, "roof_chimneys", HOUSE).reportText;
const SENTENCE = /Comments are based on [^.]*\./g;

describe("the roof's \"Comments are based on\" (Dilapidation / House)", () => {
  it("is asked on each roof, after the inspection status, with exactly the three choices, not required", () => {
    assert.deepEqual(field.options.map((o) => o.label), [
      "limited observations from ground level using camera zoom and monopod",
      "observations to sections that are visible through safe access via a ladder",
      "aerial photographs captured using a drone",
    ]);
    assert.equal(field.type, "chip-multiselect");
    assert.ok(!field.required && !field.allowOther);
    assert.deepEqual(field.gate, { fieldKey: "inScope", equals: "yes" });
    const order = [...level].sort((a, b) => a.order - b.order).map((f) => f.key);
    assert.equal(order[order.indexOf("inspectionStatus") + 1], "commentsBasedOn");
  });

  it("prints one sentence: 1, 2 and 3 choices, in the form's order whatever order they were picked in", () => {
    assert.match(text({ commentsBasedOn: [DRONE] }), /fair condition\. Comments are based on aerial photographs captured using a drone\.\n\nThe lower level roofing was not inspected\.$/);
    assert.deepEqual(text({ commentsBasedOn: [DRONE, GROUND] }).match(SENTENCE), [
      "Comments are based on limited observations from ground level using camera zoom and monopod and aerial photographs captured using a drone.",
    ]);
    assert.deepEqual(text({ commentsBasedOn: [DRONE, LADDER, GROUND] }).match(SENTENCE), [
      "Comments are based on limited observations from ground level using camera zoom and monopod, observations to sections that are visible through safe access via a ladder and aerial photographs captured using a drone.",
    ]);
  });

  it("prints nothing when none is chosen: the roof reads as before", () => {
    for (const none of [{}, { commentsBasedOn: [] }]) assert.equal(text(none), text({ commentsBasedOn: undefined }));
    assert.doesNotMatch(text({}), SENTENCE);
    assert.equal(roofCommentsBasedOn(level, {}), "");
  });

  it("is the roof's only \"Comments are based on\": the one from the inspection status is left out when it is answered", () => {
    const status = { inspectionStatus: ["limited_observations_from_ground_level_using_camera_zoom"] };
    assert.deepEqual(text(status).match(SENTENCE), ["Comments are based on limited observations from the ground only and using a camera zoom."]);
    assert.deepEqual(text({ ...status, commentsBasedOn: [LADDER] }).match(SENTENCE), ["Comments are based on observations to sections that are visible through safe access via a ladder."]);
  });

  it("goes with the chimney's paragraph too, as the status sentence did", () => {
    const t = text({ chimneyMaterial: ["brick"], chimneyCondition: "fair", commentsBasedOn: [DRONE] });
    assert.deepEqual(t.match(SENTENCE), ["Comments are based on aerial photographs captured using a drone.", "Comments are based on aerial photographs captured using a drone."]);
  });

  it("is only on Dilapidation / House", () => {
    const others = snap.filter((t) => !(t.inspectionType === HOUSE.inspectionType && t.propertyType === HOUSE.propertyType) && JSON.stringify(t.fields).includes('"commentsBasedOn"'));
    assert.deepEqual(others.map((t) => `${t.inspectionType}|${t.propertyType}|${t.sectionKey}`), []);
  });
});
