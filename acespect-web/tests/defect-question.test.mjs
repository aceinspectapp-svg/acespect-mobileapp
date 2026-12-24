// Run with: npm test
// "Any damage / defects?" in Dilapidation House, Commercial, Apartment and Public Assets (client requests 10 and 11, Dec 2026;
// acespect-backend/src/scripts/align-dilap-defects-dec2026.ts), on the website and in the report. The phone apps' side is in their own
// tests/missing.test.mjs.
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestServer } from "./fixtures/vite-test-server.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const server = await createTestServer({ root: webRoot });
after(() => server.close());
const { createElement } = await import("react");
const { renderToStaticMarkup } = await import("react-dom/server");
const web = await server.ssrLoadModule("/src/web/templateFields.ts");
const { asLevel, markOlderForm, withAutoAnswers, describesDamage } = await server.ssrLoadModule("/src/web/defectQuestion.ts");
const { withRetiredFields } = await server.ssrLoadModule("/src/web/retiredFields.ts");
const { toolGroups } = await server.ssrLoadModule("/src/web/photoToolGroups.ts");
const { SectionFieldEditor } = await server.ssrLoadModule("/src/web/components/SectionFieldEditor.tsx");
const read = (p) => JSON.parse(readFileSync(resolve(webRoot, p), "utf8"));
const snap = read("../acespect-backend/prisma/templates-snapshot.json");
const PRE = read("tests/fixtures/dilap-forms-pre-defect-question.json").sections;

// No longer printed in any report (Dec 2026 client feedback, point 2): every check below is that it never appears.
const NONE = "No defects were observed.";
const ASK = "Any damage / defects?";
const REPLACED = ["noDefects", "hasDamage", "notableDamage", "notableCracking"];
const clone = (x) => JSON.parse(JSON.stringify(x));
/** The Construction Stage Defects forms ask "Any defects identified at this stage?" too (construction-defects-question.test.mjs). */
const CONSTRUCTION = new Set(Object.keys(read("tests/fixtures/construction-defects-pre-question.json").sections));
const isConstructionDefects = (t) => CONSTRUCTION.has(`${t.inspectionType}|${t.propertyType}|${t.sectionKey}`);

const FORMS = Object.entries(PRE).map(([id, { fields: old }]) => {
  const [inspectionType, propertyType, key] = id.split("|");
  const now = snap.find((t) => t.inspectionType === inspectionType && t.propertyType === propertyType && t.sectionKey === key).fields;
  return { id, key, propertyType, profile: { inspectionType, propertyType }, old, now };
});
/** Every level that holds a defect list with the question: its fields, and how to put one item's answers in the section. */
const LEVELS = FORMS.flatMap((form) => {
  const levels = [{ fields: form.now, wrap: (a) => a }];
  for (const g of form.now.filter((f) => f.type === "repeating-group")) {
    const fixed = g.repeat?.fixedInstances?.[0]?.key;
    const asList = g.repeat?.presentation === "strip" || !fixed;
    levels.push({ fields: g.itemFields, wrap: (a) => ({ present: "yes", [g.key]: asList ? [a] : { [fixed]: a } }) });
  }
  return levels.flatMap(({ fields, wrap }) =>
    // (A list of its own question: since Dec 24 2026 the Public Assets street lists need a photo in each defect too, with no question.)
    fields.filter((f) => f.type === "damage-list" && f.repeat.requiredInEach && f.repeat.requireWhen?.fieldKey === f.gate?.fieldKey).map((list) => ({ ...form, level: fields, list, q: fields.find((f) => f.key === list.gate.fieldKey), wrap })),
  );
});

