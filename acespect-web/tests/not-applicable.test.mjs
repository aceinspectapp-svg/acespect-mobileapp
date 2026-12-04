// Run with: npm test
// "Not applicable (N/A)" on presence questions (acespect-backend/src/scripts/align-not-applicable.ts): the forms offer Yes / No / N/A,
// an N/A item is left out of its section's text, and the report lists every N/A item in one sentence in the Scope of Inspection.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createServer({ root: webRoot, server: { middlewareMode: true }, logLevel: "error" });
after(() => server.close());
const { flattenSectionToDraft, isGateSatisfied } = await server.ssrLoadModule("/src/web/templateFields.ts");
const { NA_VALUE, hasNotApplicable, notApplicableSentence, withoutOutOfScope } = await server.ssrLoadModule("/src/web/notApplicable.ts");
const snap = JSON.parse(readFileSync(resolve(webRoot, "../acespect-backend/prisma/templates-snapshot.json"), "utf8"));
const tpl = (it, pt, sk) => snap.find((t) => t.inspectionType === it && t.propertyType === pt && t.sectionKey === sk);
const text = (t, answers) => flattenSectionToDraft(t.fields, answers, t.sectionKey, { inspectionType: t.inspectionType, propertyType: t.propertyType }).reportText;
const NA = NA_VALUE;

describe("the forms offer Yes / No / N/A on presence questions", () => {
  const offers = (it, pt, sk, path) => {
    let fields = tpl(it, pt, sk).fields;
    let f;
    for (const k of path.split(".")) {
      f = fields.find((x) => x.key === k);
      fields = f?.itemFields ?? [];
    }
    return (f?.options ?? []).map((o) => o.value);
  };
  it("a section's own question: Is there a pool or spa?", () => assert.deepEqual(offers("dilapidation", "residential_house", "pool_spa", "present"), ["yes", "no", NA]));
  it("each side: Is there a fence to this side?", () => assert.deepEqual(offers("dilapidation", "residential_house", "fences", "items.present"), ["yes", "no", NA]));
  it("each elevation gets its own question, first in the tab", () => {
    const sides = tpl("dilapidation", "residential_house", "elevations").fields.find((f) => f.key === "sides");
    assert.equal(sides.itemFields[0].key, "inScope");
    assert.deepEqual(sides.itemFields[0].options.map((o) => o.value), ["yes", "no", NA]);
    assert.ok(sides.itemFields.slice(1).every((f) => f.gate), "every other question in the tab opens on an answer");
  });
  it("the button reads just N/A, so Yes / No / N/A fit on one line", () => {
    const labels = snap.flatMap((t) => JSON.stringify(t.fields).match(/"label":"[^"]*","value":"not_applicable_scope"|"value":"not_applicable_scope","label":"[^"]*"/g) ?? []);
    assert.ok(labels.length > 50);
    assert.ok(labels.every((l) => l.includes('"label":"N/A"')), labels.find((l) => !l.includes('"label":"N/A"')));
  });
  it("Dilapidation / Apartment keeps its Not inspected answer and adds N/A", () => assert.deepEqual(offers("dilapidation", "apartment", "fences", "items.present"), ["yes", "no", "not_inspected", NA]));
  it("observations are left alone: Is there visible significant damage?", () => {
    const g = tpl("dilapidation", "apartment", "garage_carport_sheds").fields.find((f) => f.key === "structures");
    assert.ok(!g.itemFields.find((f) => f.key === "significantDamage").options?.some((o) => o.value === NA));
  });
  it("Construction Stage forms are unchanged (their rows have their own N/A)", () => {
    assert.ok(!JSON.stringify(snap.filter((t) => t.inspectionType === "construction_stage")).includes(NA));
  });
});

