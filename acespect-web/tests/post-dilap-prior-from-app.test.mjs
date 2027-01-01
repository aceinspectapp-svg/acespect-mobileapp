// Run with: npm test
// An inspection done in the app as the prior report of a post-dilapidation (src/web/postdilap/fromApp.ts). What the client read is its
// report PAGE (pages/ReportView.tsx), so that is what the parts are held against: every sentence, heading and photo of it, once, and
// nothing of the marks the app keeps its texts with ("COND::#d97706::Fair").
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectionFor, PROFILES } from "./fixtures/item-photos-inspection.mjs";
import { pageText, reportPageRenderer, walkingAnswers } from "./fixtures/render-report-page.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const r = await reportPageRenderer(webRoot);
after(() => r.close());
const { priorFromApp } = await r.server.ssrLoadModule("/src/web/postdilap/fromApp.ts");
const { buildReportHeader } = await r.server.ssrLoadModule("/src/web/report.ts");
const { sectionsForNewInspection } = await r.server.ssrLoadModule("/src/web/constants/sectionLayout.ts");
const { lineOf, pageOf } = await r.server.ssrLoadModule("/src/web/postdilap/findInOriginal.ts");

const DILAPIDATION = PROFILES.filter((p) => p.inspectionType === "dilapidation");
const [HOUSE, APARTMENT, COMMERCIAL, PUBLIC] = DILAPIDATION;
const JOB = { clientName: "Sam", date: "2026-12-22" };
const M = (n) => `/api/v1/media/${n}`;
const photosIn = (v) => [...new Set(JSON.stringify(v).match(/\/api\/v1\/media\/[\w-]+/g) ?? [])];
/** The sections an inspection of this type has, in the order of the app. */
const layout = (p) => sectionsForNewInspection(p.inspectionType, p.propertyType).map((s) => s.key);
/** An inspection with these answers by section key; each section lists its own photos, as the server does. One not answered has no text. */
function inspection(p, answers, extra) {
  const i = r.inspectionOf(p, { ...answers, "job-info": { ...JOB, ...answers["job-info"] } }, Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, photosIn(a)])), extra);
  return { ...i, jobNo: "V260001", date: "2026-12-22", sections: layout(p).map((k) => i.sections.find((s) => s.key === k)).map((s) => (answers[s.key] ? s : { ...s, reportText: "" })) };
}
const prior = (i, earlier = null, reportDate) => priorFromApp(i, buildReportHeader(i, { name: "Sam Lee", licenseNumber: "" }), earlier, reportDate);
const texts = (p) => p.sections.flatMap((s) => s.paragraphs.map((x) => x.text));
const photosOf = (p) => p.sections.flatMap((s) => [...s.photos, ...s.paragraphs.flatMap((x) => x.photos)]).map((x) => x.url);
/** Each section with its paragraphs and how many photos they have: "INTERNAL / Ground Floor / Kitchen". */
const outline = (p) => p.sections.map((s) => [[s.group, s.level, s.parent, s.title].filter(Boolean).join(" / ") + (s.photos.length ? ` (${s.photos.length})` : ""), ...s.paragraphs.map((x) => `${x.kind}: ${x.text}${x.photos.length ? ` (${x.photos.length})` : ""}`)]);

const plain = (t) => t.replace(/\s*(?:Please )?refer to Photographs?(?: \d+(?:(?:,| to| and) \d+)*)?\.?/gi, " ").replace(/\s+/g, " ").trim().toLowerCase();
/** The report body of the page: from its first band to the conditions at the end, without photo captions and condition tags. */
function body(i) {
  const lines = pageText(r.renderInspection(i));
  const from = lines.findIndex((l) => /^(?:EXTERNAL|INTERNAL)$/.test(l));
  const start = from >= 0 ? from : lines.findIndex((l, n) => /^The following observations/.test(l) && n > 0) - 2;
  const end = lines.findIndex((l, n) => n > start && /^(?:CONDITIONS FOR THE PROVISION|SCOPE$|AGREEMENT|Terms and Conditions)/i.test(l));
  const fixed = /^(?:Photo \d+|Condition: ?.*|General photographs\b.*:|This is a (?:pre|post)-project inspection\.)$/i;
  // The Public Assets template has no EXTERNAL and no Elevations: its parts are the headings.
  const bands = i.propertyType === "Public Assets" ? /^(?:EXTERNAL|Elevations)$/ : /^$/;
  return lines.slice(start, end < 0 ? undefined : end).filter((l) => !fixed.test(l) && !bands.test(l));
}
const all = (p, answer) => Object.fromEntries(layout(p).map((k) => [k, answer(k)]));

