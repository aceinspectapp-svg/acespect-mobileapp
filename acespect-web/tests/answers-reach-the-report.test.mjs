// What the inspector answers on the phone reaches the printed report, and the report states nothing the inspector did not (Dec 2026) --
// Dilapidation, Investigations and Pre-Purchase; the Construction Stage reports are in construction-answers-reach-the-report.test.mjs.
// Read on the report page itself (pages/ReportView.tsx, as the PDF / Word printer sees it) wherever the page is the point: the sentence
// for the items answered N/A was written on 4 Dec 2026 and never put on the page of these reports.
//
// Run with: npm test
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pageText, reportPageRenderer } from "./fixtures/render-report-page.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const r = await reportPageRenderer(webRoot);
after(() => r.close());
const { flattenSectionToDraft, isGateSatisfied } = await r.server.ssrLoadModule("/src/web/templateFields.ts");
const { wordingFor } = await r.server.ssrLoadModule("/src/web/wording/registry.ts");
const { notApplicableItems } = await r.server.ssrLoadModule("/src/web/notApplicable.ts");
const { prePurchaseSectionText, withSafetyIssues } = await r.server.ssrLoadModule("/src/web/prepurchase/PrePurchaseReport.tsx");

const P = (inspectionType, propertyType) => ({ inspectionType, propertyType });
const HOUSE = P("dilapidation", "residential_house");
const COMMERCIAL = P("dilapidation", "commercial_properties");
const APARTMENT = P("dilapidation", "apartment");
const PUBLIC = P("dilapidation", "public_assets");
const INVESTIGATIONS = ["residential_house", "commercial_properties", "apartment"].map((p) => P("investigations", p));
const PPI_HOUSE = P("pre_purchase", "residential_house");
const PPI_APARTMENT = P("pre_purchase", "apartment");
const nameOf = (p) => `${p.inspectionType}/${p.propertyType}`;

const NA = "not_applicable_scope";
const SATISFACTORY = "satisfactory_with_typical_wear_and_tear";
const JOB = { clientName: "Sam", inspectionDate: "2026-12-22", jobNumber: "J-1" };
const formOf = (p, key) => r.formsOf(p.inspectionType, p.propertyType).get(key);
/** The printed page's lines for these answers (by section key). */
const page = (p, answers, { job = {}, photos, ...extra } = {}) => pageText(r.render(p, { ...answers, "job-info": { ...JOB, ...job } }, photos, extra));
/** One section's own text, paragraph by paragraph. */
const said = (p, key, answers) => flattenSectionToDraft(formOf(p, key).fields, answers, key, p).reportText.split("\n\n").filter(Boolean);
const WAREHOUSE = { constructionIs: ["warehouse"] }; // (Dilapidation / Commercial, Description)
const each = (keys, answer) => Object.fromEntries(keys.map((k) => [k, typeof answer === "function" ? answer(k) : answer]));
const SIDES = ["front", "left", "rear", "right"];

