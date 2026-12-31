// Run with: npm test
// The printed post-dilapidation report (src/web/postdilap/PostDilapReport.tsx) laid out as the office's three templates of Nov 2026: what is
// bold, what is in italics, in which order. The sentences themselves are in post-dilap-wording.test.mjs.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { PostDilapReportBody, PostDilapReviewPanel } = await server.ssrLoadModule("/src/web/postdilap/PostDilapReport.tsx");
const { buildReportHeader, withoutRetiredSentences } = await server.ssrLoadModule("/src/web/report.ts");
const { linesForEditing, printedText, unprintedFixedLines } = await server.ssrLoadModule("/src/web/savedText.ts");
const { missingSections } = await server.ssrLoadModule("/src/web/missingSections.ts");
const { isInternalArea } = await server.ssrLoadModule("/src/web/postdilap/wording.ts");

const para = (id, kind, text, over = {}) => ({ id, kind, text, photoRefs: [], photos: [], ...over });
const sec = (id, group, title, paragraphs, over = {}) => ({ id, group, title, notInspected: false, photos: [], pages: [], paragraphs, ...over });
const original = (sections, meta = {}) => ({ id: "o", originalJobNo: "V250001", originalDateText: "Monday, 3 March 2025", originalInspector: "", client: "", address: "", owner: null, sections, meta: { scope: "The project works are next door.\nThe scope for inspection is external.", descriptionOverview: "The property is a house.", ...meta } });
const approved = (id, key, name, over = {}) => ({ id, key, name, reviewStatus: "approved", status: "complete", reportText: "x", fields: {}, answers: {}, photos: [], damages: [], excludedPhotoUrls: [], ...over });
const answered = (id, answers) => approved(`s-${id}`, `pd_${id}`, id, { answers: { baselineSectionId: id, ...answers } });
const same = (...ids) => ({ paragraphs: Object.fromEntries(ids.map((id) => [id, { status: "no_change" }])) });
const inspection = (sections, over = {}) => ({
  id: "i", jobNo: "V260001", address: "1 Test St", suburb: "Testville", client: "C", inspectorId: "u", reviewerId: null, date: "2026-12-22", submittedAt: null, type: "Dilapidation", propertyType: "Residential House",
  status: "approved", overallProgress: 100, notes: "", photoArchiveUrl: null, baselineReportId: "o", sections: [approved("j", "job-info", "Job Information", { reportText: "", fields: { date: "2026-12-22" } }), ...sections], ...over,
});
/** The page line by line: **bold**, _italics_, and [n] for the photo with that number. */
function lines(i, o) {
  const html = renderToStaticMarkup(createElement(PostDilapReportBody, { inspection: i, original: o, header: buildReportHeader(i, { name: "Sam Lee", licenseNumber: "" }) }));
  return html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<strong>/g, "**").replace(/<\/strong>/g, "**").replace(/<\/?em>/g, "_").replace(/<img[^>]*alt="The site[^>]*>/g, "\n[picture of the site]\n")
    .replace(/<(?:br|\/?(?:p|div|li|ol|ul|h\d|section))\b[^>]*>/g, "\n").replace(/<[^>]+>/g, "").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ")
    .split("\n").map((l) => l.replace(/\s+/g, " ").trim().replace(/^Photo (\d+)$/, "[$1]")).filter(Boolean);
}
/** The body: after the scope's last paragraph (or the picture of the site), up to the conditions at the end. */
function body(i, o) {
  const all = lines(i, o);
  const from = Math.max(all.findIndex((l) => /^Selected photographs are displayed/.test(l)), all.lastIndexOf("[picture of the site]")) + 1;
  const to = all.findIndex((l, n) => n >= from && /^(?:CONDITIONS FOR THE PROVISION|SCOPE$)/i.test(l));
  assert.ok(from > 0 && to > from, `body not found (${from}, ${to})`);
  return all.slice(from, to);
}

