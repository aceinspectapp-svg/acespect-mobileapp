// December 2026 form changes, round 2 (acespect-backend/src/scripts/align-dilap-form-dec2026-2.ts):
//   - Internal Areas' movement question is four questions; each answer has its own sentence (Dilapidation House and Commercial), and an
//     inspection that answered the old single question prints exactly as before.
//   - "No visible significant damage" on the element questions has its own sentence.
//   - Questions were put in order on the form; the report reads them in their old order, so not a word moves.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";
import { inspectionFor, PROFILES } from "./fixtures/item-photos-inspection.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { flattenSectionToDraft } = await server.ssrLoadModule("/src/web/templateFields.ts");
const snapshot = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const PRE = JSON.parse(readFileSync(resolve(webRoot, "tests/fixtures/templates-pre-dec2026-2.json"), "utf8")).sections;
const HOUSE = { inspectionType: "dilapidation", propertyType: "residential_house" };
const COMMERCIAL = { inspectionType: "dilapidation", propertyType: "commercial_properties" };
const fieldsOf = (p, key) => snapshot.find((t) => t.inspectionType === p.inspectionType && t.propertyType === p.propertyType && t.sectionKey === key).fields;
const text = (p, key, answers) => flattenSectionToDraft(fieldsOf(p, key), answers, key, p).reportText;
const paras = (t) => t.split("\n\n");

const WORDING = {
  bouncyFloors: {
    yes: "Bouncy floors were observed at the rear bedroom.",
    yesNoWhere: "Bouncy floors were observed.",
    no: "No bouncy floors were observed.",
    no_access: "The floors could not be checked for bounce as there was no access.",
    not_in_scope: "Checking the floors for bounce was not within the scope of this inspection.",
    other: "Bouncy floors: some give near the stairs.",
  },
  slopingFloors: {
    yes: "Sloping floors were observed at the rear bedroom.",
    yesNoWhere: "Sloping floors were observed.",
    no: "No sloping floors were observed.",
    no_access: "The floors could not be checked for slope as there was no access.",
    not_in_scope: "Checking the floors for slope was not within the scope of this inspection.",
    other: "Sloping floors: some give near the stairs.",
  },
  bindingDoors: {
    yes: "Binding doors were observed at the rear bedroom.",
    yesNoWhere: "Binding doors were observed.",
    no: "No binding doors were observed.",
    no_access: "The doors could not be checked for binding as there was no access.",
    not_in_scope: "Checking the doors for binding was not within the scope of this inspection.",
    other: "Binding doors: some give near the stairs.",
  },
  bindingWindows: {
    yes: "Binding windows were observed at the rear bedroom.",
    yesNoWhere: "Binding windows were observed.",
    no: "No binding windows were observed.",
    no_access: "The windows could not be checked for binding as there was no access.",
    not_in_scope: "Checking the windows for binding was not within the scope of this inspection.",
    other: "Binding windows: some give near the stairs.",
  },
};
const answerOf = (case_) =>
  case_ === "yes" ? ["yes", "The rear bedroom."] : case_ === "yesNoWhere" ? ["yes", ""] : case_ === "other" ? ["__other__:Some give near the stairs", ""] : [case_, ""];

describe("Internal Areas: the four movement questions", () => {
  for (const [p, prefix] of [[HOUSE, ""], [COMMERCIAL, "gen_"]]) {
    for (const [q, sentences] of Object.entries(WORDING)) {
      it(`${p.propertyType}: ${q} -- one sentence for each answer`, () => {
        for (const [case_, want] of Object.entries(sentences)) {
          const [value, where] = answerOf(case_);
          const t = text(p, "internal_areas", { [`${prefix}${q}`]: value, [`${prefix}${q}Where`]: where });
          // Dilapidation House no longer says that nothing was found (Dec 24 2026, tests/house-internal-and-garage-lines.test.mjs).
          if (p === HOUSE && case_ === "no") assert.ok(!t.includes(want), t);
          else assert.ok(paras(t).includes(want), `${case_}: ${JSON.stringify(t)}`);
        }
      });
    }
    it(`${p.propertyType}: all four together, in order, as one paragraph where the movement sentence always was`, () => {
      const a = {
        [`${prefix}roomsNotAccessed`]: "the attic",
        [`${prefix}bouncyFloors`]: "yes", [`${prefix}bouncyFloorsWhere`]: "the hallway",
        [`${prefix}slopingFloors`]: "no",
        [`${prefix}bindingDoors`]: "no_access",
        [`${prefix}bindingWindows`]: "not_in_scope",
      };
      const t = paras(text(p, "internal_areas", a));
      const at = t.indexOf(`Bouncy floors were observed at the hallway. ${p === HOUSE ? "" : "No sloping floors were observed. "}The doors could not be checked for binding as there was no access. Checking the windows for binding was not within the scope of this inspection.`);
      assert.ok(at > 0, JSON.stringify(t));
      assert.equal(t[at - 1], "No access granted to the attic.");
      assert.doesNotMatch(t.join("\n"), /Movement was observed/);
    });
    it(`${p.propertyType}: unanswered, or "Other" with nothing typed, says nothing`, () => {
      assert.doesNotMatch(text(p, "internal_areas", { [`${prefix}roomsNotAccessed`]: "the attic" }), /floors|doors|windows|Movement/);
      assert.doesNotMatch(text(p, "internal_areas", { [`${prefix}bouncyFloors`]: "other" }), /Bouncy/);
    });
    it(`${p.propertyType}: an inspection that answered the old single question prints exactly as before`, () => {
      const where = p === HOUSE ? "The kitchen" : "the warehouse floor";
      const old = { [`${prefix}movementObserved`]: "yes", [`${prefix}movementWhere`]: where };
      const want = p === HOUSE ? "Movement was observed in the internal areas, at the kitchen." : "Movement was observed in the internal areas, at the warehouse floor.";
      assert.ok(paras(text(p, "internal_areas", old)).includes(want));
      assert.doesNotMatch(text(p, "internal_areas", { [`${prefix}movementObserved`]: "no" }), /Movement|floors were/);
    });
  }
});