describe("a defect saved without a type is a defect, not a crack", () => {
  const untyped = [{ location: "near the gate", notes: "Loose bricks" }];
  it("Dilapidation / House, in the sentence and in the Condition Summary", () => {
    const lines = page(HOUSE, { driveway: { present: "yes", locatedAt: "front_left", material: "concrete", condition: "fair", hasDefects: "yes", damages: untyped } });
    assert.ok(lines.includes("Near the gate, there is a defect. Loose bricks."));
    assert.ok(lines.includes("Defect near the gate"));
    assert.ok(!lines.some((l) => /near the gate.*crack|crack.*near the gate/i.test(l)));
  });
  it("the other Dilapidation reports, each in its own sentence", () => {
    const fence = { items: { front: { present: "yes", hasDefects: "yes", condition: "fair", damages: untyped } } };
    assert.ok(said(COMMERCIAL, "fences", fence).includes("DEFECT::0::Near the gate, there is a defect."));
    assert.ok(said(APARTMENT, "fences", fence).includes("DEFECT::0::A defect near the gate. Loose bricks."));
    const part = { partName: "Part A", itemsPresent: ["item3"], guardRails: "yes", guardRailsDamages: untyped };
    assert.ok(said(PUBLIC, "elevations", { parts: [part] }).some((l) => l.endsWith("Near the gate, there is a defect. Loose bricks.")));
  });
  for (const p of INVESTIGATIONS) it(nameOf(p), () => {
    const lines = said(p, "driveway", { items: [{ location: "front", material: "concrete", condition: "fair", notableDamage: "yes", damages: untyped }] });
    assert.ok(lines.includes("DEFECT::0::Near the gate there is a defect. Loose bricks."), lines.join(" | "));
  });
  it("a recorded crack, and a defect that still holds a crack's own answers, stay cracks", () => {
    const fence = (damage) => said(HOUSE, "fences", { items: { front: { present: "yes", hasDefects: "yes", condition: "fair", damages: [damage] } } });
    assert.ok(fence({ location: "the gate", damageType: "cracking" }).includes("DEFECT::0::At the gate, there is a crack."));
    assert.ok(fence({ location: "the post", crackStartLocation: "the top" }).some((l) => /^DEFECT::0::At the post, there is a crack starting at the top\./.test(l)));
  });
});

describe('"Was it inspected? No" is said', () => {
  it("Dilapidation / House: elevations and roof", () => {
    const elevations = said(HOUSE, "elevations", { sides: { front: { inScope: "yes", orientation: "north", condition: "fair" }, left: { inScope: "no", condition: "poor", notes: "typed before" }, right: { inScope: "yes", condition: SATISFACTORY } } });
    const at = elevations.indexOf("ROOMHEAD::Left Elevation");
    assert.equal(elevations[at + 1], "The left elevation was not inspected.");
    assert.ok(!elevations.join(" ").includes("typed before"), "what was filled in before is hidden on the form");
    assert.deepEqual(said(HOUSE, "roof_chimneys", { sections: { upper: { inScope: "no" }, lower: { inScope: "no" } } }), ["The roof covering was not inspected.", "The lower level roofing was not inspected."]);
  });
  it("Dilapidation / House: a single storey house has no lower level roofing to speak of", () => {
    const roof = { sections: { upper: { inScope: "yes", coveringType: ["tile"], condition: "fair" }, lower: { inScope: "no" } } };
    const line = "The lower level roofing was not inspected.";
    assert.ok(page(HOUSE, { description: { constructionIs: "double_storey_house" }, roof_chimneys: roof }).includes(line));
    assert.ok(!page(HOUSE, { description: { constructionIs: "single_storey_house" }, roof_chimneys: roof }).includes(line));
  });
  it("Dilapidation / Commercial: a renamed elevation by its own name", () => {
    assert.deepEqual(said(COMMERCIAL, "elevations", { sides: { left: { inScope: "no" }, right: { inScope: "no", elevationName: "Loading bay side" } } }), [
      "ROOMHEAD::Left Elevation", "The left elevation was not inspected.",
      "ROOMHEAD::Loading bay side", "The loading bay side elevation was not inspected.",
    ]);
  });
  for (const p of INVESTIGATIONS) it(`${nameOf(p)}: "Available for Inspection? No"`, () => {
    assert.deepEqual(said(p, "elevations", { sides: { left: { available: "no" } } }), ["ROOMHEAD::Left Elevation", "The left elevation was not available for inspection."]);
    assert.deepEqual(said(p, "roof_chimneys", { sections: { upper: { available: "no" }, lower: { available: "no" } } }), ["The roof covering was not available for inspection.", "The lower roof covering was not available for inspection."]);
  });
});