describe("the printed post-dilapidation report", () => {
  const fences = sec("f", "EXTERNAL", "Fences", [para("f1", "overview", "The front fence is in fair condition. Please refer to Photographs 7 to 9."), para("f2", "item", "At the gate there is a crack. Please refer to Photograph 9.")]);
  const front = sec("e", "EXTERNAL", "Front Elevation (south)", [para("e1", "overview", "Satisfactory condition.")], { parent: "Main structure" });
  const kitchen = sec("k", "INTERNAL", "Kitchen", [para("k1", "overview", "It is in fair condition.")], { level: "Ground Floor" });
  const o = original([fences, front, kitchen], { reportDateText: "10 March 2025" });
  const fencesNow = answered("f", {
    obscuredBy: "a trailer", sectionPhotos: ["/a", "/b"], ...same("f1", "f2"),
    newObservations: [{ id: "n", location: "Left-hand side", defectType: "__other__:loose palings", preExisting: "no", photos: ["/c"], showOriginal: false }],
  });

  it("each paragraph of the original, then its update in bold, then the new items in bold; the new photos under their paragraph", () => {
    assert.deepEqual(body(inspection([fencesNow, answered("e", same("e1")), answered("k", { sectionPhotos: ["/d"], ...same("k1") })]), o), [
      "EXTERNAL",
      "Fences",
      "**Please refer to Photographs 1 to 3.**",
      "The front fence is in fair condition. **No visible significant change except for one item. Sections were obscured by a trailer.**",
      "[1]", "[2]",
      "At the gate there is a crack. **No visible significant change.**",
      "**At the left-hand side there are loose palings. Please refer to Photograph 3.**",
      "[3]",
      "Main structure",
      "Front Elevation (south)",
      "Satisfactory condition. **No visible significant change.**",
      "INTERNAL",
      "Ground Floor",
      "Kitchen",
      "**Please refer to Photograph 4.**",
      "It is in fair condition. **No visible significant change.**",
      "[4]",
    ]);
  });

  it("the scope has the updates' part of its sentence in bold, and the description adds nothing when nothing changed", () => {
    const all = lines(inspection([fencesNow, answered("description", same("description"))]), o);
    assert.ok(all.includes("The scope for inspection is external. The initial observations in Houspect Report V250001 dated 10 March 2025, are provided followed by **the latest inspection updates in bold. All new photographs have been provided. New observations are included at the relevant sections in the report.**"), all.join("\n"));
    assert.equal(all[all.indexOf("DESCRIPTION AND OVERVIEW") + 1], "The property is a house.");
  });

  it("the full download counts every new photo once: the phone also lists the photos of the answers with the section", () => {
    const url = (n) => `/api/v1/media/00000000-0000-4000-8000-00000000000${n}`;
    const count = (sections) => /full download of (\d+) photographs/.exec(lines(inspection(sections), o).join(" "))[1];
    const kitchenNow = answered("k", { form: 2, paragraphs: { k1: { status: "no_change", after: { x: [url(1), url(2)] }, photos: [url(3)] } } });
    assert.equal(count([kitchenNow]), "3");
    assert.equal(count([{ ...kitchenNow, photos: [url(1), url(2), url(3)] }]), "3");
    assert.equal(count([{ ...kitchenNow, photos: [1, 2, 3].map((n) => `https://office.example${url(n)}`) }, approved("n", "notes", "Notes", { photos: [url(4)] })]), "4");
  });

  it("a section the reviewer has not approved is not printed; a line that is only printed needs no answer", () => {
    const survey = sec("w", "EXTERNAL", "Driveway", [para("w1", "info", "There is no driveway.")]);
    const i = inspection([{ ...fencesNow, reviewStatus: "pending" }, answered("k", same("k1"))]);
    const printed = body(i, original([survey, fences, kitchen]));
    assert.deepEqual(printed.slice(0, 3), ["EXTERNAL", "Driveway", "There is no driveway."]);
    assert.ok(!printed.includes("Fences"));
    // Nor is it called a section that is missing from the inspection.
    assert.deepEqual(missingSections({ ...i, status: "draft" }, original([survey, kitchen])).map((s) => s.key), ["pd_description", "notes"]);
  });

  it("an area the inspector added is new: in bold, at the end of its own part", () => {
    const shed = approved("c", "custom_1", "Water tank", { reportText: "There is a water tank." });
    const printed = body(inspection([fencesNow, answered("k", same("k1")), shed]), original([fences, kitchen]));
    assert.deepEqual(printed.slice(printed.indexOf("[3]") + 1, printed.indexOf("INTERNAL")), ["Water tank", "There is a water tank."]);
    const html = renderToStaticMarkup(createElement(PostDilapReportBody, { inspection: inspection([shed]), original: original([]), header: buildReportHeader(inspection([]), { name: "S", licenseNumber: "" }) }));
    assert.match(html, /<div style="font-weight:700">(?:(?!<strong>)[\s\S])*?There is a water tank\./);
  });

  it("and that part is the right one for every property type", () => {
    for (const [inside, names] of [
      [true, ["Store room", "Attic", "Unit 5", "Unit 4 - Balcony", "Lift lobby", "Level 2 corridor", "Foyer", "Mezzanine", "Warehouse 2", "Offices and Staff Facilities", "Internal Areas"]],
      [false, ["Garden shed", "Pergola", "Water tank", "Bin store", "Basement car park", "Unit 5 garage", "Office car park", "Loading dock", "Granny flat", "Garage / Carport / Sheds"]],
    ]) assert.deepEqual(names.filter((name) => isInternalArea({ key: `custom_${name.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`, name }) !== inside), []);
  });

  it("the added area's lines and this inspection's notes print as sentences, without the condition label", () => {
    const shed = approved("c", "custom_1", "Water tank", { reportText: "COND::#16a34a::New\n\nThere is a water tank.\n\nclient asked for it\n\nthe lid was locked. it is new" });
    const notes = approved("e2", "notes", "Notes", { reportText: "This is a post-project inspection.\nowner was present\nthe street was being resurfaced." });
    const i = inspection([fencesNow, shed, notes]);
    const printed = body(withoutRetiredSentences(i), original([fences]));
    assert.deepEqual(printed.slice(printed.indexOf("Water tank")), ["Water tank", "There is a water tank.", "Client asked for it.", "The lid was locked. It is new.", "NOTES", "Owner was present.", "The street was being resurfaced."]);
    // The review page's editor has the same sentences, and the label as it is saved: shown as a line that does not print.
    assert.deepEqual(linesForEditing(i, shed), ["COND::#16a34a::New", "There is a water tank.", "Client asked for it.", "The lid was locked. It is new."]);
    assert.deepEqual([...unprintedFixedLines(i, shed)], ["COND::#16a34a::New"]);
    assert.deepEqual(linesForEditing(i, notes), ["", "Owner was present.", "The street was being resurfaced."]); // that it is a post-project inspection, the title and the scope say
    assert.deepEqual(linesForEditing(i, { ...notes, reportText: "This is a post-project inspection. owner was present" }), ["Owner was present."]);
    // Every other report has its own wording for these.
    for (const s of [shed, notes]) assert.equal(printedText({ ...i, baselineReportId: null }, s), s.reportText);
  });

  it("photos taken beside the original ones, several comments, and a new defect right after what it was recorded with", () => {
    const photo = (id) => ({ id, url: `/old-${id}`, page: 2 });
    const pictured = { ...fences, paragraphs: [{ ...fences.paragraphs[0], photos: [photo("x"), photo("y"), photo("z")] }, fences.paragraphs[1]] };
    const now = answered("f", {
      form: 2, obscuredNow: ["Parked car"],
      paragraphs: { f1: { status: "changed", note: "the crack is wider", moreNotes: ["the gate is new"], after: { y: ["/y1"], x: ["/x1"] }, photos: ["/o1"], showOriginal: true }, f2: { status: "changed" } },
      newObservations: [{ id: "end", location: "Letterbox", defectType: "Missing", preExisting: "no", photos: ["/e"], showOriginal: false }, { id: "n", paragraphId: "f2", location: "Left-hand side", defectType: "Chip / spall", preExisting: "no", photos: ["/c"] }],
    });
    const i = inspection([now]);
    assert.deepEqual(body(i, original([pictured])), [
      "EXTERNAL",
      "Fences",
      "**Please refer to Photographs 1 to 5.**",
      "The front fence is in fair condition. **The crack is wider. The gate is new. Sections were obscured by a parked car. Please refer to Photographs 1 to 3.**",
      "Photographs from the previous report, for comparison:",
      "[1]", "[2]", "[3]",
      "At the gate there is a crack.",
      "**At the left-hand side there is a chip or spall. Please refer to Photograph 4.**",
      "[4]",
      "**At the letterbox an item is missing. Please refer to Photograph 5.**",
      "[5]",
    ]);
    const html = renderToStaticMarkup(createElement(PostDilapReportBody, { inspection: i, original: original([pictured]), header: buildReportHeader(i, { name: "S", licenseNumber: "" }) }));
    assert.deepEqual([...html.matchAll(/ src="[^"]*?\/(old-\w|\w\d?)"/g)].map((m) => m[1]), ["old-x", "old-y", "x1", "y1", "o1", "c", "e"], "the originals that were taken again, then the new ones");
  });

  it("the scope with what was added for the job and what was found different; the limitations first under NOTES", () => {
    const changed = original([kitchen], { extras: { scopeChanges: "The rear fence is added.", clientConcerns: "Cracks near the gate" } });
    const about = answered("description", { form: 2, scope: "different", scopeNote: "no access was given to unit 4", limitations: "yes", limitationsNote: "The shed was locked." });
    const now = approved("e2", "notes", "Notes", { reportText: "The owner was present." });
    const all = lines(inspection([about, answered("k", same("k1")), now]), changed);
    const at = all.indexOf("The scope for inspection is external.");
    assert.equal(all[at + 1], "The rear fence is added. **No access was given to unit 4.**");
    assert.match(all[at + 2], /^The initial observations in Houspect Report V250001/);
    assert.equal(all[all.indexOf("DESCRIPTION AND OVERVIEW") + 1], "The property is a house.");
    assert.deepEqual(all.slice(all.indexOf("NOTES"), all.indexOf("NOTES") + 3), ["NOTES", "The shed was locked.", "The owner was present."]);
    assert.ok(!all.some((l) => /Cracks near/.test(l)), "the client's concerns are for the inspector");
    // Not approved yet: neither is printed.
    const waiting = lines(inspection([{ ...about, reviewStatus: "pending" }, answered("k", same("k1"))]), changed);
    assert.ok(!waiting.some((l) => /unit 4|shed was locked/.test(l)) && waiting.includes("The rear fence is added."));
  });

  it("the reviewer's panel shows the same answers, and says what is still open", () => {
    const panel = (section, o2) => renderToStaticMarkup(createElement(PostDilapReviewPanel, { section, original: o2, locked: false, onSave: async () => {} }));
    const words = (html) => html.replace(/<[^>]+>/g, "|").replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/\|+/g, "|");
    const about = panel(answered("description", { form: 2, scope: "different", limitations: "yes", limitationsNote: "The shed was locked." }), original([], { extras: { scopeChanges: "The rear fence is added.", clientConcerns: "Cracks near the gate" } }));
    for (const said of ["The rear fence is added.", "Cracks near the gate", "The shed was locked.", "The scope is different, without saying what is different"]) assert.ok(words(about).includes(said), said);
    assert.ok(!words(about).includes("Inspector's answer"), "the description itself is not asked about");
    const pictured = { ...fences, paragraphs: [{ ...fences.paragraphs[0], photos: [{ id: "x", url: "/old-x", page: 2 }] }, fences.paragraphs[1]] };
    const html = panel(answered("f", { form: 2, obscuredNow: ["Vegetation"], paragraphs: { f1: { status: "repaired", note: "the gate", moreNotes: ["painted"], after: { x: ["/x1"] } } }, newObservations: [{ id: "n", paragraphId: "f1", location: "Gate" }] }), original([pictured]));
    assert.match(html, /data-before-after=""[\s\S]*?old-x[\s\S]*?→[\s\S]*?\/x1/);
    assert.match(html, /data-new-item="Paragraph 1, new defect 1"/);
    assert.match(html, /data-review-obscured=""[\s\S]*?value="vegetation"/);
    for (const said of ["Comment 2", "Paragraph 2 has no answer", "Paragraph 1, new defect 1 still needs what it is"]) assert.ok(words(html).includes(said), said);
  });

  it("NOTES: once, at the end; the previous report's with their updates, then this inspection's in bold", () => {
    const notes = sec("n", "NOTES", "NOTES", [para("n1", "item", "The owner mentioned a leak."), para("n2", "not_inspected", "There was no access to the shed.")]);
    const now = approved("e2", "notes", "Notes", { reportText: "The side gate was locked." });
    const sections = [answered("k", same("k1")), answered("n", { paragraphs: { n1: { status: "repaired" }, n2: { status: "inspected_now", note: "the shed is in fair condition" } } }), now];
    const printed = body(inspection(sections), original([notes, kitchen]));
    assert.deepEqual(printed.slice(printed.indexOf("NOTES")), [
      "NOTES",
      "The owner mentioned a leak. **Repaired.**",
      "There was no access to the shed. **The shed is in fair condition.**",
      "**The side gate was locked.**",
    ]);
    assert.equal(printed.filter((l) => l === "NOTES").length, 1);
    // Without notes in the previous report: the list they were before.
    const only = body(inspection([sections[0], now]), original([kitchen]));
    assert.deepEqual(only.slice(only.indexOf("NOTES")), ["NOTES", "The side gate was locked."]);
  });
});

describe("Commercial", () => {
  const WALLS = "WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS AND DOORS";
  const inside = (id, group, title, over = {}) => sec(id, group, title, [para(`${id}1`, "overview", `Words of ${id}.`)], { band: "INTERNAL", ...over });
  const below = (level) => ({ level, levelBelow: true });
  const drive = sec("d", "EXTERNAL", "Driveway", [para("d1", "overview", "Words of d.")]);
  const areas = [
    inside("w0", WALLS, "Warehouse", below("Ground Floor")), inside("w1", WALLS, "Warehouse", below("First Floor")), inside("p", WALLS, "Production Area", below("Ground Floor")),
    inside("r", "WAREHOUSE ROOF UNDERSIDE AND FRAME", "WAREHOUSE ROOF UNDERSIDE AND FRAME"),
    inside("o", "OFFICES AND STAFF FACILITIES", "Office", below("Ground Floor")), inside("o2", "OFFICES AND STAFF FACILITIES", "Office", below("Ground Floor")),
  ];
  const all = [drive, ...areas];
  const answers = all.map((s) => answered(s.id, { sectionPhotos: s.id === "w1" ? ["/a", "/b"] : [], ...same(`${s.id}1`) }));
  const said = (id) => `Words of ${id}. **No visible significant change.**`;

  it("inside, its parts are headings under the one INTERNAL; an area stands once, its floors under it with their own photos", () => {
    assert.deepEqual(body(inspection(answers, { propertyType: "Commercial Properties" }), original(all)), [
      "EXTERNAL", "Driveway", said("d"),
      "INTERNAL",
      WALLS, "Warehouse", "Ground Floor", said("w0"), "First Floor", "**Please refer to Photographs 1 and 2.**", said("w1"), "[1]", "[2]",
      "Production Area", "Ground Floor", said("p"),
      "WAREHOUSE ROOF UNDERSIDE AND FRAME", said("r"),
      // Two offices on one floor are two offices.
      "OFFICES AND STAFF FACILITIES", "Office", "Ground Floor", said("o"), "Office", "Ground Floor", said("o2"),
    ]);
  });

  it("what the inspector added stands with what is outside, or after everything inside: never under a second INTERNAL", () => {
    const added = [approved("c1", "custom_1", "Store room", { reportText: "There is a store room." }), approved("c2", "custom_2", "Water tank", { reportText: "There is a water tank." })];
    const printed = body(inspection([...answers, ...added], { propertyType: "Commercial Properties" }), original(all));
    assert.deepEqual(printed.slice(1, printed.indexOf("INTERNAL")), ["Driveway", said("d"), "Water tank", "There is a water tank."]);
    assert.deepEqual(printed.slice(-3), [said("o2"), "Store room", "There is a store room."]);
    assert.equal(printed.filter((l) => l === "INTERNAL").length, 1);
  });

  it("a floor with words of its own is not named twice: its rooms follow", () => {
    const upstairs = [sec("f", "INTERNAL", "First Floor", [para("f1", "overview", "Words of f.")]), sec("k", "INTERNAL", "Study", [para("k1", "overview", "Words of k.")], { level: "First Floor" })];
    assert.deepEqual(body(inspection([answered("f", same("f1")), answered("k", same("k1"))]), original(upstairs)), ["INTERNAL", "First Floor", said("f"), "Study", said("k")]);
  });
});

describe("Public Assets", () => {
  const paths = sec("p", "PART A: FRONTAGE TO PROJECT SITE", "Footpaths and Crossovers", [para("w", "info", "The following observations commenced from the south end."), para("p1", "overview", "The footpath is in fair condition. Refer to Photographs 1 to 20.")]);
  const kerbs = sec("k", "PART A: FRONTAGE TO PROJECT SITE", "Kerbs and Channel", [para("k1", "overview", "The kerbs are in poor condition.")]);
  const site = [{ id: "s", url: "/api/v1/media/site", page: 0 }];
  const i = inspection([answered("p", { sectionPhotos: ["/a"], ...same("p1") }), answered("k", same("k1"))], { propertyType: "Public Assets" });

  it("its parts are headings, without EXTERNAL; where the survey starts stands above the first of them", () => {
    assert.deepEqual(body(i, original([paths, kerbs])), [
      "PART A: FRONTAGE TO PROJECT SITE",
      "The following observations commenced from the south end.",
      "Footpaths and Crossovers",
      "**Please refer to Photograph 1.**",
      "The footpath is in fair condition. **No visible significant change.**",
      "[1]",
      "Kerbs and Channel",
      "The kerbs are in poor condition. **No visible significant change.**",
    ]);
  });

  it("what introduces the items stands right above them: after the update, and after the photos", () => {
    const cracks = sec("c", "PART B: LANEWAY", "Laneway surface", [
      para("c1", "overview", "The laneway is in poor condition. The most significant items are:"),
      para("c2", "item", "At the lane entry there is a crack."),
      para("c3", "overview", "There is a pit cover at no. 6. It is in fair condition."),
    ]);
    const lane = (answers) => body(inspection([answered("c", answers)], { propertyType: "Public Assets" }), original([cracks])).slice(1);
    assert.deepEqual(lane({ paragraphs: { ...same("c1", "c3").paragraphs, c2: { status: "changed", note: "the crack is now 9 mm wide" } } }), [
      "Laneway surface",
      "The laneway is in poor condition. **No visible significant change except for one item.** The most significant items are:",
      "At the lane entry there is a crack. **The crack is now 9 mm wide.**",
      "There is a pit cover at no. 6. It is in fair condition. **No visible significant change.**",
    ]);
    assert.deepEqual(lane({ sectionPhotos: ["/a"], ...same("c1", "c2", "c3") }).slice(1, 6), [
      "**Please refer to Photograph 1.**",
      "The laneway is in poor condition. **No visible significant change.**",
      "[1]",
      "The most significant items are:",
      "At the lane entry there is a crack. **No visible significant change.**",
    ]);
  });

  it("the picture of the site with the inspector's mark-up stands after the scope, under the template's three lines", () => {
    const all = lines(i, original([paths, kerbs], { siteImages: site }));
    const at = all.indexOf("[picture of the site]");
    assert.deepEqual(all.slice(at - 3, at + 2), [
      "**Image of 1 Test St, Testville**",
      "**Inspector mark up of public assets inspection with indications of start-finish and directions of surveys.**",
      "**North is approximately to the top of the image.**",
      "[picture of the site]",
      "PART A: FRONTAGE TO PROJECT SITE",
    ]);
    assert.ok(all.includes("Post Dilapidation Report - Public Assets"));
    assert.ok(!lines(i, original([paths, kerbs])).some((l) => /mark up/.test(l)), "no lines about a picture when there is none");
    // Only this template has it.
    assert.ok(!lines({ ...i, propertyType: "Residential House" }, original([paths, kerbs], { siteImages: site })).includes("[picture of the site]"));
  });

  it("a structure the inspector added stands after the whole survey", () => {
    const shelter = approved("c", "custom_1", "Bus shelter", { reportText: "There is a bus shelter." });
    for (const group of ["PART A: FRONTAGE TO PROJECT SITE", "EXTERNAL"]) {
      const printed = body({ ...i, sections: [...i.sections, shelter] }, original([paths, kerbs].map((s) => ({ ...s, group }))));
      assert.deepEqual(printed.slice(-4), ["Kerbs and Channel", "The kerbs are in poor condition. **No visible significant change.**", "Bus shelter", "There is a bus shelter."]);
    }
  });

  it("an older original whose sections all stood under EXTERNAL prints them without that heading too", () => {
    assert.equal(body(i, original([{ ...paths, group: "EXTERNAL" }, { ...kerbs, group: "EXTERNAL" }]))[0], "The following observations commenced from the south end.");
  });
});

describe("the 3rd inspection", () => {
  it("the 2nd inspection's update in italics, this one's in bold, each with the date of its inspection", () => {
    const fences = sec("f", "EXTERNAL", "Fences", [
      para("f1", "overview", "The front fence is in fair condition. Please refer to Photographs 7 to 9.", { priorUpdate: "No visible significant change. Please refer to Photographs 20 to 22." }),
      para("f2", "item", "", { priorUpdate: "At the gate there is a crack." }),
    ]);
    const o = original([fences], { firstReport: { jobNo: "V240001", dateText: "Friday, 2 February 2024" }, descriptionPriorUpdate: "The house has been painted." });
    const i = inspection([answered("description", same("description")), answered("f", same("f1", "f2"))]);
    assert.deepEqual(body(i, o), [
      "EXTERNAL",
      "Fences",
      "The front fence is in fair condition. Please refer to Photographs. _3 March 2025. No visible significant change._ **22 December 2026. No visible significant change.**",
      "_3 March 2025. At the gate there is a crack._ **22 December 2026. No visible significant change.**",
    ]);
    const all = lines(i, o);
    assert.equal(all[all.indexOf("DESCRIPTION AND OVERVIEW") + 1], "The property is a house. _3 March 2025. The house has been painted._");
    assert.ok(all.some((l) => /inspection date 2 February 2024, are provided, then the second inspection updates in Houspect Report V250001, inspection date 3 March 2025, in italics \*\*followed by the latest inspection updates in bold\./.test(l)));
  });
});