/** The report page's lines and photos, as CompareWithOriginal.tsx reads them off the screen: a line is the text that stands in one block. */
function linesOf(html) {
  const decode = (t) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  const lines = [], tables = new Set();
  let at = { tag: "div" };
  for (const [, close, tag, attrs, text] of html.replace(/<style[\s\S]*?<\/style>/g, "").matchAll(/<(\/?)([a-z0-9]+)((?:"[^"]*"|[^>"])*)>|([^<]+)/gi)) {
    if (text?.trim()) {
      let el = at;
      while (!/^(?:p|li|div|td|th|h[1-4])$/.test(el.tag)) el = el.up;
      if (lines.at(-1)?.el === el) lines.at(-1).text += decode(text);
      else lines.push({ el, text: decode(text) });
    } else if (close) at = at.up;
    else if (tag === "img") lines.push({ photo: decode(/ src="([^"]*)"/.exec(attrs)[1]) });
    else if (tag && !/^(?:br|hr|input|meta|link|col|wbr)$/.test(tag) && !attrs.endsWith("/")) {
      at = { tag, up: at };
      if (tag === "a" && attrs.includes('href="#')) tables.add(at.up.up);
    }
  }
  return lines.filter((l) => !tables.has(l.el?.up)).map(({ el, ...line }) => line);
}

describe("everything the report page says is in the prior report, and the other way round", () => {
  for (const p of DILAPIDATION) {
    const every = new Map(inspectionFor(p).map((s) => [s.key, s.answers]));
    const full = all(p, (k) => every.get(k));
    const forms = r.formsOf(p.inspectionType, p.propertyType);
    const sets = [["every question answered", full], ...[0, 1, 2].map((v) => [`answers ${v + 1} of 3`, all(p, (k) => walkingAnswers(forms.get(k).fields, v))])];
    for (const [name, answers] of sets) it(`${p.propertyType}, ${name}`, () => {
      const i = inspection(p, answers);
      const made = prior(i);
      assert.doesNotMatch(JSON.stringify(made), /[A-Z]{3,}::/, "no marks of the app's own");
      const held = plain(made.sections.flatMap((s) => [s.group, s.level ?? "", s.parent ?? "", s.title, ...s.paragraphs.map((x) => x.text)]).join(" | "));
      const lines = body(i);
      assert.ok(lines.length > 12, `the page's body was not found: ${lines.length}`);
      assert.deepEqual(lines.filter((l) => plain(l) && !held.includes(plain(l))), [], "on the page, but not in the prior report");
      const page = plain(lines.join(" | "));
      const sentences = texts(made).flatMap((t) => t.split(/(?<=[.:])\s+/)).map(plain).filter(Boolean);
      assert.deepEqual(sentences.filter((s) => !page.includes(s)), [], "in the prior report, but not on the page");
      // (Only the first set has a photo of its own in every place.)
      const taken = i.sections.filter((s) => !/^(?:job-info|description)/.test(s.key)).flatMap((s) => photosIn([s.photos, s.damages]));
      if (answers === full) assert.deepEqual(photosOf(made).sort(), [...new Set(taken)].sort(), "every photo of the body, once");
      assert.equal(made.sections.filter((s) => !s.paragraphs.length && !s.photos.length).length, 0, "no empty section to answer");
    });
  }
});