describe('"N/A" is not "No"', () => {
  const LIMITS = "not applicable to this inspection due to the inspection limitations.";
  // Each report type with this Description page: a whole section, or some of a section's items, answered N/A.
  const HOUSE_IS = { constructionIs: "double_storey_house" };
  const NA_CASES = [
    [HOUSE, { description: HOUSE_IS, pool_spa: { present: NA } }, `Pool / Spa was ${LIMITS}`],
    [HOUSE, { description: HOUSE_IS, elevations: { sides: { rear: { inScope: NA } } } }, `Elevations (Rear) were ${LIMITS}`],
    [COMMERCIAL, { description: WAREHOUSE, fences: { items: { front: { present: NA } } } }, `Fences (Front) were ${LIMITS}`],
    [APARTMENT, { description: { facing: "north" }, fences: { items: { front: { present: NA }, left: { present: NA } } } }, `Fences (Front and Left) were ${LIMITS}`],
    [PPI_HOUSE, { description: { safetyIssues: "yes" }, pool_spa: { present: NA } }, `Pool / Spa was ${LIMITS}`],
    ...INVESTIGATIONS.map((p) => [p, { description: {}, elevations: { sides: { rear: { available: NA } } } }, `Elevations (Rear) were ${LIMITS}`]),
  ];
  for (const [p, answers, sentence] of NA_CASES) it(`${nameOf(p)}: the page says "${sentence}" once, in the Scope of Inspection`, () => {
    const lines = page(p, answers);
    assert.deepEqual(lines.filter((l) => l.includes(LIMITS)), [sentence]);
    const at = lines.indexOf(sentence);
    assert.ok(lines.slice(0, at).some((l) => /^Scope of Inspection/i.test(l)), "under its heading");
    assert.ok(lines.slice(at).some((l) => /^Selected photographs/i.test(l)), "before the rest of the page");
  });
  it("names the items in the form's order, whatever order the database gives them back in", () => {
    const fromDatabase = (keys) => Object.fromEntries([...keys].sort((a, b) => a.length - b.length || (a < b ? -1 : 1)).map((k) => [k, { present: NA }])); // as Postgres keeps them
    let groups = 0;
    for (const p of [HOUSE, COMMERCIAL, APARTMENT, PUBLIC, ...INVESTIGATIONS, PPI_HOUSE, PPI_APARTMENT, P("pre_purchase", "commercial_properties")]) for (const t of r.formsOf(p.inspectionType, p.propertyType).values()) for (const f of t.fields) {
      const tabs = (f.repeat?.fixedInstances ?? []).map((x) => x.key);
      if (!["front", "garage", "upper"].includes(tabs[0])) continue; // sides, garages and sheds, roofs
      groups += 1;
      const names = tabs.map((k) => k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, " "));
      assert.deepEqual(notApplicableItems([{ name: t.name, answers: { [f.key]: fromDatabase(tabs) } }]), [`${t.name} (${names.slice(0, -1).join(", ")} and ${names.at(-1)})`], `${nameOf(p)} ${t.sectionKey}`);
    }
    assert.ok(groups >= 20, `only ${groups} groups of tabs found on the forms`);
    assert.deepEqual(notApplicableItems([{ name: "Internal Areas", answers: { rooms: fromDatabase(["other", "kitchen", "living_room", "front_entry_hallway"]) } }]), ["Internal Areas (Front entry and hallway, Living room, Kitchen and Other area)"]);
  });
  it("no N/A answer, no sentence", () => assert.ok(!page(HOUSE, { description: HOUSE_IS, pool_spa: { present: "no" } }).some((l) => l.includes(LIMITS))));

  it("with every item N/A, the report does not say there is none", () => {
    assert.ok(!page(HOUSE, { fences: { items: each(SIDES, { present: NA }) } }).some((l) => /There are no fences|There is no .*fence/.test(l)));
    assert.deepEqual(said(HOUSE, "garage_carport_sheds", { structures: each(["garage", "carport", "shed", "granny_flat"], { present: NA }) }), []);
    assert.deepEqual(said(COMMERCIAL, "paving_paths", { areas: each(SIDES, { present: NA }) }), []);
  });
  it("with some N/A, only the items answered No are said not to be there", () => {
    const but = (key, na = NA) => (k) => ({ present: k === key ? na : "no" });
    assert.deepEqual(said(HOUSE, "fences", { items: each(SIDES, but("front")) }), ["There is no left-hand fence.", "There is no rear fence.", "There is no right-hand fence."]);
    assert.deepEqual(said(HOUSE, "garage_carport_sheds", { structures: each(["garage", "carport", "shed"], but("garage")) }), ["There is no carport or shed to the property."]);
    assert.deepEqual(said(HOUSE, "paving_paths", { areas: each(["front", "left", "rear"], but("front")) }), ["There is no paving to the left-hand side or rear of the block."]);
    assert.deepEqual(said(COMMERCIAL, "garage_carport_sheds", { structures: each(["garage", "sheds", "loading_dock"], but("garage")) }), ["There is no shed or loading dock to the property."]);
  });
  it("every item answered No still reads as before", () => {
    const none = { present: "no" };
    assert.deepEqual(said(HOUSE, "fences", { items: each(SIDES, none) }), ["There are no fences surrounding this property."]);
    assert.deepEqual(said(HOUSE, "garage_carport_sheds", { structures: each(["garage", "carport", "shed"], none) }), ["There is no garage, carport or shed to the property."]);
  });
});

