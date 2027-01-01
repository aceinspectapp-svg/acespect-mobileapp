// Run with: npm test
// Post-dilapidation report wording (src/web/postdilap/wording.ts), as the office's three templates of Nov 2026 set it out and as the
// office fills them in: the original's observations with their photo numbers removed, then the update in bold with new photo numbers.
// The printed page is in post-dilap-report.test.mjs.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot, server: { fs: { strict: false } }, esbuild: { tsconfigRaw: '{"compilerOptions":{}}' } });
after(() => server.close());
const w = await server.ssrLoadModule("/src/web/postdilap/wording.ts");

const para = (id, kind, text, over = {}) => ({ id, kind, text, photoRefs: [], photos: [], ...over });
const section = {
  id: "s1", group: "EXTERNAL", title: "Fences", notInspected: false, pages: [3],
  photos: [{ id: "o0", url: "/o0", page: 3 }],
  paragraphs: [
    para("p1", "overview", "The left-hand fence is constructed of metal sheets and is in satisfactory condition. Please refer to Photographs 0353, 0355 and 0356.", { photos: [{ id: "o1", url: "/o1", page: 3 }] }),
    para("p2", "item", "At the second panel, there is a crack approximately 1 millimetre wide. Please refer to Photograph 0432."),
    para("p3", "not_inspected", "The rear fence could not be inspected."),
  ],
};
/** The bold text of each paragraph. */
const updates = (s, answers, opts) => w.sectionModel(s, { baselineSectionId: s.id, ...answers }, opts).paragraphs.map((p) => p.now);