const CLEAN = ["no_visible_significant_damage", "typical_weathering", "typical_weathering_and_some_gaps", "satisfactory_to_fair_with_typical_weathering"];
/** Tick-lists with no answer for "nothing": left blank by an item without damage. */
const ONLY_DAMAGE = ["alsoNoted", "details", "defects", "moistureObservations", "roofin_damageSummary", "worstItem"];
/** A plausible item: everything the question depends on answered so it shows, the condition as given, one defect recorded. */
function item({ level, list, q }, condition, extra = {}) {
  const a = {};
  for (const f of level) {
    if (ONLY_DAMAGE.includes(f.key)) continue;
    // Added after the older forms (Dec 24 2026 part 3: the roof's "Comments are based on"): an old inspection has no answer to it.
    if (f.key === "commentsBasedOn") continue;
    if (f.type === "pill-select" || f.type === "color-select" || f.type === "select-tiles") a[f.key] = f.options[0].value;
    else if (f.type === "chip-multiselect") a[f.key] = [(f.options.find((o) => CLEAN.includes(o.value)) ?? f.options[0]).value];
    else if (f.type === "text" || f.type === "textarea") a[f.key] = "sample";
  }
  const open = (f) => {
    if (!f?.gate || f.gate.fieldKey === "__instanceKey") return;
    const on = level.find((x) => x.key === f.gate.fieldKey);
    const value = f.gate.equals ?? f.gate.equalsAny[0];
    a[on.key] = on.type === "chip-multiselect" ? [value] : value;
    open(on);
  };
  open(q);
  // Where the question itself only shows for some conditions (House retaining walls), another one leaves it as opened above.
  const byCondition = q.autoYesWhen && q.gate?.fieldKey === q.autoYesWhen.fieldKey ? q.gate.equalsAny ?? [q.gate.equals] : undefined;
  if (q.autoYesWhen && (!byCondition || byCondition.includes(condition))) a[q.autoYesWhen.fieldKey] = condition;
  return { ...a, [list.key]: [{ location: "front corner", element: "slab", damageType: "impact_damage", notes: "Seen near the tap", photos: ["/api/v1/media/d1"] }], ...extra };
}
const text = (x, answers, fields = x.now) => web.flattenSectionToDraft(fields, answers, x.key, x.profile);
/** Public Assets' reports have only these sections; the rest of its forms are never printed as sentences. */
const worded = (x) => x.propertyType !== "public_assets" || ["elevations", "custom_structure"].includes(x.key);
const name = (x) => `${x.propertyType} ${x.key} ${x.list.key}`;
/** House and Commercial elevations and garages ask these on "Any damage / defects? Yes" only (align-dilap-elevation-items-dec2026.ts). */
const ON_YES_ITEM = /^(cladding|windowsDoors|eaves|downpipesGutters)(Photos)?$/;

