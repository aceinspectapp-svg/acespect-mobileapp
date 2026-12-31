// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { asksWithRemark, looksLikePhoneWording } = await server.ssrLoadModule("/src/web/phoneWording.ts");

describe("looksLikePhoneWording: tells the phone's raw report text from composed sentences", () => {
  it("recognises the phone's 'Question?: answer' pairs", () => {
    assert.equal(looksLikePhoneWording("Garage: Present on site?: yes. Position: right."), true);
  });
  it("recognises stored option names (words joined by underscores)", () => {
    assert.equal(looksLikePhoneWording("Walls: fibre_cement. Condition: satisfactory_with_typical_wear_and_tear."), true);
  });
  it("leaves composed sentences alone, including ones a reviewer wrote", () => {
    assert.equal(looksLikePhoneWording("There is a garage located at the right of the property, constructed of fibre cement."), false);
    assert.equal(looksLikePhoneWording("At the front edge there is bulging to the slab. Please refer to Photograph 3."), false);
    assert.equal(looksLikePhoneWording(""), false);
    assert.equal(looksLikePhoneWording(undefined), false);
  });
  it("a question with a remark after it is asked for on its own", () => {
    assert.equal(asksWithRemark("Any safety matters? (be conservative, e.g. a loose brick): loose paver at the bus stop."), true);
    for (const typed of ["Loose paver at the bus stop (near No. 9): a trip hazard.", "Is it safe? The owner asked (twice): yes.", "", undefined]) assert.equal(asksWithRemark(typed), false, typed);
  });
});