describe("an N/A item is left out of the section text", () => {
  it("a whole section: the pool / spa prints nothing", () => {
    assert.equal(text(tpl("dilapidation", "residential_house", "pool_spa"), { present: NA }), "");
    assert.equal(text(tpl("pre_purchase", "residential_house", "pool_spa"), { present: NA }), "");
  });
  it("No still says there is none (it is not the same as N/A)", () => {
    assert.match(text(tpl("dilapidation", "residential_house", "driveway"), { present: "no" }), /no driveway/i);
    assert.equal(text(tpl("dilapidation", "residential_house", "driveway"), { present: NA }), "");
  });
  it("one side: the left fence is not mentioned, the front still is", () => {
    const t = tpl("dilapidation", "residential_house", "fences");
    const out = text(t, { items: { front: { present: "yes", material: ["timber_palings"], condition: "fair" }, left: { present: NA }, rear: { present: "no" }, right: { present: "no" } } });
    assert.ok(!/left/i.test(out), out);
    assert.match(out, /front/i);
  });
  it("Pre-Purchase / Commercial (a report type that writes the section itself) leaves an N/A elevation out", () => {
    const t = tpl("pre_purchase", "commercial_properties", "elevations");
    const side = { available: "yes", notes: "Cracked render near the downpipe" };
    const out = text(t, { sides: { front: side, left: { ...side, available: NA } } });
    assert.match(out, /front elevation/i);
    assert.ok(!/left elevation/i.test(out), out);
  });
  it("withoutOutOfScope empties a tab and drops a list item", () => {
    assert.deepEqual(withoutOutOfScope({ sides: { left: { inScope: NA, notes: "x" }, front: { inScope: "yes" } }, items: [{ available: NA }, { available: "yes" }] }), {
      sides: { left: {}, front: { inScope: "yes" } },
      items: [{ available: "yes" }],
    });
  });
});

describe("the report lists every N/A item in one sentence", () => {
  it("none: no sentence", () => assert.equal(notApplicableSentence([{ name: "Fences", answers: { items: { left: { present: "no" } } } }]), ""));
  it("one item", () => assert.equal(notApplicableSentence([{ name: "Pool / Spa", answers: { present: NA } }]), "Pool / Spa was not applicable to this inspection due to the inspection limitations."));
  it("several sections and sides, in report order", () => {
    const sentence = notApplicableSentence([
      { name: "Elevations", answers: { sides: { front: { inScope: "yes" }, left: { inScope: NA }, rear: { inScope: NA } } } },
      { name: "Pool / Spa", answers: { present: NA } },
      { name: "Internal Areas", answers: { rooms: { kitchen: { present: "yes" }, study: { roomName: "Home office", present: NA } } } },
    ]);
    assert.equal(sentence, "The following were not applicable to this inspection due to the inspection limitations: Elevations (Left and Rear), Pool / Spa and Internal Areas (Home office).");
  });
});

describe("a question shown only on some tabs also hides when the tab is N/A (gate.also)", () => {
  const sides = tpl("dilapidation", "residential_house", "elevations").fields.find((f) => f.key === "sides");
  const partyWall = sides.itemFields.find((f) => f.key === "partyWall");
  it("the form gives Party wall a second condition on the tab question", () => assert.deepEqual(partyWall.gate.also, { fieldKey: "inScope", equals: "yes" }));
  it("Left, inspected: shown; Left, N/A: hidden; Front, inspected: hidden", () => {
    assert.equal(isGateSatisfied(partyWall, { __instanceKey: "left", inScope: "yes" }), true);
    assert.equal(isGateSatisfied(partyWall, { __instanceKey: "left", inScope: NA }), false);
    assert.equal(isGateSatisfied(partyWall, { __instanceKey: "front", inScope: "yes" }), false);
  });
});

describe("a section from the phone that is all N/A", () => {
  it("replaces the phone's raw list with no text (the report lists it in the Scope instead)", () => {
    const answers = { sides: { front: { inScope: NA }, left: { inScope: NA }, rear: { inScope: NA }, right: { inScope: NA } } };
    assert.equal(hasNotApplicable(answers), true);
    assert.equal(hasNotApplicable({ sides: { front: { inScope: "yes" } } }), false);
    assert.equal(text(tpl("dilapidation", "residential_house", "elevations"), answers), "");
    assert.equal(notApplicableSentence([{ name: "Elevations", answers }]), "Elevations (Front, Left, Rear and Right) was not applicable to this inspection due to the inspection limitations.");
  });
});