describe("the forms", () => {
  it("ask the question above every one of the 51 lists, straight after the condition, and no longer ask the ones it replaced", () => {
    assert.equal(LEVELS.length, 51);
    for (const x of LEVELS) {
      const order = [...x.level].sort((a, b) => a.order - b.order).map((f) => f.key);
      const at = order.indexOf(x.q.key);
      assert.equal(order[at + 1], x.list.key, name(x));
      assert.deepEqual([x.q.label, x.q.required, x.list.repeat.requireWhen], [ASK, true, { fieldKey: x.q.key, equals: ["yes"] }], name(x));
      assert.ok(!order.some((k) => REPLACED.includes(k)), name(x));
      if (!x.key.startsWith("notes")) {
        assert.equal(order[at - 1], x.q.autoYesWhen.fieldKey, name(x));
        assert.deepEqual(x.q.autoYesWhen.equals, ["average", "poor"], name(x));
        const photos = order.findIndex((k) => /(^|_)(photos|widePhotos)$/.test(k) && k.replace(/(photos|widePhotos)$/, "") === x.list.key.replace(/(damages|cracks)$/, ""));
        assert.ok(photos >= 0 && photos < at - 1 + 1 && photos === at - 2, `${name(x)}: photos, condition, question`);
      }
      const inside = Object.fromEntries(x.list.itemFields.map((f) => [f.key, f]));
      assert.deepEqual([inside.notes.label, inside.notes.required, !!inside.photos.required], ["Description", true, false], name(x)); // a photo is optional (Dec 16 2026)
    }
  });
  it("Public Assets' guard rails, retaining walls and bridges details are as they were; no other report type has the question", () => {
    const part = (fields) => fields.find((f) => f.key === "parts").itemFields;
    const pa = FORMS.find((f) => f.id === "dilapidation|public_assets|elevations");
    for (const key of ["guardRailsDamages", "retainingWallsDamages", "bridgesDamages"]) {
      // (Their Location is chosen from the sections and areas since Dec 22 2026: defect-location-dec22.test.mjs.)
      // (... and each defect needs a photo since Dec 24 2026: align-crack-photos-dec24-2026.ts.)
      assert.deepEqual(part(pa.now).find((f) => f.key === key).repeat.requiredInEach, ["photos"], key);
      const strip = ({ order, ...f }) => ({ ...f, repeat: { ...f.repeat, requiredInEach: undefined }, itemFields: f.itemFields.map(({ areaPicker, ...x }) => x) });
      assert.deepEqual(strip(part(pa.now).find((f) => f.key === key)), strip(part(pa.old).find((f) => f.key === key)));
    }
    for (const t of snap.filter((t) => !isConstructionDefects(t) && !FORMS.some((f) => f.id === `${t.inspectionType}|${t.propertyType}|${t.sectionKey}`))) {
      assert.ok(!/hasDefects|autoYesWhen/.test(JSON.stringify(t.fields)), `${t.inspectionType} ${t.propertyType} ${t.sectionKey}`);
      // A photo in each defect (Dec 24 2026: Investigations, Pre-Purchase Apartment / Commercial) is all they ask of a defect.
      for (const each of JSON.stringify(t.fields).match(/"requiredInEach":\[[^\]]*\]/g) ?? []) assert.equal(each, '"requiredInEach":["photos"]', `${t.inspectionType} ${t.propertyType} ${t.sectionKey}`);
    }
  });
});

describe("old inspections (no answer to the question)", () => {
  it("print exactly as on the form they were filled in with, with every earlier answer", () => {
    for (const x of LEVELS) {
      for (const condition of ["satisfactory_with_typical_wear_and_tear", "fair", "poor"]) {
        for (const earlier of [{}, { [x.list.key]: [] }, ...REPLACED.flatMap((k) => ["yes", "no"].flatMap((v) => [{ [k]: v }, { [k]: v, [x.list.key]: [] }]))]) {
          const answers = x.wrap(item(x, condition, earlier));
          assert.deepEqual(text(x, answers), text(x, answers, x.old), `${name(x)} ${condition} ${JSON.stringify(earlier)}`);
        }
      }
    }
  });
  it("keep their defects in the photo panel, and the rules they had in the editor", () => {
    for (const x of LEVELS) {
      const answers = x.wrap(item(x, "poor"));
      assert.deepEqual(toolGroups(x.now, answers, []).map((g) => g.photos), toolGroups(x.old, answers, []).map((g) => g.photos), name(x));
      const now = markOlderForm(withRetiredFields(x.profile, x.key, x.now));
      const defects = (fields, a) => web.listMissingItems(fields, a).filter((m) => /defect|Description|Photo/i.test(m) && !/No defects|photos|Pics/i.test(m));
      for (const a of [answers, x.wrap(item(x, "poor", { [x.list.key]: [] })), x.wrap(item(x, "poor", { [x.list.key]: [{}] })), x.wrap(item(x, "fair", { [x.list.key]: [] }))]) {
        assert.deepEqual(defects(now, a), defects(x.old, a), `${name(x)} ${JSON.stringify(a)}`);
        assert.equal(web.meetsAllRequireWhen(now, a), web.meetsAllRequireWhen(x.old, a), name(x));
        assert.equal(withAutoAnswers(now, a), a, "nothing is answered for them");
      }
    }
  });
});