describe('"No visible significant damage" on the element questions', () => {
  const NV = "no_visible_significant_damage";
  it("Dilapidation House garage: cladding, windows / doors, eaves, downpipes / gutters -- one sentence for all four (Dec 24 2026)", () => {
    const t = text(HOUSE, "garage_carport_sheds", { structures: { garage: { present: "yes", walls: ["brick"], cladding: [NV], windowsDoors: [NV], eaves: [NV], downpipesGutters: [NV] } } });
    assert.match(t, /There are no visible significant damages or gaps to cladding, windows\/doors, eaves, downpipes and gutters\./);
    assert.doesNotMatch(t, /There is no visible significant damage to the/);
  });
  it("Dilapidation House elevations: downpipes / gutters", () => {
    const t = text(HOUSE, "elevations", { sides: { front: { inScope: "yes", downpipesGutters: [NV] } } });
    assert.match(t, /There is no visible significant damage to the downpipes and gutters\./);
  });
  it("Dilapidation Commercial elevations and garage: cladding, windows / doors, downpipes / gutters (the garage as one sentence)", () => {
    const e = text(COMMERCIAL, "elevations", { sides: { front: { inScope: "yes", cladding: [NV], windowsDoors: [NV], downpipesGutters: [NV] } } });
    const g = text(COMMERCIAL, "garage_carport_sheds", { structures: { garage: { present: "yes", walls: ["brick"], cladding: [NV], windowsDoors: [NV], downpipesGutters: [NV] } } });
    for (const s of ["cladding", "windows and doors", "downpipes and gutters"]) assert.match(e, new RegExp(`There is no visible significant damage to the ${s}\\.`));
    // The garage's three, all with no damage: one sentence (Dec 24 2026).
    assert.match(g, /There are no visible significant damages or gaps to cladding, windows\/doors, downpipes and gutters\./);
  });
  it("is the first answer, and exclusive, wherever it was added", () => {
    const where = [[HOUSE, "garage_carport_sheds", "structures", ["cladding", "windowsDoors", "eaves", "downpipesGutters"]], [HOUSE, "elevations", "sides", ["downpipesGutters"]],
      [COMMERCIAL, "garage_carport_sheds", "structures", ["cladding", "windowsDoors", "downpipesGutters"]], [COMMERCIAL, "elevations", "sides", ["cladding", "windowsDoors", "downpipesGutters"]]];
    for (const [p, s, g, keys] of where) for (const k of keys) {
      const f = fieldsOf(p, s).find((x) => x.key === g).itemFields.find((x) => x.key === k);
      assert.deepEqual(f.options[0], { label: "No visible significant damage", value: NV, exclusive: true }, `${p.propertyType} ${s}.${k}`);
    }
  });
});

describe("the form's new order does not move a word of the report", () => {
  for (const p of PROFILES) {
    const name = `${p.inspectionType}|${p.propertyType}`;
    it(`${name}: every changed section composes the same from the old form and the new one`, () => {
      for (const s of inspectionFor(p)) {
        const pre = PRE[`${name}|${s.key}`];
        if (!pre) continue;
        assert.equal(flattenSectionToDraft(s.fields, s.answers, s.key, p).reportText, flattenSectionToDraft(pre.fields, s.answers, s.key, p).reportText, `${name} ${s.key}`);
      }
    });
  }
  it("Dilapidation House Internal Areas lists the rooms first on the form; Commercial keeps its order", () => {
    assert.equal([...fieldsOf(HOUSE, "internal_areas")].sort((a, b) => a.order - b.order)[0].key, "rooms");
    assert.equal([...fieldsOf(COMMERCIAL, "internal_areas")].sort((a, b) => a.order - b.order)[0].key, "gen_renovationsInProgress");
  });
});