describe("post-dilapidation wording", () => {
  it("takes the photo numbers out of the original, and the reference that says nothing without them", () => {
    assert.equal(w.withoutPhotoNumbers("In poor condition. Please refer to Photographs 0354 to 0391, 0471 and 0534 to 0537."), "In poor condition. Please refer to Photographs.");
    assert.equal(w.withoutPhotoNumbers("A crack. Please refer to Photograph 0432."), "A crack. Please refer to Photograph.");
    for (const [text, printed] of [
      ["In poor condition. Please refer to Photographs 0354 to 0391, 0471 and 0534 to 0537.", "In poor condition."],
      ["In fair condition. Refer to Photographs 0001 to 0020.", "In fair condition."], // the Public Assets template leaves "Please" out
      ["There is a crack, please refer to Photograph 0432.", "There is a crack."],
      ["Cracks (refer to Photographs 1\u20134) to the wall.", "Cracks to the wall."],
      ["No reference here.", "No reference here."],
      ["The owner will refer to photographs of 2019.", "The owner will refer to photographs of 2019."],
    ]) assert.equal(w.withoutPhotoReferences(text), printed);
  });

  it("says in a few words what was recorded, for the inspector's own list", () => {
    const p = (...said) => ({ paragraphs: Object.fromEntries(said.map((status, i) => [`p${i}`, { status }])) });
    for (const [answers, words] of [
      [undefined, ""],
      [p("no_change", "no_change"), "No visible significant change"],
      [{ ...p("no_change", "changed", "repaired", "changed"), newObservations: [{ id: "n1" }] }, "2 changed \u00b7 1 repaired \u00b7 1 new defect"],
      [{ ...p("not_accessible"), newObservations: [{ id: "n1" }, { id: "n2" }] }, "1 not accessible \u00b7 2 new defects"],
      [{ ...p("no_change"), newObservations: [{ id: "n1" }] }, "1 new defect"],
      [{ form: 2, scope: "different", limitations: "yes" }, "Different scope \u00b7 limitations"],
      [{ form: 2, scope: "same", limitations: "no" }, "Same scope"],
    ]) assert.equal(w.recordedInWords(answers), words);
  });

  it("uses the template's update wording", () => {
    for (const [answer, words] of [
      [{ status: "no_change" }, "No visible significant change."],
      [{ status: "no_change", note: "sections were obscured by stored goods" }, "No visible significant change. Sections were obscured by stored goods."],
      [{ status: "changed", note: "the crack has widened to 2 millimetres" }, "The crack has widened to 2 millimetres."],
      [{ status: "repaired" }, "Repaired."],
      [{ status: "repaired", note: "the pane was replaced" }, "Repaired. The pane was replaced."],
      [{ status: "repaired", note: "the pane has been repaired" }, "The pane has been repaired."],
      [{ status: "removed" }, "Removed."],
      [{ status: "removed", note: "temporary fencing removed, no fence currently installed" }, "Temporary fencing removed, no fence currently installed."],
      [{ status: "not_accessible" }, "Not accessible at the time of this inspection."],
      [{ status: "not_accessible", note: "cabinet / space under stairs, not inspected" }, "Cabinet / space under stairs, not inspected."],
      [{ status: "inspected_now", note: "the rear fence is in fair condition" }, "The rear fence is in fair condition."],
      [undefined, "Not recorded at this inspection."],
    ]) assert.equal(w.generatedNow(answer), words);
    assert.deepEqual([1, 2, 9, 10].map(w.exceptForItems), ["one item", "two items", "nine items", "10 items"].map((n) => `No visible significant change except for ${n}.`));
  });

  it("lets the reviewer's wording replace the generated update", () => {
    const wording = "No visible significant change except for one item.";
    assert.equal(updates(section, { paragraphs: { p1: { status: "no_change", wording } } })[0], wording);
  });

  it("builds a section: original text, bold update, photos in print order", () => {
    const m = w.sectionModel(section, {
      baselineSectionId: "s1",
      obscuredBy: "stored goods",
      sectionPhotos: ["/n0"],
      paragraphs: { p1: { status: "no_change" }, p2: { status: "changed", note: "now 2 millimetres wide", photos: ["/n1", "/n2"], showOriginal: true }, p3: { status: "inspected_now", note: "in fair condition" } },
      newObservations: [{ id: "x", location: "Rear fence", defectType: "Crack", widthMm: 1.5, preExisting: "no", photos: ["/n3"], showOriginal: false }],
    });
    assert.deepEqual(m.paragraphs.map((p) => [p.original, p.now]), [
      // The count, and what was in the way, are part of the section's first update, as the office writes it.
      ["The left-hand fence is constructed of metal sheets and is in satisfactory condition.", "No visible significant change except for two items. Sections were obscured by stored goods."],
      ["At the second panel, there is a crack approximately 1 millimetre wide.", "Now 2 millimetres wide."],
      ["The rear fence could not be inspected.", "In fair condition."],
    ]);
    assert.equal(m.obscured, "", "said once");
    assert.deepEqual(m.allPhotos, ["/n0", "/n1", "/n2", "/n3"]);
    assert.equal(m.paragraphs[1].originalPhotos.length, 0, "p2 has no original photo to show");
    assert.equal(m.paragraphs[0].originalPhotos.length, 0, "switch off: no original photo");
    assert.equal(m.observations[0].text, "At the rear fence there is a crack approximately 1.5 millimetres wide.");
    assert.deepEqual(m.observations[0].originalPhotos, []);
  });

  it("counts the items only where one paragraph speaks for the whole section, and only what is not as it was", () => {
    const seen = (preExisting) => ({ id: preExisting, location: "Gate", defectType: "Crack", preExisting });
    const paragraphs = { p1: { status: "no_change" }, p2: { status: "repaired" }, p3: { status: "not_accessible" } };
    assert.equal(updates(section, { paragraphs, newObservations: [seen("no"), seen("yes")] })[0], "No visible significant change except for one item.", "not what was repaired, nor what the previous photos already show");
    assert.equal(updates(section, { paragraphs, newObservations: [seen("yes")] })[0], "No visible significant change.");
    const two = { ...section, paragraphs: [...section.paragraphs, para("p4", "overview", "The right-hand fence is in fair condition.")] };
    assert.deepEqual(updates(two, { paragraphs: { ...paragraphs, p4: { status: "no_change" } }, newObservations: [seen("no")] }).filter((t) => /change/.test(t)), ["No visible significant change.", "No visible significant change."]);
  });

  it("an update is about the words before the sentence that introduces the items", () => {
    const lead = "The most significant items are:";
    assert.deepEqual(w.introductionOf(`It is to 5 Smith St. and in fair condition. Cracks observed. ${lead}`), { words: "It is to 5 Smith St. and in fair condition. Cracks observed.", introduces: lead });
    assert.deepEqual(w.introductionOf(lead), { words: "", introduces: lead });
    // The words it goes by are those of the server's list, which tags the paragraphs by them.
    const read = (p) => readFileSync(resolve(webRoot, p), "utf8").replace(/\r\n/g, "\n");
    const listed = read("../acespect-backend/config/post-dilapidation-words.txt").split("[Introduces the items under it]\n")[1].split(/\n(?=[#[])/)[0].trim().split(/\n+/).sort();
    const own = /const INTRODUCTION = .*?\\b\(\?:([^)]*)\)\\b/.exec(read("src/web/postdilap/wording.ts"))[1].split("|").map((x) => x.replace("s?", "")).sort();
    assert.deepEqual(own, listed);
    for (const text of ["It is in fair condition.", "Outside no. 7 the items are:", "The left side:"]) assert.deepEqual(w.introductionOf(text), { words: text, introduces: "" });
    const paths = { ...section, paragraphs: [
      para("p1", "overview", `The footpath is in fair condition. ${lead} Refer to Photographs 1 to 4.`), para("p2", "item", "At no. 7 there is a crack."),
      para("p3", "overview", "There is a pit cover. It is in fair condition."),
    ] };
    const m = w.sectionModel(paths, { paragraphs: { p1: { status: "no_change" }, p2: { status: "changed", note: "now 9 mm wide" }, p3: { status: "no_change" } } });
    // It speaks for the items it introduces, though there is another general description.
    assert.deepEqual(m.paragraphs.map((p) => [p.original, p.now, p.introduces]), [
      ["The footpath is in fair condition.", "No visible significant change except for one item.", lead],
      ["At no. 7 there is a crack.", "Now 9 mm wide.", ""],
      ["There is a pit cover. It is in fair condition.", "No visible significant change.", ""],
    ]);
    assert.equal(w.sectionReportText(m).split("\n\n")[0], `The footpath is in fair condition. No visible significant change except for one item. ${lead}`);
  });

  it("leaves out photos the reviewer excluded", () => {
    const m = w.sectionModel(section, { baselineSectionId: "s1", paragraphs: { p1: { status: "changed", note: "x", photos: ["/n1?sig=1", "/n2"] } } }, { excluded: new Set(["/n1"]) });
    assert.deepEqual(m.paragraphs[0].newPhotos, ["/n2"]);
  });

  it("a line that is only printed asks for nothing and says nothing new", () => {
    const walk = para("w", "info", "The following observations commenced from the south end and proceeded north.");
    const lane = { ...section, group: "PART A: FRONTAGE TO PROJECT SITE", paragraphs: [walk, section.paragraphs[0]] };
    assert.deepEqual(updates(lane, { obscuredBy: "parked cars", paragraphs: { p1: { status: "no_change" } } }), ["", "No visible significant change. Sections were obscured by parked cars."]);
    assert.deepEqual(w.unanswered(lane, undefined), ["Paragraph 2 has no answer"]);
    assert.equal(w.onlyPrinted({ ...lane, photos: [], paragraphs: [walk] }), true);
    assert.equal(w.onlyPrinted({ ...lane, photos: [] }), false);
    assert.equal(w.onlyPrinted({ ...lane, photos: [], paragraphs: [] }), false, "a heading alone may still get a new observation");
  });

  it("the description says nothing more when nothing changed", () => {
    const original = { originalJobNo: "V1", originalDateText: null, sections: [], meta: { descriptionOverview: "The property is a house." } };
    const now = (answer, more) => w.modelFor(original, { id: "d", key: "pd_description", answers: { baselineSectionId: "description", paragraphs: { description: answer }, ...more } }).paragraphs[0].now;
    assert.equal(now({ status: "no_change" }), "");
    assert.equal(now({ status: "changed", note: "the house has been painted" }), "The house has been painted.");
    assert.equal(now(undefined), "Not recorded at this inspection.");
    // Its page asks about the scope and the limitations now: an answer given before says nothing, the words typed with it do.
    for (const [answer, printed] of [[undefined, ""], [{ status: "changed" }, ""], [{ status: "changed", note: "the house has been painted" }, "The house has been painted."], [{ wording: "The house has a new roof." }, "The house has a new roof."]]) {
      assert.equal(now(answer, { form: 2, scope: "same", limitations: "no" }), printed);
    }
  });
});

describe("a note as it was typed", () => {
  for (const [typed, printed] of [
    ["paving has sunk 20mm\nthe gate is new", "Paving has sunk 20mm. The gate is new."],
    ["the crack has widened. it runs to the kerb", "The crack has widened. It runs to the kerb."],
    ["same crack.\r\n\r\n- loose tile\n- broken tile\n", "Same crack. Loose tile. Broken tile."],
    ["paint is peeling\nand the gate leans", "Paint is peeling and the gate leans."], // one sentence over two lines
    ["the fence,\nthe gate,", "The fence, the gate."],
    ["moved approx. two mm. wide at the top... now stable", "Moved approx. two mm. wide at the top... now stable."],
    ["crack of 2 mm. and 300 mm. long. the gate leans", "Crack of 2 mm. and 300 mm. long. The gate leans."],
    ["damp? yes", "Damp? Yes."],
    ["Already a sentence.", "Already a sentence."],
    ["iPad photos only", "iPad photos only."],
    [" -\n. ", ""],
    [undefined, ""],
  ]) it(JSON.stringify(typed ?? "nothing"), () => assert.equal(w.typedSentences(typed), printed));

  it("prints like that wherever a note prints", () => {
    const note = "sunk 20mm\nthe gate is new";
    const now = (status) => w.generatedNow({ status, note });
    assert.equal(now("changed"), "Sunk 20mm. The gate is new.");
    assert.equal(now("inspected_now"), "Sunk 20mm. The gate is new.");
    assert.equal(now("no_change"), "No visible significant change. Sunk 20mm. The gate is new.");
    assert.equal(now("repaired"), "Repaired. Sunk 20mm. The gate is new.");
    assert.equal(now("not_accessible"), "Not accessible at the time of this inspection. Sunk 20mm. The gate is new.");
    assert.equal(updates(section, { paragraphs: { p1: { status: "changed", note, wording: "as the reviewer typed it" } } })[0], "as the reviewer typed it");
  });
});

describe("several comments on one paragraph", () => {
  const say = (status, note, ...moreNotes) => updates({ ...section, title: "Garage", paragraphs: [para("s1", "overview", "There is a shed with a gate.")] }, { paragraphs: { s1: { status, note, moreNotes } } })[0];
  it("each reads as it would alone, one after the other", () => {
    assert.equal(say("changed", "wider now", "the gate is new", " "), "Wider now. The gate is new.");
    assert.equal(say("changed", undefined, "the gate is new"), "The gate is new.");
    assert.equal(say("no_change", "", "the gate squeaks"), "No visible significant change. The gate squeaks.");
    assert.equal(say("removed", "the shed", "the ground was levelled"), "The shed has been removed. The ground was levelled.");
    assert.equal(say("repaired", "the gate", "painted"), "The gate has been repaired. Painted.");
    assert.equal(say("not_accessible", "a car was parked there", "the gate was locked"), "Not accessible at the time of this inspection. A car was parked there. The gate was locked.");
  });
});

describe("a new defect recorded with a paragraph", () => {
  const defect = (id, paragraphId, over = {}) => ({ id, paragraphId, location: "Gate", defectType: "Crack", preExisting: "no", photos: [`/${id}`], ...over });
  const answers = (over, newObservations) => ({ paragraphs: { p1: { status: "no_change" }, p2: { status: "changed", photos: ["/n"] }, p3: { status: "not_accessible" }, ...over }, newObservations });
  const outline = (m) => [...m.paragraphs.map((p) => [p.now, ...p.newItems.map((o) => o.observation.id)]), m.observations.map((o) => o.observation.id)];

  it("stands right after it, and is what has changed there: \"Changed\" needs no words of its own", () => {
    const m = w.sectionModel(section, answers({}, [defect("b", "p2"), defect("end"), defect("a", "p2"), defect("left", "a paragraph the office took out")]));
    assert.deepEqual(outline(m), [["No visible significant change except for four items."], ["", "b", "a"], ["Not accessible at the time of this inspection."], ["end", "left"]]);
    assert.deepEqual(m.allPhotos, ["/n", "/b", "/a", "/end", "/left"], "numbered as they print");
    assert.deepEqual(w.sectionReportText(m).split("\n\n").slice(1, 4), ["At the second panel, there is a crack approximately 1 millimetre wide.", "At the gate there is a crack.", "At the gate there is a crack."]);
    // With a comment as well, both: the item that changed, and the new one.
    assert.deepEqual(outline(w.sectionModel(section, answers({ p2: { status: "changed", note: "now 2 mm wide" } }, [defect("b", "p2")]))).slice(0, 2), [["No visible significant change except for two items."], ["Now 2 mm wide.", "b"]]);
    // One the previous photos already show is no change.
    assert.equal(outline(w.sectionModel(section, answers({}, [defect("b", "p2", { preExisting: "yes" })])))[0][0], "No visible significant change except for one item.", "the paragraph's own");
  });

  it("with a general paragraph: after the items under it; and the paragraph speaks for it", () => {
    const m = w.sectionModel(section, answers({ p1: { status: "changed" }, p2: { status: "no_change" } }, [defect("g", "p1"), defect("i", "p2")]));
    assert.deepEqual(outline(m).slice(0, 3), [["No visible significant change except for two items."], ["No visible significant change.", "i", "g"], ["Not accessible at the time of this inspection."]]);
    const two = { ...section, paragraphs: [...section.paragraphs, para("p4", "overview", "The right-hand fence is in fair condition.")] };
    assert.deepEqual(updates(two, answers({ p2: { status: "no_change" }, p4: { status: "no_change" } }, [defect("g", "p4"), defect("i", "p2")])).filter((t) => /change/.test(t)), ["No visible significant change.", "No visible significant change.", "No visible significant change except for one item."]);
  });
});

describe("new photos taken beside the original ones", () => {
  const photo = (id) => ({ id, url: `/${id}`, page: 3 });
  const s = { ...section, photos: [photo("s1"), photo("s2")], paragraphs: [para("p1", "overview", "The fence.", { photos: [photo("x"), photo("y"), photo("z")] })] };
  const after = { z: ["/z1"], gone: ["/g1"], x: ["/x1", "/x2"], y: [] };
  const first = (over, opts) => w.sectionModel(s, { paragraphs: { p1: { status: "changed", note: "n", showOriginal: true, ...over } } }, opts).paragraphs[0];
  it("print in the originals' order, then the ones whose original was taken out since, then the others", () => {
    assert.deepEqual(first({ after, photos: ["/o1"] }).newPhotos, ["/x1", "/x2", "/z1", "/g1", "/o1"]);
    const m = w.sectionModel(s, { after: { s2: ["/t1"] }, sectionPhotos: ["/t2"], paragraphs: { p1: { status: "no_change", after: { x: ["/x1"] } } } });
    assert.deepEqual([m.sectionPhotos, m.allPhotos], [["/t1", "/t2"], ["/t1", "/t2", "/x1"]]);
  });
  it("for comparison: the originals that were taken again, or all when none was", () => {
    const compared = (...a) => first(...a).originalPhotos.map((p) => p.id);
    assert.deepEqual(compared({ after }), ["x", "z"]);
    assert.deepEqual(compared({ after }, { excluded: new Set(["/z1"]) }), ["x"], "not one whose new photo is left out of the report");
    assert.deepEqual(compared({}), ["x", "y", "z"]);
    assert.deepEqual(compared({ after, showOriginal: false }), []);
  });
});

describe("what is in the way now", () => {
  for (const [a, printed] of [
    [{ obscuredNow: ["Vegetation"] }, "Sections were obscured by vegetation."],
    [{ obscuredNow: ["Parked car", "Vegetation", "other", "__other__:Sections were obscured by A skip."] }, "Sections were obscured by a parked car, vegetation and a skip."],
    [{ obscuredNow: ["Furniture", "other"] }, "Sections were obscured by furniture."],
    [{ obscuredNow: ["Equipment / machinery"] }, "Sections were obscured by equipment and machinery."], // two things, as the ordinary Commercial report has them
    [{ obscuredNow: ["Shelving", "Bench", "Equipment / machinery"] }, "Sections were obscured by shelving, a bench, equipment and machinery."],
    [{ obscuredNow: ["Not obscured"] }, ""],
    [{ obscuredNow: [] }, ""],
    [undefined, ""],
    [{ obscuredBy: "stored goods" }, "Sections were obscured by stored goods."], // typed on app 1.4.0
  ]) it(JSON.stringify(a ?? "no answer"), () => assert.equal(w.generatedObscured(a), printed));

  it("stands in the section's first update; what was in the way then stays in the original's own words", () => {
    const s = { ...section, paragraphs: [para("p1", "overview", "The fence is in fair condition. Sections were obscured by plants."), section.paragraphs[1]] };
    const m = w.sectionModel(s, { obscuredNow: ["Stored goods"], paragraphs: { p1: { status: "no_change" }, p2: { status: "no_change" } } });
    assert.deepEqual(m.paragraphs.map((p) => [p.original, p.now])[0], ["The fence is in fair condition. Sections were obscured by plants.", "No visible significant change. Sections were obscured by stored goods."]);
    assert.equal(m.paragraphs[1].now, "No visible significant change.");
  });

  it("the reviewer reads and corrects the same answer", () => {
    assert.deepEqual([{}, { obscuredNow: ["Not obscured"] }, { obscuredNow: ["Vegetation", "Parked car"] }, { obscuredNow: ["other", "__other__:a skip"] }, { obscuredBy: "stored goods" }].map(w.obscuredAnswer), [
      { state: "", by: "" }, { state: "no", by: "" }, { state: "yes", by: "vegetation and a parked car" }, { state: "yes", by: "a skip" }, { state: "yes", by: "stored goods" },
    ]);
    const old = { baselineSectionId: "s1", obscuredBy: "plants" };
    assert.deepEqual(w.withObscured(old, "yes", "a skip"), { baselineSectionId: "s1", obscuredBy: undefined, obscuredNow: ["other", "__other__:a skip"] });
    assert.deepEqual(["no", "", "yes"].map((state) => w.withObscured(old, state).obscuredNow), [["Not obscured"], undefined, ["other"]]);
  });
});

describe("the names of the original's sections", () => {
  const at = (title, over = {}) => ({ ...section, id: title, group: "INTERNAL", title, ...over });
  const FLOORS = { group: "WAREHOUSE AND PRODUCTION AREAS - FLOORS", band: "INTERNAL" };
  const below = { level: "Ground Floor", levelBelow: true };
  for (const [s, group, title, name] of [
    [at("Fences", { group: "EXTERNAL" }), "EXTERNAL", "Fences", "Fences"],
    [at("Kitchen", { level: "Ground Floor" }), "INTERNAL \u00b7 Ground Floor", "Kitchen", "Kitchen (Ground Floor)"],
    // Commercial: the floor stands under the area, and the same areas come twice.
    [at("Warehouse", { ...FLOORS, ...below }), FLOORS.group, "Warehouse (Ground Floor)", "Warehouse - floors (Ground Floor)"],
    [at("Office", { group: "OFFICES AND STAFF FACILITIES", band: "INTERNAL", ...below }), "OFFICES AND STAFF FACILITIES", "Office (Ground Floor)", "Office (Ground Floor)"],
    [at(FLOORS.group, FLOORS), FLOORS.group, FLOORS.group, FLOORS.group],
    [at("Notes", { group: "NOTES" }), "NOTES", "Notes", "Notes of the previous report"],
  ]) it(name, () => assert.deepEqual([w.groupOf(s), w.titleOf(s), w.originalSectionName(s)], [group, title, name]));

  it("the reviewer's list has them, also for what the phone sent under a shorter name; the rest of the inspection is as it was", () => {
    const rooms = [at("Bathroom", { id: "b0", level: "Ground Floor" }), at("Bathroom", { id: "b1", level: "First Floor" }), at("General photographs", { id: "g1", ...FLOORS, group: "WAREHOUSE" }), at("General photographs", { id: "g2", ...FLOORS, group: "OFFICES" })];
    const sent = { status: "submitted", sections: [{ id: "j", key: "job-info", name: "Job Information" }, ...rooms.map((s) => ({ id: `s-${s.id}`, key: `pd_${s.id}`, name: s.title })), { id: "c", key: "custom_1", name: "Shed" }] };
    const named = w.withOriginalNames(sent, { sections: rooms });
    assert.deepEqual(named.sections.map((s) => s.name), ["Job Information", "Bathroom (Ground Floor)", "Bathroom (First Floor)", "General photographs \u00b7 WAREHOUSE", "General photographs \u00b7 OFFICES", "Shed"]);
    assert.deepEqual({ ...named, sections: named.sections.map(({ name, ...s }) => s) }, { ...sent, sections: sent.sections.map(({ name, ...s }) => s) });
    assert.equal(sent.sections[1].name, "Bathroom");
  });
});

describe('a note that only names what was removed ("the garage")', () => {
  const shed = para("s1", "overview", "There is a shed with two roller doors. The left-hand fence has timber pickets and a gate.");
  const say = (status, note) => updates({ ...section, title: "Garage", paragraphs: [shed] }, { paragraphs: { s1: { status, note } } })[0];
  for (const [note, printed] of [
    ["The garage", "The garage has been removed."], // the section's own heading
    ["shed", "The shed has been removed."],
    ["2 pickets", "2 pickets have been removed."],
    ["one picket.", "One picket has been removed."],
    ["both roller doors", "Both roller doors have been removed."],
    ["old timber fence & gate", "The old timber fence and gate have been removed."],
    ["gate\nfence", "The gate and fence have been removed."],
    ["part of the fence", "Part of the fence has been removed."],
    ["section of fence", "A section of fence has been removed."],
    ["most of the pickets", "Most of the pickets have been removed."],
    ["the neighbour's shed", "The neighbour's shed has been removed."],
    // Anything else keeps the words as typed, after the answer.
    ["at the rear", "Removed. At the rear."],
    ["left side", "Removed. Left side."],
    ["the pergola", "Removed. The pergola."], // not in the original
    ["new gate", "Removed. New gate."],
    ["timber and brick fence", "Removed. Timber and brick fence."], // one fence, not two things
    ["no fence", "Removed. No fence."],
    ["the builder took the shed", "Removed. The builder took the shed."],
    ["the shed has been demolished", "The shed has been demolished."],
  ]) it(`${JSON.stringify(note)} \u2192 ${printed}`, () => assert.equal(say("removed", note), printed));

  it("the same for what was repaired; not for the other answers", () => {
    assert.equal(say("repaired", "gate"), "The gate has been repaired.");
    assert.equal(say("repaired", "painted"), "Repaired. Painted.");
    assert.equal(say("not_accessible", "the shed"), "Not accessible at the time of this inspection. The shed.");
    assert.equal(say("changed", "the shed"), "The shed.");
  });
});

describe("what the reviewer is told is still to complete", () => {
  const s = { ...section, paragraphs: ["a", "b", "c", "d", "e", "f", "g"].map((id) => para(id, id === "g" ? "info" : "item", "The gate.")) };
  it("a paragraph without an answer, and an answer that says nothing without its note", () => {
    const paragraphs = { a: { status: "changed", note: " " }, b: { status: "removed" }, c: { status: "inspected_now" }, d: { status: "changed", wording: "The gate was painted." }, e: { status: "repaired" } };
    assert.deepEqual(w.unanswered(s, { paragraphs }), [
      'Paragraph 1: "Changed" without a comment on what has changed',
      'Paragraph 2: "Removed" without a comment on what was removed',
      'Paragraph 3: "Inspected now" without a comment on what was seen',
      "Paragraph 6 has no answer",
    ]);
  });
  it("a further comment, or a new defect, says what has changed; its photo may be the paragraph's", () => {
    const paragraphs = Object.fromEntries(s.paragraphs.map((p) => [p.id, { status: "no_change" }]));
    const now = (b, newObservations) => w.unanswered(s, { paragraphs: { ...paragraphs, b }, newObservations });
    const crack = { paragraphId: "b", location: "Gate", defectType: "Crack", preExisting: "no" };
    assert.deepEqual(now({ status: "changed", moreNotes: ["Wider now"] }), []);
    assert.deepEqual(now({ status: "changed" }, [{ ...crack, photos: ["/a"] }]), []);
    assert.deepEqual(now({ status: "changed" }, [crack, { ...crack, paragraphId: undefined }]), ["Paragraph 2, new defect 1 still needs a photo", "New observation 1 still needs a photo"]);
    for (const shown of [{ photos: ["/a"] }, { after: { x: ["/a"] } }]) assert.deepEqual(now({ status: "changed", ...shown }, [crack]), []);
    assert.deepEqual(now({ status: "removed" }, [{ ...crack, photos: ["/a"] }]), ['Paragraph 2: "Removed" without a comment on what was removed']);
  });
  it("what the form asks now is not missing from what app 1.4.0 answered", () => {
    const paragraphs = Object.fromEntries(s.paragraphs.map((p) => [p.id, { status: "no_change" }]));
    const obscured = '"Is the area obscured now?" not answered';
    assert.deepEqual(w.unanswered(s, { paragraphs }), []);
    assert.deepEqual(w.unanswered(s, { paragraphs, form: 2 }), [obscured]);
    assert.deepEqual(w.unanswered(s, { paragraphs, form: 2, obscuredNow: ["other"] }), [obscured], "Other, with nothing typed");
    for (const obscuredNow of [["Not obscured"], ["Vegetation"], ["other", "__other__:a skip"]]) assert.deepEqual(w.unanswered(s, { paragraphs, form: 2, obscuredNow }), []);
    assert.deepEqual(w.unanswered({ ...s, group: "NOTES" }, { paragraphs, form: 2 }), [], "nothing can be in the way of the previous report's notes");
    const description = { ...s, id: "description", group: "DESCRIPTION", paragraphs: [para("description", "overview", "A house.")] };
    assert.deepEqual(w.unanswered(description, undefined), ["Paragraph 1 has no answer"]);
    assert.deepEqual(w.unanswered(description, { form: 2 }), ['"Is the scope the same?" not answered', '"Are there any limitations?" not answered']);
    assert.deepEqual(w.unanswered(description, { form: 2, scope: "different", limitations: "yes", limitationsNote: " " }), ["The scope is different, without saying what is different", "There are limitations, without saying which"]);
    assert.deepEqual(w.unanswered(description, { form: 2, scope: "same", limitations: "no" }), []);
  });
  it("a new item that is not finished", () => {
    const paragraphs = Object.fromEntries(s.paragraphs.map((p) => [p.id, { status: "no_change" }]));
    const done = { location: "Gate", defectType: "Crack", preExisting: "no", photos: ["/a"] };
    assert.deepEqual(w.unanswered(s, { paragraphs, newObservations: [done, {}, { ...done, defectType: "other" }, { ...done, defectType: "__other__: " }, { preExisting: "no", wording: "There is a new gate.", photos: ["/a"] }] }), [
      "New observation 2 still needs where it is, what it is and a photo",
      'New observation 2: "visible in the original photos?" not answered',
      "New observation 3 still needs what it is",
      "New observation 4 still needs what it is",
    ]);
  });
});

describe("a new item, as the office words it", () => {
  const say = (location, defectType, element, more = {}) => w.generatedObservation({ id: "x", location, defectType, element, preExisting: "no", ...more });
  for (const [sentence, ...typed] of [
    ["At the southwest corner downpipe there are dents.", "Southwest corner downpipe", "__other__:dents"],
    ["At the south end there are dents to the cladding.", "south end", "__other__:Dents", "Cladding"],
    ["At the lower section of the cladding there are dents.", "lower section of the cladding", "__other__:dents", "Cladding"],
    ["There is a gap between the cladding and the concrete.", "", "__other__:gap between the cladding and the concrete"],
    ["At the upper wall the vent cover is broken.", "Upper wall", "__other__:is broken", "vent cover"],
    ["At the wall there is a horizontal crack.", "wall", "__other__:horizontal crack."],
    ["At the crossover there is cracking and chipping.", "crossover", "__other__:cracking and chipping"],
    ["At the left-hand side there is new paving constructed of concrete in satisfactory condition.", "left-hand side", "__other__:new paving constructed of concrete in satisfactory condition"],
    ["At the ceiling there are cracks running to the cornice.", "ceiling", "__other__:cracks running to the cornice"],
    ["At the balcony there is an opening in the wall.", "balcony", "__other__:opening in the wall"],
    ["At the rear there is gas leaking.", "rear", "__other__:gas leaking"],
    ["At the rear the fence has fallen over.", "rear", "__other__:the fence has fallen over"],
    ["Near the gate there is a stain or water mark.", "Near the gate", "Stain / water mark"],
    ["At the garage the downpipe is missing.", "garage", "Missing", "downpipe"],
    ["At the driveway there is a crack to the concrete slab approximately 1 millimetre wide and 1 metre long.", "Driveway", "Crack", "concrete slab", { widthMm: 1, lengthMm: 1000 }],
    ["At the driveway there is a crack approximately 1.5 millimetres wide and 1.25 metres long. It runs to the kerb.", "Driveway", "Crack", "", { widthMm: 1.5, lengthMm: 1250, notes: "it runs to the kerb" }],
    ["At the parapet there is a crack approximately 0.25 millimetres wide. It runs to the kerb. Seen from the street.", "parapet", "Crack", "", { widthMm: 0.25, notes: "it runs to the kerb\nseen from the street" }],
    ["At the porch there is a new item.", "porch", "other"], // "Other" picked, nothing typed for it
    ["At the porch there is a new item to the post.", "porch", "Other", "post"], // ... as the first version of the form saved it
    ["At the porch there is an other pipe.", "porch", "__other__:other pipe"],
    ["Outside No. 7 there is a crack approximately 6 millimetres wide.", "Outside no. 7", "Crack", "", { widthMm: 6 }],
  ]) it(sentence, () => assert.equal(say(...typed), sentence));

  // What the question asks for differs per property type, and so do the places typed: a numbered place, a street number and a street take no "the".
  for (const [property, places] of Object.entries({
    "a house": [
      ["Kitchen", "At the kitchen"], ["Bedroom 2", "At bedroom 2"], ["Bedroom 2, North wall", "At bedroom 2, north wall,"], ["Garage, Rear wall", "At the garage, rear wall,"],
      ["corner of bedroom 2", "At the corner of bedroom 2"], ["Both sides of the chimney", "At both sides of the chimney"], ["To the left of the door", "To the left of the door"], ["2nd panel", "At the 2nd panel"],
    ],
    "an apartment": [
      ["Unit 3", "At unit 3"], ["Unit 3B", "At unit 3B"], ["Unit 3 - Bedroom", "At unit 3 - bedroom"], ["Unit 3 balcony", "At the unit 3 balcony"], ["Level 2", "At level 2"], ["Level 2 corridor", "At the level 2 corridor"],
      ["Basement car park, Bay 12", "At the basement car park, bay 12,"], ["Block A, stairwell", "At block A, stairwell,"], ["Column C4", "At column C4"],
    ],
    "a commercial property": [
      ["Warehouse, North wall", "At the warehouse, north wall,"], ["Office 2 on the first floor", "At office 2 on the first floor"], ["Production area, near the roller door", "At the production area, near the roller door,"], ["Mezzanine", "At the mezzanine"],
    ],
    "public assets": [
      ["9", "At No. 9"], ["12A", "At No. 12A"], ["no 12", "At No. 12"], ["Outside No. 9", "Outside No. 9"], ["12A Smith Street", "At 12A Smith Street"], ["9-11 Smith Street", "At 9-11 Smith Street"], ["Smith Street, north side", "At Smith Street, north side,"],
      ["Smith Street footpath", "At the Smith Street footpath"], ["Corner of Smith Street and Example Lane", "At the corner of Smith Street and Example Lane"], ["Nature strip outside no. 5", "At the nature strip outside No. 5"], ["Light post 12", "At light post 12"],
      ["Left side of the road", "At the left side of the road"], ["1,200 mm from the kerb", "At 1,200 mm from the kerb"],
    ],
  })) it(`the place, for ${property}`, () => assert.deepEqual(places.map(([typed]) => say(typed, "Crack").replace(/ there is a crack\.$/, "")), places.map(([, printed]) => printed)));

  it("says so when the previous photos already show it, or when that cannot be told", () => {
    assert.equal(say("gate", "Crack", "", { preExisting: "yes" }), "At the gate there is a crack. This appears to be visible in the photographs of the previous report.");
    assert.equal(say("gate", "Crack", "", { preExisting: "unsure" }), "At the gate there is a crack. It could not be determined from the photographs of the previous report whether this was present at the previous inspection.");
  });
});

const LATEST = (where) => `the latest inspection updates in bold. All new photographs have been provided. New observations are included at the relevant ${where} in the report.`;
const WORKS = "The project works are the sewer in Example St. North, which is at the right - approximately east - of the site of this inspection.";

describe("the scope, from the original's own", () => {
  const original = {
    originalJobNo: "V250001", originalDateText: "Tuesday, 30 July 2024",
    meta: { reportDateText: "6 August 2024", scope: `${WORKS} The scope for inspection is external and internal to all structures. Selected photographs are displayed in this report. For a full download of 528 photographs provided by the Houspect survey please go to the link in the Photographs heading on page 2 of the report.` },
  };
  const standard = { publicAssets: false, third: false };

  it("names the prior report by the date of the report, with the updates' part in bold", () => {
    const p = w.scopeParagraphs(original, 120, standard);
    assert.deepEqual(p.slice(0, 2), [
      { text: WORKS },
      { text: "The scope for inspection is external and internal to all structures. The initial observations in Houspect Report V250001 dated 6 August 2024, are provided followed by", bold: LATEST("sections") },
    ]);
    assert.match(p[2].text, /^This dilapidation report is the result of a visual inspection/);
    assert.match(p[3].text, /For a full download of 120 photographs/);
    assert.match(w.scopeParagraphs(original, 0, standard)[3].text, /For a full download provided by the Houspect survey/, "no number when none was taken, as in the other reports");
    assert.equal(p.length, 4);
  });

  it("what was added for this job, then in bold what the inspector found different; not the client's concerns", () => {
    const extras = { scopeChanges: "the rear fence is added\nthe pool is left out", clientConcerns: "Cracks near the gate" };
    const o = { ...original, meta: { ...original.meta, extras } };
    const p = w.scopeParagraphs(o, 120, standard, "No access was given to unit 4.");
    assert.deepEqual(p.slice(0, 4), [
      { text: WORKS },
      { text: "The scope for inspection is external and internal to all structures." },
      { text: "The rear fence is added. The pool is left out.", bold: "No access was given to unit 4." },
      { text: "The initial observations in Houspect Report V250001 dated 6 August 2024, are provided followed by", bold: LATEST("sections") },
    ]);
    assert.doesNotMatch(JSON.stringify(p), /Cracks near/);
    // Without either, as it was; Public Assets after its list of areas.
    assert.deepEqual(w.scopeParagraphs({ ...o, meta: { ...o.meta, extras: { clientConcerns: "x", scopeChanges: " " } } }, 120, standard), w.scopeParagraphs(original, 120, standard));
    const areas = w.scopeParagraphs({ ...o, meta: { scope: `${WORKS}\nThe scope for inspection is public assets to the following area:\n1. Part A: Frontage`, extras } }, 5, { publicAssets: true, third: false });
    assert.deepEqual(areas.slice(2, 4), [{ text: "1. Part A: Frontage" }, { text: "The rear fence is added. The pool is left out.", bold: "" }]);
    // "... to the following two areas:" with the parts only further down: what was added must not read as those areas.
    const said = (more, found) => w.scopeParagraphs({ ...o, meta: { scope: `${WORKS}\nThe scope for inspection is public assets to the following two areas:`, extras: more } }, 5, { publicAssets: true, third: false }, found)[1].text.split(" ").slice(-2).join(" ");
    assert.deepEqual([said(extras), said({}, "The lane was closed."), said({}), said({ clientConcerns: "x" })], ["two areas.", "two areas.", "two areas:", "two areas:"]);
  });

  it("the inspector's words on the scope and the limitations, only with the answer that asks for them", () => {
    assert.deepEqual(["same", "different", undefined].map((scope) => w.scopeDifference({ scope, scopeNote: "the garage was added" })), ["", "The garage was added.", ""]);
    assert.deepEqual(["no", "yes", undefined].map((limitations) => w.limitationsText({ limitations, limitationsNote: "no access to the locked shed\nthe roof was wet" })), ["", "No access to the locked shed. The roof was wet.", ""]);
    assert.deepEqual([w.scopeDifference(undefined), w.limitationsText(undefined)], ["", ""]);
  });

  it("without a report date, says that the date it has is the inspection's", () => {
    const { reportDateText: _none, ...meta } = original.meta;
    assert.match(w.scopeParagraphs({ ...original, meta }, 1, standard)[1].text, /in Houspect Report V250001, inspection date 30 July 2024, are provided followed by$/);
  });

  it("Public Assets: a post-project inspection, the areas as a list, the month of the prior report", () => {
    const scope = [WORKS, "The scope for inspection is public assets including paths and kerbs to the following two areas:", "1. Part A: Frontage to project site", "2. Part B: Laneway", "This is a pre-project inspection."].join("\n");
    const p = w.scopeParagraphs({ originalJobNo: "V230999", originalDateText: "Monday, 29 April 2024", meta: { reportDateText: "6 May 2024", scope } }, 5, { publicAssets: true, third: false });
    assert.deepEqual(p.slice(0, 5), [
      { text: WORKS },
      { text: "This is a post-project inspection (refer pre-project Houspect report V230999). The scope for inspection is public assets including paths and kerbs to the following two areas:" },
      { text: "1. Part A: Frontage to project site" },
      { text: "2. Part B: Laneway" },
      { text: "The initial observations in Houspect Report V230999 (May 2024) are provided followed by", bold: LATEST("locations") },
    ]);
    assert.deepEqual(w.siteImageLines("12 Example St"), ["Image of 12 Example St", "Inspector mark up of public assets inspection with indications of start-finish and directions of surveys.", "North is approximately to the top of the image."]);
  });

  it("3rd inspection: names both earlier reports, and drops the original's own update sentences", () => {
    const second = {
      originalJobNo: "V240630", originalDateText: "Friday, 14 June 2024",
      meta: {
        reportDateText: "20 June 2024",
        firstReport: { jobNo: "V230412", dateText: "27 March 2023" },
        scope: `${WORKS} The scope for inspection is external only to all areas. The initial observations in Houspect Report V230412 dated 27 March 2023, are provided followed by the latest inspection updates in bold. All new photographs have been provided.`,
      },
    };
    const v = w.templateVariant(second, "residential_house");
    assert.deepEqual(v, { publicAssets: false, third: true });
    assert.deepEqual(w.scopeParagraphs(second, 40, v).slice(0, 2), [
      { text: WORKS },
      {
        text: "The scope for inspection is external only to all areas. The initial observations in Houspect Report V230412, inspection date 27 March 2023, are provided, then the second inspection updates in Houspect Report V240630, inspection date 14 June 2024, in italics",
        bold: `followed by ${LATEST("locations")}`,
      },
    ]);
    // What an uploaded 2nd report says of the first one is the date of its report, not of its inspection: it says which.
    second.meta.firstReport = { jobNo: "V230412", reportDateText: "3 April 2023" };
    assert.match(w.scopeParagraphs(second, 40, v)[1].text, /in Houspect Report V230412 dated 3 April 2023, are provided, then/);
    assert.equal(w.reportTitleFor(v), "Post Dilapidation Report");
    assert.equal(w.reportTitleFor({ publicAssets: true, third: false }), "Post Dilapidation Report - Public Assets");
  });
});

describe("the 3rd inspection", () => {
  it("the 2nd inspection's update stands between the initial wording and the new one", () => {
    const third = { ...section, paragraphs: [{ ...section.paragraphs[0], priorUpdate: "No visible significant change. Please refer to Photographs 2772 to 2775." }] };
    const m = w.sectionModel(third, { baselineSectionId: "s1", paragraphs: { p1: { status: "no_change" } } }, { third: true });
    assert.equal(m.paragraphs[0].original, "The left-hand fence is constructed of metal sheets and is in satisfactory condition. Please refer to Photographs.", "its template keeps the reference");
    assert.equal(m.paragraphs[0].prior, "No visible significant change.");
    assert.match(w.sectionReportText(m), /satisfactory condition\. Please refer to Photographs\. No visible significant change\. No visible significant change\.$/);
  });
  it("each update starts with the date of its inspection, once", () => {
    assert.equal(w.dated("Friday, 14 June 2024", "No change."), "14 June 2024. No change.");
    assert.equal(w.dated("Friday, 14 June 2024", "27 March 2023. No change."), "27 March 2023. No change.");
    assert.equal(w.dated(null, "No change."), "No change.");
  });
});