describe("what Job Information asks about the property", () => {
  const JOB_NAMES = { businessName: "Smith Dental" };
  it('Dilapidation / House: the business name, "signed as" in the description', () => {
    const lines = (job) => page(HOUSE, { description: { constructionIs: "double_storey_house" } }, { job });
    assert.ok(lines(JOB_NAMES).includes("The property is a double storey house signed as Smith Dental."));
    for (const nothing of ["", "N/A", "n/a", "None", "-"]) assert.ok(lines({ businessName: nothing }).includes("The property is a double storey house."), nothing);
  });
  it("Dilapidation / Commercial: the same, also when those words stand further on in the description", () => {
    assert.ok(page(COMMERCIAL, { description: WAREHOUSE }, { job: { businessName: "Galle Logistics" } }).some((l) => l.startsWith("The property is a warehouse signed as Galle Logistics")));
    const lead = (paragraph, businessName) => wordingFor(COMMERCIAL).descriptionLead(paragraph, { businessName });
    const text = "The property is a warehouse, facing north. The office is used by Galle Logistics.";
    assert.equal(lead(text, "Galle Logistics"), "The property is a warehouse signed as Galle Logistics, facing north. The office is used by Galle Logistics.");
    const typed = "The property is the Galle Logistics warehouse, facing north."; // (a reviewer's own words, the name already said)
    assert.equal(lead(typed, "Galle Logistics"), typed);
  });
  it("Dilapidation / Public Assets: the business name before the address on the cover", () => {
    assert.ok(page(PUBLIC, {}, { job: JOB_NAMES }).includes("Smith Dental, 1 Test St, Testville"));
    assert.ok(page(PUBLIC, {}, { job: { businessName: "N/A" } }).includes("1 Test St, Testville"));
  });
  it("Dilapidation / Apartment: the unit number and building name before the address on the cover, never said twice", () => {
    const job = { unitNumber: "706", buildingName: "Skyline Tower" };
    assert.ok(page(APARTMENT, {}, { job }).includes("Unit 706, Skyline Tower, 1 Test St, Testville"));
    assert.ok(page(APARTMENT, {}, { job, address: "706/12 Smith Street", suburb: "" }).includes("Skyline Tower, 706/12 Smith Street"));
    assert.ok(page(APARTMENT, {}, { job: { ...job, buildingName: "N/A" }, address: "Unit 706, 12 Smith Street", suburb: "" }).includes("Unit 706, 12 Smith Street"));
    assert.ok(page(APARTMENT, {}, { job: { ...job, address: "As the reviewer typed it" } }).includes("As the reviewer typed it"));
  });
});