describe("the report", () => {
  for (const x of LEVELS) {
    it(`${name(x)}: No prints nothing that was recorded and no "${NONE}"; Yes prints the defects; the question never prints`, () => {
      const overviews = x.level.filter((f) => f.gate?.fieldKey === x.q.key && f.type !== "damage-list" && !ON_YES_ITEM.test(f.key));
      const shown = Object.fromEntries(overviews.map((f) => [f.key, f.options[1].value]));
      // House retaining walls ask for defects from Fair down, as before.
      const ok = "fair";
      const noAnswers = x.wrap(item(x, ok, { ...shown, [x.q.key]: "no", noDefects: "yes", hasDamage: "yes", notableDamage: "yes", notableCracking: "yes" }));
      const before = clone(noAnswers);
      const no = text(x, noAnswers);
      assert.deepEqual(noAnswers, before, "the recorded defects stay in the answers");
      assert.ok(!no.reportText.includes(NONE), no.reportText);
      assert.equal(no.damages.length, 0);
      assert.doesNotMatch(no.reportText, /Seen near the tap|DEFECT::|Any damage|Notable|Damage Present|notable damage|minor|most significant/i);

      const yes = text(x, x.wrap(item(x, ok, { ...shown, [x.q.key]: "yes", noDefects: "yes", hasDamage: "no" })));
      assert.equal(yes.damages.length, 1);
      assert.doesNotMatch(yes.reportText, /No defects|Any damage|Damage Present|no signs of notable/);
      if (!worded(x)) return;
      assert.match(yes.reportText, /impact.damage/i);
      // The inspector's description follows the defect, except in Commercial, whose template has no place for it.
      assert.equal(yes.reportText.includes("Seen near the tap"), x.propertyType !== "commercial_properties", yes.reportText);
      for (const f of overviews) assert.notEqual(yes.reportText, text(x, x.wrap(item(x, ok, { ...shown, [f.key]: undefined, [x.q.key]: "yes" }))).reportText, f.key);
    });
  }
  it("an item that is not there says nothing of its defects, whatever was answered before", () => {
    const x = LEVELS.find((l) => l.id === "dilapidation|residential_house|driveway");
    for (const hasDefects of ["yes", "no"]) {
      const d = text(x, item(x, "poor", { present: "no", hasDefects }));
      assert.equal(d.reportText, "There is no driveway.");
      assert.deepEqual(d.damages, []);
    }
  });
  it("an older app that let Poor be answered No does not make the report say there were no defects", () => {
    for (const x of LEVELS.filter((l) => l.q.autoYesWhen)) assert.ok(!text(x, x.wrap(item(x, "poor", { [x.q.key]: "no", [x.list.key]: [] }))).reportText.includes(NONE), name(x));
  });
});