describe("the parts an inspector answers", () => {
  const damage = (location, photos, more = {}) => ({ damageType: "cracking", location, widthMm: 2, lengthMm: 300, photos, ...more });

  it("House: a side, a structure and a room each on their own, with their own defects and photos; outside, inside, then the notes", () => {
    const rooms = {
      kitchen: { present: "yes", floorLevel: "ground_floor", generalCondition: "fair", photos: [M("k1")], hasDefects: "yes", damages: [damage("the ceiling", [M("k2"), M("k3")])] },
      bathroom: { present: "yes", floorLevel: "1st_floor", generalCondition: "fair", hasDefects: "no" },
    };
    const i = inspection(HOUSE, {
      driveway: { present: "yes", locatedAt: "front_left", material: "concrete", condition: "fair", hasDefects: "yes", damages: [damage("the kerb", [M("d1")])], photos: [M("d0")] },
      fences: { items: { front: { present: "yes", structureType: "timber_paling", condition: "fair" }, rear: { present: "no" } } },
      elevations: { sides: { front: { inScope: "yes", orientation: "north", condition: "fair" } } },
      internal_areas: { rooms },
    });
    i.sections.find((s) => s.key === "notes").reportText = "No access was granted to roof space.";
    // Added by the inspector: listed last in the app, whatever it is.
    i.sections.push({ id: "c1", key: "custom_1", name: "Water tank", reviewStatus: "approved", reportText: "COND::#16a34a::New\n\nThere is a water tank.\n\nPHOTOS::/api/v1/media/t1", answers: {}, fields: {}, photos: [M("t1")], damages: [] });
    const o = outline(prior(i));
    assert.deepEqual(o.map(([title]) => title.replace(/ \(\d\)$/, "")), ["EXTERNAL / Driveway", "EXTERNAL / Fences", "EXTERNAL / Elevations / Front Elevation (north)", "EXTERNAL / Water tank", "INTERNAL / Ground Floor / Kitchen, Living and Dining", "INTERNAL / First Floor / Bathroom", "NOTES / Notes"]);
    assert.deepEqual(o.find(([t]) => /Kitchen/.test(t)).slice(1).map((t) => t.replace(/(the ceiling), .*(long)\./, "$1 ...")), ["overview: It is in fair condition. (1)", "item: At the ceiling ... (2)"]);
    assert.deepEqual(o.find(([t]) => /Water tank/.test(t)), ["EXTERNAL / Water tank", "overview: There is a water tank. (1)"]);
    const driveway = o.find(([t]) => /Driveway/.test(t));
    assert.equal(driveway.filter((t) => /kerb/.test(t)).length, 1, "a defect once");
    assert.match(driveway.at(-1), /^item: At the kerb, there is a crack.* 2 millimetres wide and 300 millimetres long\. \(1\)$/);
    assert.equal(new Set(o.map(([t]) => t)).size, o.length);
  });

  it("House: the disclaimer the page prints under a pool is part of the pool, and only printed; without a pool there is none", () => {
    const pool = inspectionFor(HOUSE).find((s) => s.key.startsWith("pool"));
    const withOne = (answers) => prior(inspection(HOUSE, { driveway: { present: "yes", material: "concrete", condition: "fair" }, [pool.key]: answers })).sections.filter((s) => s.paragraphs.some((x) => x.kind === "info"));
    const [section, ...more] = withOne(pool.answers);
    assert.deepEqual([more.length, section.paragraphs.slice(-2).map((x) => [x.kind, x.text.slice(0, 31)])], [0, [["info", "Pool and Spa Safety Disclaimer"], ["info", "The Houspect building inspector"]]]);
    assert.ok(section.paragraphs.length > 2 && section.paragraphs.slice(0, -2).every((x) => x.kind !== "info"), "the pool itself is answered");
    assert.deepEqual(withOne({ present: "no" }), []);
  });

  it("Commercial: its parts inside are groups of their own within INTERNAL, and an area's floor stands under it", () => {
    const every = Object.fromEntries(["internal_areas", "pool_spa"].map((k) => [k, inspectionFor(COMMERCIAL).find((s) => s.key === k).answers]));
    const WALLS = "WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS AND DOORS";
    const made = prior(inspection(COMMERCIAL, { driveway: { present: "yes", material: "concrete", condition: "fair" }, ...every }));
    assert.deepEqual([...new Set(made.sections.map((s) => `${s.band ?? "-"} / ${s.group}`))], [
      "- / EXTERNAL", "- / INTERNAL", `INTERNAL / ${WALLS}`, "INTERNAL / WAREHOUSE AND PRODUCTION AREAS - FLOORS", "INTERNAL / WAREHOUSE ROOF UNDERSIDE AND FRAME", "INTERNAL / OFFICES AND STAFF FACILITIES",
    ]);
    assert.ok(!made.sections.some((s) => s.parent), "a part is not also the area its rooms stand in");
    // What stands right under INTERNAL has no heading there: the band's name, which is not printed again.
    assert.deepEqual(made.sections.filter((s) => s.group === "INTERNAL").map((s) => s.title), ["INTERNAL"]);
    const walk = r.formsOf(COMMERCIAL.inspectionType, COMMERCIAL.propertyType).get("internal_areas").fields;
    const floors = prior(inspection(COMMERCIAL, { internal_areas: walkingAnswers(walk, 0) })).sections.filter((s) => s.group === WALLS);
    assert.deepEqual(floors.map((s) => [s.title, s.level, s.levelBelow]), [["Warehouse", "Mezzanine", true], ["Production Area", "Ground Floor", true]]);
  });

  it("Apartment: the retaining walls print on under the fences' heading, so they are one section; each photo stays with its words", () => {
    const every = (k) => inspectionFor(APARTMENT).find((s) => s.key === k).answers;
    const i = inspection(APARTMENT, { fences: every("fences"), retaining_walls: every("retaining_walls") });
    const made = prior(i).sections.filter((s) => s.group === "EXTERNAL");
    assert.deepEqual(made.map((s) => s.title), ["Fences and Retaining Walls"]);
    const words = made[0].paragraphs.map((p) => p.text).join(" ");
    assert.match(words, /fence/i);
    assert.match(words, /retaining wall/i);
    const taken = i.sections.filter((s) => /^(?:fences|retaining)/.test(s.key)).flatMap((s) => photosIn([s.photos, s.damages]));
    assert.deepEqual(photosOf({ sections: made }).sort(), [...new Set(taken)].sort());
  });

  it("the property's own facts, the date of its report, and the scope in paragraphs", () => {
    const i = inspection(HOUSE, { description: { constructionIs: "double_storey_house", facing: "north" }, "job-info": { clientName: "Example Builders", ownerName: "Jo Owner" }, driveway: { present: "yes", material: "concrete", condition: "fair" } });
    const p = prior(i, null, "6 January 2027");
    assert.deepEqual([p.originalJobNo, p.originalDateText, p.originalInspector, p.client], ["V260001", "Tuesday, 22 December 2026", "Sam Lee", "Example Builders"]);
    assert.equal(p.meta.reportDateText, "6 January 2027");
    assert.match(p.meta.descriptionOverview, /double storey house/);
    assert.equal(prior(i).meta.reportDateText, undefined, "not guessed when no final report was uploaded: the office types it in");
  });

  it("Public Assets: its parts are the headings, and where a survey starts is only printed", () => {
    const part = (partName, more) => ({ partName, itemsPresent: ["item1"], startPoint: "the south end", ...more });
    const full = inspectionFor(PUBLIC).find((s) => s.key === "elevations").answers.parts[0];
    const i = inspection(PUBLIC, { elevations: { parts: [{ ...full, partName: "Part A: Frontage to project site" }, { ...full, ...part("Part B: Laneway"), itemsPresent: full.itemsPresent }] } });
    const made = prior(i);
    assert.deepEqual([...new Set(made.sections.map((s) => s.group))].filter((g) => g !== "NOTES"), ["PART A: FRONTAGE TO PROJECT SITE", "PART B: LANEWAY"]);
    const walks = made.sections.flatMap((s) => s.paragraphs.filter((x) => x.kind === "info").map((x) => [s.group, s.paragraphs.indexOf(x), x.text.split(" ").slice(0, 3).join(" ")]));
    assert.deepEqual(walks, ["PART A: FRONTAGE TO PROJECT SITE", "PART B: LANEWAY"].flatMap((g) => [[g, 0, "The road /"], [g, 1, "The following observations"]]), "above the first heading of its part");
    assert.ok(!made.sections.some((s) => s.paragraphs.every((x) => x.kind === "info") && s.paragraphs.length), "never a section with nothing to answer");
  });

  it("Public Assets: the inspector's sketch of the site is the picture the template prints under the scope", () => {
    const parts = inspectionFor(PUBLIC).find((s) => s.key === "elevations").answers;
    const of = (p, extra) => prior(inspection(p, { description: { siteSketch: [M("map"), M("spare")], siteAssetsOverview: [M("street")] }, ...(p === PUBLIC ? { elevations: parts } : { driveway: { present: "yes" } }) }, extra)).meta.siteImages?.map((x) => x.url);
    assert.deepEqual(of(PUBLIC), [M("map"), M("spare")]);
    assert.deepEqual(of(PUBLIC, { sectionExtra: { description: { excludedPhotoUrls: [M("spare")] } } }), [M("map")], "not one left out of that report");
    assert.equal(of(HOUSE), undefined);
  });

  it("the notes are a section too, without the line that is about that inspection only", () => {
    const i = inspection(HOUSE, { driveway: { present: "yes", material: "concrete", condition: "fair" } });
    const notes = i.sections.find((s) => s.key === "notes");
    Object.assign(notes, { reportText: "This is a pre-project inspection.\n\nNo access was granted to roof space.\n\nOwner mentioned a leak.", photos: [M("n1")], damages: [] });
    assert.deepEqual(outline(prior(i)).at(-1), ["NOTES / Notes (1)", "item: No access was granted to roof space.", "item: Owner mentioned a leak."]);
    notes.reportText = "This is a post-project inspection.";
    notes.photos = [];
    assert.ok(!prior(i).sections.some((s) => s.group === "NOTES"));
  });

  it("a photo left out of the report, or deleted, is not in it", () => {
    const gone = "0c9f3a52-6b1e-4d8f-9a37-5e2d7c1b8f40";
    const answers = { driveway: { present: "yes", material: "concrete", condition: "fair", photos: [M("a"), M("b"), M(gone)], hasDefects: "yes", damages: [damage("the kerb", [M("d")])] } };
    const i = inspection(HOUSE, answers, { deletedPhotoIds: [gone], sectionExtra: { driveway: { excludedPhotoUrls: [M("b"), M("d")] } } });
    assert.deepEqual(photosOf(prior(i)), [M("a")]);
  });

  it("a section the reviewer has not approved is still part of it: the prior report is what was found", () => {
    const i = inspection(COMMERCIAL, { driveway: { present: "yes", material: "concrete", condition: "fair" } }, { sectionExtra: { driveway: { reviewStatus: "pending" } } });
    assert.ok(prior(i).sections.some((s) => /Driveway/.test(s.title)));
  });
});