describe('words typed under "Other"', () => {
  it("Weather: the form asks for them, and the cover prints them", () => {
    for (const p of [APARTMENT, P("construction_stage", "residential_house"), P("construction_stage", "apartment")]) {
      const box = formOf(p, "job-info").fields.find((f) => f.key === "weatherOther");
      assert.ok(box?.required, nameOf(p));
      assert.ok(isGateSatisfied(box, { weather: Array.isArray(box.gate.equalsAny) && p === APARTMENT ? ["other"] : "other" }), nameOf(p));
    }
    assert.ok(page(APARTMENT, {}, { job: { weather: ["overcast", "other"], weatherOther: "Strong wind" } }).some((l) => /Strong wind/.test(l)));
  });
  const part = (extra) => said(PUBLIC, "elevations", { parts: [{ partName: "Part A", startRef: "3m past house 5", endRef: "the corner", itemsPresent: ["item3"], ...extra }] });
  const OTHER = { runsDirection: "item2", surveyStart: "item3", surveyDirection: "item3", surveyEnd: "item3" };
  it("Public Assets: where the road runs, where the survey starts and ends, and which way it goes", () => {
    const boxes = formOf(PUBLIC, "elevations").fields.find((f) => f.key === "parts").itemFields;
    for (const [key, value] of Object.entries(OTHER)) {
      const box = boxes.find((f) => f.key === `${key}Other`);
      assert.ok(box && isGateSatisfied(box, { [key]: value }) && !isGateSatisfied(box, { [key]: "item0" }), key);
    }
    const lines = part({ ...OTHER, roadName: "High Street", runsDirectionOther: "North-east to south-west", surveyStartOther: "North end", surveyDirectionOther: "South", surveyEndOther: "South end" }).join("\n");
    assert.ok(lines.includes("The road / lane runs north-east to south-west."), lines);
    assert.ok(lines.includes("The following observations commenced from High Street at the north end (3m past house 5) and proceeded south to the south end at the corner."), lines);
  });
  it("Public Assets: typed on two lines or with a full stop, still one sentence; nothing typed, as before", () => {
    const lines = part({ ...OTHER, runsDirectionOther: "North then\nturns west.", surveyStartOther: "near the pit.", surveyDirectionOther: "South.", surveyEndOther: "12 High Street." }).join("\n");
    assert.ok(lines.includes("The road / lane runs north then turns west."), lines);
    assert.ok(lines.includes("The following observations commenced from near the pit at 3m past house 5 and proceeded south to 12 High Street at the corner."), lines);
    assert.ok(part({ ...OTHER, roadName: "High Street" }).join("\n").includes("The following observations commenced from High Street at 3m past house 5 and proceeded to the corner."));
  });
  it("Public Assets: the direction a crack runs in", () => {
    const damage = { damageType: "cracking", location: "house no. 7", crackStartLocation: "the drain", direction: "__other__:Towards the kerb" };
    assert.ok(part({ retainingWalls: "yes", retainingWallsDamages: [damage] }).some((l) => l.includes("there is a crack starting at the drain and running towards the kerb.")));
  });
});