describe('"No defects were observed." is never printed, beside an answer that describes damage or not', () => {
  // Every answer that counts, as "form section question: answers" -- the whole list, checked against the real forms below.
  const CLADDING = "paint_is_weathered paint_is_flaking_from_sections timber_is_cracked";
  const DOORS = "paint_flaking_from_timber gaps_at_windows_cladding decay_to_some_frames_or_sashes broken_glazing door_delaminating";
  const COUNTS = {
    // House and Commercial elevation / garage Cladding, Windows / Doors, Eaves and Downpipes are no longer beside the question: they are
    // asked on Yes only (Dec 15 2026), so they cannot sit beside a No.
    "residential_house fences conditionDetails": "decayed loose_or_missing_palings leaning",
    "residential_house retaining_walls conditionDetails": "decayed loose_or_missing_palings leaning",
    "residential_house roof_chimneys generalCondition": "some_surface_rust cracked_tiles gaps_at_flashings gaps_cracking_to_chimney_brickwork chimney_appears_unstable",
    "residential_house roof_chimneys chimneyCondition": "average poor",
    "residential_house pool_spa pavingCondition": "average poor",
    "residential_house pool_spa fenceCondition": "average poor",
    "residential_house pool_spa fenceSafety": "no_does_not_appear_to_be_safe",
    "commercial_properties fences conditionDetails": "decayed loose_or_missing_palings leaning",
    "commercial_properties fences worstItem": "(typed)",
    "commercial_properties retaining_walls conditionDetails": "decayed leaning",
    "commercial_properties retaining_walls worstItem": "(typed)",
    "commercial_properties roof_chimneys generalObservations": "some_surface_rust gaps_at_flashings gaps_cracking_to_chimney_brickwork chimney_appears_unstable",
    "commercial_properties internal_areas roofin_damageSummary": "water_stains cracks_and_gaps items_of_damage_throughout",
    "apartment custom_structure significantDamage": "yes",
    "apartment garage_carport_sheds significantDamage": "yes",
    "apartment elevations alsoNoted": "paint_is_peeling_from_weatherboards downpipe_is_not_connected_to_the_stormwater_system eaves_have_water_stains eaves_have_mould",
    "apartment retaining_walls details": "there_is_some_decay the_wall_is_bowed the_wall_is_leaning",
    "apartment roof_chimneys with": "some_surface_rust cracked_tiles gaps_at_flashings loose_sheets",
    "apartment roof_chimneys chimneyWith": "gaps_and_cracking_to_the_brickwork loose_flashings",
    "apartment roof_chimneys lowerCondition": "average poor",
    "apartment roof_chimneys chimneyCondition": "average poor",
    "apartment pool_spa fenceSafety": "not_safe",
    "public_assets pool_spa fenceSafety": "not_safe",
    "public_assets driveway safetyHazard": "yes",
    "public_assets paving_paths defects": "trip_hazard surface_wear settlement",
    "public_assets paving_paths drainage": "minor_issue major_issue",
    "public_assets internal_areas moistureObservations": "staining musty_odour",
  };
  const prefixOf = (x) => x.q.key.replace(/hasDefects$/, "");
  const own = (x) => x.q.autoYesWhen?.fieldKey;
  /** The item answered No, with one more answer; whatever that question needs to show is answered too. */
  const no = (x, extra) => {
    const a = item(x, "fair", { [x.q.key]: "no" });
    for (let f = x.level.find((y) => y.key === Object.keys(extra)[0]); f?.gate && f.gate.fieldKey !== "__instanceKey"; ) {
      const on = x.level.find((y) => y.key === f.gate.fieldKey);
      if (!on) break;
      const value = f.gate.equals ?? f.gate.equalsAny[0];
      a[on.key] = on.type === "chip-multiselect" ? [value] : value;
      f = on;
    }
    return { ...a, ...extra };
  };
  const instanceOf = (x, f) => (f.gate?.fieldKey === "__instanceKey" ? { __instanceKey: f.gate.equalsAny?.[0] ?? f.gate.equals } : {});
  const without = (x, answers) => !text(x, x.wrap(answers)).reportText.includes(NONE);

  it("counts exactly these answers, of every choice beside the question in the 51 lists", () => {
    const found = {};
    for (const x of LEVELS.filter((l) => l.key !== "notes")) {
      for (const f of x.level.filter((y) => y.key.startsWith(prefixOf(x)) && y.key !== x.q.key && y.key !== own(x) && y.gate?.fieldKey !== x.q.key)) {
        const options = f.type === "yesno" ? ["yes", "no"] : ["chip-multiselect", "pill-select", "color-select"].includes(f.type) ? f.options.map((o) => o.value) : [];
        const hit = options.filter((v) => describesDamage(x.level, { ...no(x, { [f.key]: f.type === "chip-multiselect" ? [v] : v }), ...instanceOf(x, f) }, prefixOf(x)));
        if (["text", "textarea"].includes(f.type) && describesDamage(x.level, no(x, { [f.key]: "Leaning panels" }), prefixOf(x))) hit.push("(typed)");
        if (hit.length) found[`${x.propertyType} ${x.key} ${f.key}`] = hit.sort().join(" ");
      }
    }
    assert.deepEqual(found, Object.fromEntries(Object.entries(COUNTS).map(([k, v]) => [k, v.split(" ").sort().join(" ")])));
  });

  it("is left out of the report for each of them; an answer that now sets Yes prints the defects, and nothing else changes", () => {
    let checked = 0;
    for (const [id, values] of Object.entries(COUNTS)) {
      const [propertyType, key, field] = id.split(" ");
      const x = LEVELS.find((l) => l.propertyType === propertyType && l.key === key && l.level.some((f) => f.key === field) && field.startsWith(prefixOf(l)) && (prefixOf(l) || !field.includes("_")));
      const f = x.level.find((y) => y.key === field);
      // Asked of one structure only (the Apartment shed): that structure is the one filled in.
      const at = instanceOf(x, f).__instanceKey;
      const wrap = at ? (a) => ({ [x.now.find((g) => g.type === "repeating-group").key]: { [at]: a } }) : x.wrap;
      for (const v of values.split(" ")) {
        const answers = wrap(no(x, { [field]: f.type === "chip-multiselect" ? [v] : v === "(typed)" ? "Leaning panels at the gate" : v }));
        const report = text(x, answers).reportText;
        assert.ok(!report.includes(NONE), `${id} ${v}: ${report}`);
        // An answer that means a defect (Dec 22 2026, `autoYesWhenAny`) sets the question to Yes: the report is the Yes one, defects and all.
        const setsYes = (x.q.autoYesWhenAny ?? []).some((r) => r.fieldKey === field && r.equals?.includes(v));
        // Otherwise the same answers with the question answered Yes and nothing recorded: the same words.
        const asYes = JSON.stringify(answers).replaceAll(`"${x.q.key}":"no"`, `"${x.q.key}":"yes"`);
        const yes = setsYes ? JSON.parse(asYes) : JSON.parse(asYes, (k, value) => (k === x.list.key ? [] : value));
        if (worded(x) && x.propertyType !== "public_assets") assert.equal(report, text(x, yes).reportText, `${id} ${v}`);
        checked += 1;
      }
    }
    assert.ok(checked > 50, String(checked)); // 61 since the House / Commercial elevation and garage items moved behind Yes (Dec 15)
  });

  it("is not printed for no damage, not applicable, ordinary weathering, forklift scuffs and worn line markings either", () => {
    const find = (id) => LEVELS.find((l) => name(l) === id);
    for (const [id, extra] of [
      ["residential_house fences damages", { conditionDetails: ["typical_weathering_and_some_gaps"] }],
      ["commercial_properties roof_chimneys damages", { generalObservations: ["satisfactory_to_fair_with_typical_weathering"] }],
      ["commercial_properties fences damages", { worstItem: "No visible damage noted." }],
      ["commercial_properties fences damages", { worstItem: "N/A" }],
      ["commercial_properties internal_areas hard_damages", { hard_scuffMarks: "yes", hard_lineMarkings: "worn" }],
      ["apartment custom_structure damages", { significantDamage: "no" }],
    ]) assert.ok(without(find(id), no(find(id), extra)), `${id} ${JSON.stringify(extra)}`);
  });

  it("House and Commercial elevations and garages answered No: Cladding, Windows / Doors, Eaves and Downpipes are not asked, and an answer left from before prints nothing", () => {
    for (const id of ["residential_house elevations damages", "residential_house garage_carport_sheds damages", "commercial_properties elevations damages", "commercial_properties garage_carport_sheds damages"]) {
      const x = LEVELS.find((l) => name(l) === id);
      const items = x.level.filter((f) => ON_YES_ITEM.test(f.key));
      assert.ok(items.length >= 6, id);
      for (const f of items) assert.equal(f.gate.fieldKey, x.q.key, `${id} ${f.key}`);
      const leftover = Object.fromEntries(items.filter((f) => f.type === "chip-multiselect").map((f) => [f.key, [f.options.at(-1).value]]));
      const answers = x.wrap({ ...item(x, "fair", { [x.q.key]: "no" }), ...leftover });
      const plain = x.wrap(item(x, "fair", { [x.q.key]: "no" }));
      assert.equal(text(x, answers).reportText, text(x, plain).reportText, id);
      assert.ok(!text(x, answers).reportText.includes(NONE), id);
    }
  });

  it('reads a typed "Other" in a damage list, and not an answer whose question no longer shows', () => {
    const x = LEVELS.find((l) => name(l) === "residential_house elevations damages");
    assert.ok(without(x, no(x, { cladding: ["__other__:Hole near the meter box"] })));
    assert.equal(describesDamage(x.level, { inScope: "no", hasDefects: "no", cladding: ["timber_is_cracked"] }), false);
  });

  it("is not printed for any side, area or category", () => {
    const x = LEVELS.find((l) => name(l) === "residential_house fences damages");
    const side = (extra) => no(x, extra);
    const sides = { items: { front: side({ conditionDetails: ["leaning"] }), rear: side({ conditionDetails: ["typical_weathering_and_some_gaps"] }) } };
    assert.ok(!text(x, sides).reportText.includes(NONE));
    const roofin = LEVELS.find((l) => name(l) === "commercial_properties internal_areas roofin_damages");
    const areas = no(roofin, { roofin_damageSummary: ["water_stains"], wh_hasDefects: "no", wh_generalCondition: "fair" });
    assert.ok(!text(roofin, areas).reportText.includes(NONE));
  });

  it("Public Assets: not printed for a good or a damaged street asset, nor beside a guard rail, retaining wall or bridge defect", () => {
    const x = LEVELS.find((l) => name(l) === "public_assets elevations naturestrip_damages");
    const asset = (extra) => no(x, { naturestrip_assets: [{ assetType: "item2", count: "item1", condition: "satisfactory_with_typical_wear_and_tear", defectKind: "ok", ...extra }] });
    assert.ok(without(x, asset({})));
    for (const defectKind of ["crack", "subsidence", "gap", "chipping", "leaning", "damage", "rust", "graffiti"]) assert.ok(without(x, asset({ defectKind })), defectKind);
    for (const condition of ["average", "poor"]) assert.ok(without(x, asset({ condition })), condition);
    assert.ok(without(x, asset({ defectKind: "leaning", count: "item0" })), "Nil: the asset does not print");
    const road = LEVELS.find((l) => name(l) === "public_assets elevations roadsurface_damages");
    for (const [flag, list] of [["guardRails", "guardRailsDamages"], ["retainingWalls", "retainingWallsDamages"], ["bridges", "bridgesDamages"]]) {
      const d = [{ location: "the bend", damageType: "impact_damage" }];
      assert.ok(without(road, no(road, { [list]: d, [flag]: "yes" })), list);
      assert.ok(without(road, no(road, { [list]: d, [flag]: "no" })), `${list}: not there`);
    }
  });

  it('leaves the Apartment "Is there visible significant damage?" sentence as it was, with nothing after it', () => {
    const x = LEVELS.find((l) => name(l) === "apartment custom_structure damages");
    const nothing = text(x, no(x, { significantDamage: "no" })).reportText;
    assert.match(nothing, /There is no visible significant damage\./);
    assert.ok(!nothing.includes(NONE), nothing);
    const yes = text(x, no(x, { significantDamage: "yes" })).reportText;
    assert.match(yes, /There is visible significant damage\./);
    assert.ok(!yes.includes(NONE));
  });
});