// A house inspected twice: the first report, and its post-dilapidation.
const para = (id, kind, text, over = {}) => ({ id, kind, text, photoRefs: [], photos: [{ id: `old-${id}`, url: `/api/v1/media/old-${id}`, page: 2 }], ...over });
const sec = (id, group, title, paragraphs, over = {}) => ({ id, group, title, notInspected: false, photos: [], pages: [3], photoRef: "Please refer to Photographs 1 to 9.", paragraphs, ...over });
const first = {
  originalJobNo: "V250001", originalDateText: "Monday, 3 March 2025",
  meta: { scope: "The project works are next door.\nThe scope for inspection is external.", descriptionOverview: "The property is a house.", reportDateText: "10 March 2025", siteImages: [{ id: "site", url: "/api/v1/media/site", page: 0 }] },
  sections: [
    sec("f", "EXTERNAL", "Fences", [para("f1", "overview", "The front fence is in fair condition. Please refer to Photographs 1 to 3."), para("f2", "item", "At the gate there is a crack."), para("f3", "not_inspected", "The rear fence could not be inspected.")], { obscuredBy: "plants" }),
    sec("k", "INTERNAL", "Kitchen", [para("k1", "overview", "It is in fair condition.")], { level: "Ground Floor" }),
    sec("g", "INTERNAL", "Internal Areas: general photographs", [], { photos: [{ id: "old-g", url: "/api/v1/media/old-g", page: 0 }] }), // not taken again
    sec("n", "NOTES", "NOTES", [para("n1", "item", "The owner mentioned a leak.")]),
  ],
};
const pd = (id, name, answers) => ({ id: `s-${id}`, key: `pd_${id}`, name, reviewStatus: "approved", reportText: "x", fields: {}, answers: { baselineSectionId: id, ...answers }, photos: [], damages: [] });
const second = {
  ...inspection(HOUSE, {}), baselineReportId: "o1",
  sections: [
    { id: "j", key: "job-info", name: "Job Information", reviewStatus: "approved", reportText: "", fields: JOB, answers: JOB, photos: [], damages: [] },
    pd("description", "Description", { paragraphs: { description: { status: "changed", note: "the house has been painted" } } }),
    pd("f", "Fences", {
      obscuredBy: "a trailer", sectionPhotos: [M("s")],
      paragraphs: { f1: { status: "no_change", photos: [M("a")] }, f2: { status: "changed", note: "the crack is now 3 millimetres wide" }, f3: { status: "inspected_now", note: "the rear fence is in fair condition" } },
      newObservations: [{ id: "o", location: "Left-hand side", defectType: "__other__:loose palings", preExisting: "no", photos: [M("b")] }],
    }),
    pd("k", "Kitchen", { paragraphs: { k1: { status: "not_accessible", note: "" } } }),
    pd("g", "Internal Areas: general photographs", { paragraphs: {} }),
    pd("n", "NOTES", { paragraphs: { n1: { status: "repaired" } } }),
    { id: "c", key: "custom_new shed", name: "New shed", reviewStatus: "approved", reportText: "There is a shed. It is in fair condition.", fields: {}, answers: {}, photos: [], damages: [] },
    { id: "e", key: "notes", name: "Notes", reviewStatus: "approved", reportText: "This is a post-project inspection.\n\nThe side gate was locked.", fields: {}, answers: {}, photos: [], damages: [] },
  ],
};