// Stand-in sentences (wording/investigations.ts): no wording document has been supplied for Investigations.
describe("Investigations: every answer has a sentence", () => {
  for (const p of INVESTIGATIONS) {
    it(`${nameOf(p)}: driveway, fences, retaining walls, elevations, roof, notes`, () => {
      assert.ok(said(p, "driveway", { items: [{ location: "front", material: "concrete", condition: "fair", notableDamage: "no", safetyHazard: "yes" }] }).some((l) => l.endsWith("Safety hazard observed.")));
      const fences = said(p, "fences", { items: [
        { location: "front", structureType: "colorbond", material: "metal", condition: "fair", notableDamage: "yes" },
        { location: "left", structureType: "timber_paling", material: "timber", condition: "fair", notableDamage: "no" },
        { location: "rear", structureType: "__other__:Picket fence", material: "timber", condition: "poor" },
      ] }).filter((l) => l.startsWith("The "));
      assert.deepEqual(fences, [
        "The front colorbond fence is constructed of metal and is in fair condition. Notable damage observed.",
        "The left fence is constructed of timber paling and is in fair condition.",
        "The rear picket fence is constructed of timber and is in poor condition.",
      ]);
      const walls = said(p, "retaining_walls", { items: [{ location: "front", structureType: "timber_sleeper", material: "timber", condition: "fair", notableDamage: "yes" }, { location: "rear", structureType: "concrete", material: "brick", condition: "poor" }] }).filter((l) => l.startsWith("There "));
      assert.deepEqual(walls, ["There is a timber sleeper retaining wall to the front. It is in fair condition. Notable damage observed.", "There is a concrete retaining wall to the rear, constructed of brick. It is in poor condition."]);
      assert.ok(said(p, "elevations", { sides: { front: { available: "yes", condition: "fair", generalDamage: "multiple" } } }).some((l) => l.endsWith("Multiple areas of damage observed.")));
      const roof = said(p, "roof_chimneys", { sections: { upper: { available: "yes", accessibility: ["inspected_partly_from", "__other__:Ladder at the front only"], coveringType: ["tile"], generalCondition: "poor", generalObservations: ["moss_growth", "debris"] } } });
      assert.ok(roof.includes("The roof covering appears to be in poor condition, constructed of tile. Moss growth and debris noted. The roof was only partly inspected. Access to the roof: Ladder at the front only."), roof.join(" | "));
      assert.ok(said(p, "notes", { postProject: "yes" }).includes("This is a post-project inspection."));
      assert.ok(said(p, "notes", { postProject: "no" }).includes("This is a pre-project inspection."));
    });
    it(`${nameOf(p)}: the Description page prints from its photographs alone, with no fill-in notes`, () => {
      const front = "/api/v1/media/11111111-0000-4000-8000-000000000000";
      const photoKey = formOf(p, "description").fields.find((f) => f.type === "photos").key;
      const html = r.render(p, { "job-info": { ...JOB, usedAsBusiness: "yes" }, description: { [photoKey]: [front] } }, { description: [front] });
      const lines = pageText(html);
      assert.ok(html.includes("11111111-0000-4000-8000-000000000000"), "the front photograph");
      assert.ok(lines.includes("Description and Overview") && lines.includes("Scope of Inspection and Comments"));
      assert.ok(lines.includes("The property is currently being used as a business."));
      assert.ok(!page(p, { description: { [photoKey]: [front] } }, { job: { usedAsBusiness: "no" } }).some((l) => /used as a business/.test(l)));
      for (const answers of [{}, { [photoKey]: [front] }]) assert.ok(!page(p, { description: answers }, { photos: { description: [] } }).some((l) => /^\[?Insert\b|OR insert description/i.test(l)), "no fill-in notes");
    });
  }
});

describe("a defect hidden on the form", () => {
  it("stays out of the report: the list's own question answered No, on every live form", () => {
    let lists = 0;
    for (const p of [HOUSE, COMMERCIAL, APARTMENT, ...INVESTIGATIONS, PPI_HOUSE, PPI_APARTMENT]) for (const [key, form] of r.formsOf(p.inspectionType, p.propertyType)) {
      const at = (fields, wrap) => {
        for (const list of fields.filter((f) => f.type === "damage-list" && f.gate && fields.find((q) => q.key === f.gate.fieldKey)?.type === "yesno")) {
          const question = fields.find((q) => q.key === list.gate.fieldKey);
          const above = question.gate ? { [question.gate.fieldKey]: question.gate.equals ?? question.gate.equalsAny[0] } : {};
          const text = flattenSectionToDraft(form.fields, wrap({ ...above, [question.key]: "no", [list.key]: [{ location: "LEFTOVER", notes: "LEFTOVER" }] }), key, p);
          lists += 1;
          assert.doesNotMatch(text.reportText + JSON.stringify(text.fields.conditionSummary ?? ""), /leftover/i, `${nameOf(p)} ${key} ${list.key}`);
        }
        for (const g of fields.filter((f) => f.type === "repeating-group")) {
          const slot = g.repeat?.fixedInstances?.[0]?.key;
          const open = g.gate ? { [g.gate.fieldKey]: g.gate.equals ?? g.gate.equalsAny[0] } : {};
          at(g.itemFields ?? [], (a) => wrap({ ...open, [g.key]: slot ? { [slot]: a } : [a] }));
        }
      };
      at(form.fields, (a) => a);
    }
    assert.ok(lists > 60, `${lists} lists`);
  });
  it("Pre-Purchase / Apartment: a room's two defect lists both print, each sentence with its own photographs", () => {
    const room = { available: "yes", generalCondition: "poor", hasDamage: "yes", general_damages: [{ location: "the window", damageType: "cracking", photos: ["/api/v1/media/first"] }], damages: [{ location: "the door", damageType: "cracking", photos: ["/api/v1/media/second"] }] };
    const draft = flattenSectionToDraft(formOf(PPI_APARTMENT, "internal_areas").fields, { rooms: { living_room: room, kitchen: { ...room, hasDamage: "no" } } }, "internal_areas", PPI_APARTMENT);
    const sentences = draft.reportText.split("\n\n").map((l) => /^DEFECT::(\d+)::(.*)$/.exec(l)).filter(Boolean);
    assert.equal(sentences.length, 3, "two in the living room, one in the kitchen (its second list was closed again)");
    for (const [, index, sentence] of sentences) assert.deepEqual(draft.damages[Number(index)].photoUrls ?? draft.damages[Number(index)].photos, [/window/.test(sentence) ? "/api/v1/media/first" : "/api/v1/media/second"], sentence);
    const row = draft.fields.conditionSummary.find((x) => /living/i.test(x.subLabel));
    assert.match(row.defectNote, /window.*door/);
  });
});

describe('Pre-Purchase: "Safety issues? Yes", described by the inspector', () => {
  it("House: after the sentence that there were safety issues", () => {
    const lines = page(PPI_HOUSE, { description: { safetyIssues: "yes", safetyIssuesDescribe: "Loose handrail at the rear steps" } });
    assert.ok(lines.includes("There were safety issues at the property. Loose handrail at the rear steps."), lines.filter((l) => /safety issues/i.test(l)).join(" | "));
    assert.ok(!page(PPI_HOUSE, { description: { safetyIssues: "no", safetyIssuesDescribe: "typed before" } }).some((l) => /typed before/.test(l)));
  });
  const notesOf = (job, notes) => withSafetyIssues({ id: "n", key: "notes", name: "Notes", answers: notes }, [{ id: "j", key: "job-info", answers: job }]).answers;
  it("Commercial and Apartment: with the Notes' own safety comments", () => {
    assert.equal(notesOf({ safetyIssues: "yes", safetyIssuesDescribe: "loose handrail\nat the rear steps" }, {}).safety_comments, "Loose handrail at the rear steps.");
    assert.equal(notesOf({ safetyIssues: "yes", safetyIssuesDescribe: "Loose handrail." }, { safety_comments: "No smoke alarm upstairs." }).safety_comments, "Loose handrail.\nNo smoke alarm upstairs.");
    assert.equal(notesOf({ safetyIssues: "no", safetyIssuesDescribe: "typed before" }, { safety_comments: "Own." }).safety_comments, "Own.");
    for (const propertyType of ["commercial_properties", "apartment"]) {
      const p = P("pre_purchase", propertyType);
      const section = { id: "n", key: "notes", name: "Notes", reviewStatus: "approved", reportText: "x", fields: {}, photos: [], damages: [], answers: notesOf({ safetyIssues: "yes", safetyIssuesDescribe: "Loose handrail at the rear steps" }, { safety_comments: "" }) };
      assert.match(prePurchaseSectionText(section, formOf(p, "notes").fields, p).reportText, /Loose handrail at the rear steps\./, nameOf(p));
    }
  });
});