describe("the website editor", () => {
  const html = (x, answers) => renderToStaticMarkup(createElement(SectionFieldEditor, { fields: x.level, scope: answers, onChange() {}, readOnly: false, showMissing: true }));
  // A level with several lists (a warehouse's) has a question for each: the others are answered No.
  const others = (x) => Object.fromEntries(x.level.filter((f) => f.label === ASK && f.key !== x.q.key).map((f) => [f.key, "no"]));
  const missing = (x, answers) => web.listMissingItems(x.level, answers).filter((m) => m === ASK || (/defect/i.test(m) && m !== "Defects")); // "Defects": a question of its own on Public Assets paths
  it("shows the list on Yes only, locks the answer on Average / Poor, and asks every defect for a description and a photo (Dec 22 2026)", () => {
    for (const x of LEVELS) {
      const a = (condition, extra) => item(x, condition, { ...others(x), [x.list.key]: [], ...extra });
      const add = `+ ${x.list.repeat.addButtonLabel}`;
      assert.deepEqual(missing(x, a("fair", {})), [ASK], name(x));
      assert.deepEqual(missing(x, a("fair", { [x.q.key]: "no" })), [], name(x));
      assert.deepEqual(missing(x, a("fair", { [x.q.key]: "yes" })), ["record at least one defect"], name(x));
      const photos = x.list.itemFields.find((f) => f.key === "photos").label;
      assert.deepEqual(missing(x, { ...a("fair", { [x.q.key]: "yes" }), [x.list.key]: [{ notes: "x", photos: ["p.jpg"] }, {}] }), [`Defect 2: Description`, `Defect 2: ${photos}`], name(x));
      assert.deepEqual(missing(x, { ...a("fair", { [x.q.key]: "yes" }), [x.list.key]: [{ notes: "x" }] }), [`Defect 1: ${photos}`], `${name(x)}: a photo in each defect`);
      assert.ok(!html(x, a("fair", { [x.q.key]: "no" })).includes(add), name(x));
      assert.ok(html(x, a("fair", { [x.q.key]: "yes" })).includes(add), name(x));
      if (!x.q.autoYesWhen) continue;
      const note = "Set to Yes because the condition is Average or Poor.";
      for (const saved of [undefined, "no", "yes"]) {
        for (const condition of ["average", "poor"]) {
          const h = html(x, a(condition, { [x.q.key]: saved }));
          assert.ok(h.includes(note) && h.includes(add), `${name(x)} ${condition} ${saved}`);
          assert.deepEqual(missing(x, a(condition, { [x.q.key]: saved })), ["record at least one defect"], name(x));
        }
      }
      assert.ok(!html(x, a("fair", { [x.q.key]: "yes" })).includes(note), name(x));
    }
  });
  it("sets Yes at any depth, keeps every other answer and every defect, and leaves the answer open once the condition is better", () => {
    for (const x of LEVELS.filter((l) => l.q.autoYesWhen)) {
      const poor = x.wrap(item(x, "poor", { [x.q.key]: "no" }));
      const set = withAutoAnswers(x.now, poor);
      assert.deepEqual(clone(set), clone(x.wrap(item(x, "poor", { [x.q.key]: "yes" }))), name(x));
      assert.equal(withAutoAnswers(x.now, set), set, "nothing more to set");
      const back = x.wrap(item(x, "fair", { [x.q.key]: "no" }));
      assert.equal(withAutoAnswers(x.now, back), back, "No stands, its defects still saved");
    }
  });
  it("leaves every other form alone", () => {
    for (const t of snap.filter((t) => !(t.inspectionType === "dilapidation") && !isConstructionDefects(t))) {
      assert.equal(asLevel(t.fields, {}, true), t.fields);
      assert.equal(markOlderForm(t.fields), t.fields);
      const a = { condition: "poor", hasDamage: "no", damages: [{}], sides: { front: { condition: "poor", damages: [{}] } }, items: [{ condition: "poor", damages: [{}] }] };
      assert.equal(withAutoAnswers(t.fields, a), a);
    }
  });
});