describe("an inspection that is a post-dilapidation itself: the new job is the 3rd inspection", () => {
  const made = prior(second, first, "5 January 2027");
  const rows = made.sections.map((s) => [[s.group, s.level, s.title].filter(Boolean).join(" / "), ...s.paragraphs.map((x) => [x.kind, x.text, x.priorUpdate ?? "", x.photos.map((q) => q.id).join()])]);

  it("each paragraph of the first report, word for word, with the 2nd inspection's update and photos beside it", () => {
    assert.deepEqual(rows[0], ["EXTERNAL / Fences",
      ["overview", "The front fence is in fair condition. Please refer to Photographs 1 to 3.", "No visible significant change except for two items. Sections were obscured by a trailer.", "a"],
      ["item", "At the gate there is a crack.", "The crack is now 3 millimetres wide.", ""],
      ["overview", "The rear fence could not be inspected.", "The rear fence is in fair condition.", ""], // there is something to compare with now
      ["item", "", "At the left-hand side there are loose palings.", "b"], // first seen at the 2nd inspection: no wording of the first
    ]);
    assert.deepEqual([made.sections[0].photos.map((x) => x.id), made.sections[0].photoRef], [["s"], undefined]);
    assert.deepEqual(rows[2], ["INTERNAL / Ground Floor / Kitchen", ["not_inspected", "It is in fair condition.", "Not accessible at the time of this inspection.", ""]]);
  });

  it("an area and a note of the 2nd inspection's own are its updates too; one NOTES section, last", () => {
    assert.deepEqual(rows[1].slice(0, 2), ["EXTERNAL / New shed", ["overview", "", "There is a shed. It is in fair condition.", ""]]);
    assert.deepEqual(rows.at(-1), ["NOTES / NOTES", ["item", "The owner mentioned a leak.", "Repaired.", ""], ["item", "", "The side gate was locked.", ""]]);
    assert.equal(rows.length, 4);
  });

  it("areas added at the 2nd inspection keep their own names and place, for every property type", () => {
    const custom = (key, name, reportText) => ({ id: key, key: `custom_${key}`, name, reviewStatus: "approved", reportText, fields: {}, answers: {}, photos: [M(key)], damages: [] });
    const added = [custom("bin_store", "Bin store", "There is a bin store at the rear."), custom("unit_4", "Unit 4 - Living room", "There is a crack at the window.")];
    for (const [p, outside, inside] of [[HOUSE, "EXTERNAL", "INTERNAL"], [APARTMENT, "EXTERNAL", "INTERNAL"], [COMMERCIAL, "EXTERNAL", "INTERNAL"], [PUBLIC, "PUBLIC ASSETS", "PUBLIC ASSETS"]]) {
      const i = inspection(p, {});
      const q = prior({ ...i, baselineReportId: "o1", sections: [i.sections[0], ...added] }, { ...first, sections: [] });
      assert.deepEqual(q.sections.map((s) => [s.group, s.title, s.paragraphs.map((x) => x.priorUpdate).join(" "), photosOf({ sections: [s] }).length]), [
        [outside, "Bin store", "There is a bin store at the rear.", 1], [inside, "Unit 4 - Living room", "There is a crack at the window.", 1],
      ], p.propertyType);
    }
  });

  it("the first report is named, and its scope, description and picture of the site are kept", () => {
    assert.deepEqual(made.meta, {
      reportDateText: "5 January 2027",
      scope: "The project works are next door.\nThe scope for inspection is external.",
      siteImages: first.meta.siteImages,
      descriptionOverview: "The property is a house.",
      descriptionPriorUpdate: "The house has been painted.",
      firstReport: { jobNo: "V250001", dateText: "Monday, 3 March 2025", reportDateText: "10 March 2025" },
    });
  });

  it("with photos beside the original ones, new defects, a changed scope and limitations", () => {
    const answers = {
      form: 2, obscuredNow: ["Vegetation"],
      paragraphs: { f1: { status: "changed", note: "wider now", moreNotes: ["the gate is new"], after: { "old-f1": [M("a")] }, photos: [M("c")] }, f2: { status: "changed" }, f3: { status: "not_accessible" } },
      newObservations: [{ id: "end", location: "Letterbox", defectType: "Missing", preExisting: "no", photos: [M("e")] }, { id: "o", paragraphId: "f2", location: "Left-hand side", defectType: "Crack", preExisting: "no", photos: [M("b")] }],
    };
    const about = { form: 2, scope: "different", scopeNote: "no access was given to unit 4", limitations: "yes", limitationsNote: "the shed was locked" };
    const [job, , , ...others] = second.sections;
    const extras = { scopeChanges: "The rear fence is added.", clientConcerns: "Cracks near the gate" };
    const p = prior({ ...second, sections: [job, pd("description", "Description", about), pd("f", "Fences", answers), ...others] }, { ...first, meta: { ...first.meta, extras } });
    assert.deepEqual(p.sections[0].paragraphs.map((x) => [x.kind, x.text, x.priorUpdate ?? "", x.photos.map((q) => q.id).join()]), [
      ["overview", "The front fence is in fair condition. Please refer to Photographs 1 to 3.", "Wider now. The gate is new. Sections were obscured by vegetation.", "a,c"],
      ["item", "At the gate there is a crack.", "", ""],
      ["item", "", "At the left-hand side there is a crack.", "b"], // where it stood: right after what it was recorded with
      ["not_inspected", "The rear fence could not be inspected.", "Not accessible at the time of this inspection.", ""],
      ["item", "", "At the letterbox an item is missing.", "e"],
    ]);
    assert.equal(p.meta.scope, `${first.meta.scope}\n\nThe rear fence is added.\n\nNo access was given to unit 4.`);
    assert.deepEqual([p.meta.descriptionPriorUpdate, p.meta.extras], [undefined, undefined], "what was asked for that job is not this one's");
    assert.deepEqual(p.sections.at(-1).paragraphs.map((x) => [x.text, x.priorUpdate]), [["The owner mentioned a leak.", "Repaired."], ["", "The shed was locked."], ["", "The side gate was locked."]]);
    assert.doesNotMatch(JSON.stringify(p), /Cracks near/);
  });

  it("from the 4th inspection on, the earlier update joins the initial wording with its date", () => {
    const items = "The most significant items are:";
    const paths = { ...made.sections[0], paragraphs: [{ ...para("x", "overview", `The path is worn. ${items}`), priorUpdate: "No visible significant change." }] };
    assert.equal(prior({ ...second, sections: [] }, { ...made, sections: [paths] }).sections[0].paragraphs[0].text, `The path is worn. 22 December 2026. No visible significant change. ${items}`);
    const p = prior({ ...second, sections: second.sections.slice(0, 1) }, { originalJobNo: made.originalJobNo, originalDateText: made.originalDateText, meta: made.meta, sections: made.sections });
    assert.equal(p.sections[0].paragraphs[1].text, "At the gate there is a crack. 22 December 2026. The crack is now 3 millimetres wide.");
    assert.equal(p.sections[0].paragraphs[3].text, "22 December 2026. At the left-hand side there are loose palings.");
  });
});

// "Compare with original" on the check page: the original is shown beside the parts, and goes to the one that is asked for.
describe("each part is found again in the original (findInOriginal.ts)", () => {
  const n = (t = "") => plain(t).replace(/[^\p{L}\p{N}]+/gu, "");
  /** Where each section and paragraph is found, with the words of that line. */
  const find = (lines, sections) => sections.map((s) => {
    const at = lineOf(lines, sections, s.id);
    return { s, at, line: lines[at], paragraphs: s.paragraphs.map((p) => ({ p, at: lineOf(lines, sections, s.id, p.id) })).map((x) => ({ ...x, line: lines[x.at] })) };
  });
  const holds = (line, text) => n(line?.text).startsWith(n(text).slice(0, 50)) || n(text).startsWith(n(line?.text) || "-");

  for (const p of DILAPIDATION) {
    const every = new Map(inspectionFor(p).map((s) => [s.key, s.answers]));
    const forms = r.formsOf(p.inspectionType, p.propertyType);
    // (The walking answers use one photo in many places; here each has its own, as in an inspection.)
    const own = (k, a) => JSON.parse(JSON.stringify(a ?? {}).replace(/\/media\//g, `/media/${k}-`));
    for (const [name, answer] of [["every question answered", (k) => every.get(k)], ...[0, 1, 2].map((v) => [`answers ${v + 1} of 3`, (k) => own(k, walkingAnswers(forms.get(k).fields, v))])]) it(`${p.propertyType}, ${name}`, () => {
      const i = inspection(p, all(p, answer));
      const lines = linesOf(r.renderInspection(i));
      const found = find(lines, prior(i).sections);
      const headings = new Set(lines.map((l) => n(l.text)));
      assert.deepEqual(found.filter((f) => (headings.has(n(f.s.title)) ? n(f.line?.text) !== n(f.s.title) : f.at < 0)).map((f) => [f.s.title, f.line]), [], "a section: at its heading, when it has one");
      assert.deepEqual(found.flatMap((f) => f.paragraphs).filter((x) => n(x.p.text).length >= 15 && !holds(x.line, x.p.text)).map((x) => [x.p.text, x.line]), [], "a paragraph: at its words");
      assert.ok(found.length > 3 && found.flatMap((f) => f.paragraphs).length > 20);
    });
  }

  const room = (floorLevel, location, id) => ({ present: "yes", floorLevel, generalCondition: "fair", photos: [M(`${id}1`)], hasDefects: "yes", damages: [{ damageType: "cracking", location, widthMm: 2, lengthMm: 300, photos: [M(`${id}2`)] }] });
  const house = inspection(HOUSE, {
    driveway: { present: "yes", locatedAt: "front_left", material: "concrete", condition: "fair", photos: [M("d0")] },
    internal_areas: { rooms: { bathroom: room("ground_floor", "the vanity", "a"), laundry: { ...room("1st_floor", "the shower", "b"), roomName: "Bathroom" } } },
  });
  const page = linesOf(r.renderInspection(house));
  const at = (sections, sectionId, paragraphId) => page[lineOf(page, sections, sectionId, paragraphId)];

  it("two rooms with one name: each its own, and in turn when nothing tells them apart", () => {
    const { sections } = prior(house);
    const rooms = sections.filter((s) => s.title === "Bathroom");
    const [first, second] = rooms.map((s) => lineOf(page, sections, s.id));
    assert.ok(rooms.length === 2 && first < second, `${rooms.length}: ${first}, ${second}`);
    rooms.forEach((s, k) => assert.match(at(sections, s.id, s.paragraphs.at(-1).id).text, [/vanity/, /shower/][k]));
    assert.deepEqual(rooms.map((s) => lineOf(page, sections, s.id, s.paragraphs[0].id)).map((l, k) => l > [first, second][k] && (k === 1 || l < second)), [true, true], "the same words, each in its own room");
    const bare = sections.map((s) => ({ ...s, photos: [], paragraphs: [] }));
    assert.deepEqual(rooms.map((s) => lineOf(page, bare, s.id)), [first, second]);
  });

  it("put right on the check page: renamed, corrected, split, moved; and not one that was added there", () => {
    const { sections } = structuredClone(prior(house));
    const [driveway] = sections, upstairs = sections.findLast((s) => s.title === "Bathroom"), crack = upstairs.paragraphs.at(-1);
    const words = crack.text;
    assert.ok(words.length > 60);
    upstairs.title = "Ensuite";
    // (The room above it says the same of its condition, and is not taken for its start.)
    assert.match(at(sections, upstairs.id).text, /in fair condition/, "without its heading: at its first line");
    assert.ok(lineOf(page, sections, upstairs.id) > lineOf(page, sections, sections.find((s) => s.title === "Bathroom").id), "upstairs, not the room with the same words");
    const alike = page.map((l) => (l.photo ? { photo: M("a1") } : l)), same = sections.map((s) => ({ ...s, photos: [], paragraphs: s.paragraphs.map((p) => ({ ...p, photos: p.photos.map((x) => ({ ...x, url: M("a1") })) })) }));
    assert.equal(lineOf(alike, same, upstairs.id), lineOf(page, sections, upstairs.id), "also when all photos are one picture");
    crack.text = `In the corner: ${words.slice(12)}`;
    assert.match(at(sections, upstairs.id, crack.id).text, /shower/, "its first words changed");
    crack.text = words.slice(20);
    assert.match(at(sections, upstairs.id, crack.id).text, /shower/, "the second half of a paragraph that was split");
    crack.text = "Something else altogether";
    assert.match(at(sections, upstairs.id, crack.id).photo, /b2$/, "its words changed: at its photo");
    crack.text = words;
    upstairs.paragraphs.pop();
    driveway.paragraphs.push(crack);
    assert.match(at(sections, driveway.id, crack.id).text ?? at(sections, driveway.id, crack.id).photo, /shower|b2$/, "moved to another section");
    const added = { id: "new", group: "EXTERNAL", title: "New section", notInspected: false, photos: [], pages: [], paragraphs: [{ id: "p", text: "Written on the check page.", kind: "item", photoRefs: [], photos: [] }] };
    assert.deepEqual([lineOf(page, [...sections, added], "new"), lineOf(page, [...sections, added], "new", "p"), lineOf(page, sections, "not there")], [-1, -1, -1]);
  });

  it("the report of a post-dilapidation, for a 3rd inspection: the initial wording and the updates", () => {
    const lines = linesOf(r.renderBody({ inspection: second, construction: null, prePurchase: null, postDilap: first, header: buildReportHeader(second, undefined) }));
    const found = find(lines, prior(second, first).sections);
    assert.deepEqual(found.map((f) => [f.s.title, f.line?.text]).filter(([title, line]) => n(title) !== n(line)), []);
    assert.deepEqual(found.flatMap((f) => f.paragraphs).filter((x) => !holds(x.line, x.p.text || x.p.priorUpdate)).map((x) => [x.p.text || x.p.priorUpdate, x.line]), []);
  });

  it("a photo is known whatever its link looks like", () => {
    const { sections } = structuredClone(prior(house));
    const [driveway] = sections;
    Object.assign(driveway, { title: "Crossover", paragraphs: [], photos: [{ id: "d0", url: "/api/v1/media/d0?e=1&s=2", page: 0 }] });
    const other = page.map((l) => (l.photo ? { photo: `http://localhost:4000${l.photo}?e=9&s=8` } : l));
    assert.match(other[lineOf(other, sections, driveway.id)].photo, /\/d0\?/);
  });

  it("in a PDF: the page it was read from", () => {
    const photo = (page) => ({ id: `${page}`, url: "", page });
    const para = (id, page, ...photos) => ({ id, text: id, kind: "item", page, photoRefs: [], photos: photos.map(photo) });
    const s = { id: "s", group: "EXTERNAL", title: "Paths", notInspected: false, pages: [4, 5, 9], photos: [photo(5)], paragraphs: [para("a", 4), para("b", 7, 8, 9), para("c")] };
    assert.deepEqual([undefined, "a", "b", "c"].map((p) => pageOf(s, p)), [4, 4, 7, 9]);
    // Read before the page was kept: at its first photo, else where the photos before it end.
    const before = { ...s, paragraphs: s.paragraphs.map(({ page, ...p }) => p) };
    assert.deepEqual(["a", "b", "c"].map((p) => pageOf(before, p)), [5, 8, 9]);
    assert.equal(pageOf({ ...s, pages: [], photos: [], paragraphs: [] }), undefined, "added on the check page");
  });
});
