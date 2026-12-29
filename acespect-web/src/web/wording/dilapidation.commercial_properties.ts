// Dilapidation / Commercial Properties -- the wording for this report type, and only this one.
//
// Written from the Houspect "Dilapidation Industrial / Commercial Structures" inspector template (1 May 2024) and the
// Industrial-Commercial Word template, in the sentence style of Houspect's real reports (see the Residential House wording):
// every part of the property is described from what the inspector recorded -- where it is, what it is made of, its
// condition -- and then what was found:
//   * a part in satisfactory condition gets the "satisfactory ... with typical wear and tear / weathering" sentence, any other
//     grade just states the grade ("It is in fair condition.");
//   * the cracking / damage overview ("Several minor cracks", "Items of damage throughout") is said only when it records an
//     issue -- "No visible significant damage" says nothing;
//   * the defects themselves are always said, each with its photos.
// Where a Commercial section is the same question as the House one (driveway, paving, fences, retaining walls, structures,
// elevations, offices and staff rooms) it is worded by the House composers; the parts only a commercial building has
// (description, roof, warehouse and production areas) are worded here.
import type { AnswerTree, ConditionSummaryRow, TemplateField } from "../templateFields";
import { asString, buildDefectNote, isGateSatisfied, withPeriod } from "../templateFields";
import { gradeOf } from "../conditionGrades";
import type { Composer } from "./shared";
import { article, capitalize, conditionOf, defectOffsets, isNotPresent, joinClauses, joinList, lower, many, movementChecks, movementChecksAnswered, one, scopeAndSafetyParagraphs, signedAsLead, typedCase, typicalCondition, yesNo } from "./shared";
import {
  derivedFields,
  descriptionBlocksNov2026,
  elevationNotInspected,
  houseDamageSentences,
  noneToTheProperty,
  amp,
  materialWords,
  overviewIfIssue,
  PRESENCE,
  residentialHouseComposers as house,
  roofStatusSentence,
  typically,
  wallNoun,
  wallsOf,
} from "./dilapidation.residential_house";
import { templateDamageSentences } from "./templateDamage";
import type { ReportWording } from "./types";

const COMPASS: Record<string, string> = {
  NE: "north-east",
  NW: "north-west",
  SE: "south-east",
  SW: "south-west",
};
const compassPhrase = (label: string): string => COMPASS[label] ?? lower(label);

/** "Front" / "Left" / "Rear" / "Right" as the report says it: "left-hand", "right-hand". */
function handed(label: string): string {
  const l = lower(label).trim();
  return l === "left" ? "left-hand" : l === "right" ? "right-hand" : l;
}

/**
 * What the inspector typed in a "Rename this ... (optional)" box, or "" when it is just the standard name again ("Front",
 * "Front elevation", "Staff rooms / kitchens"): the phone has asked for these boxes to be filled in, so inspectors type the name
 * the part already has, and that must not replace the template's own wording ("Front Elevation (north)", "to the front of the block").
 */
export function ownName(typed: unknown, label: string): string {
  const t = typeof typed === "string" ? typed.trim() : "";
  if (!t) return "";
  const core = (s: string): string =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\b(the|elevation|fence|retaining|walls?|side|hand|area|paving|car park|of|block|property|s)\b/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  return core(t) === core(label) ? "" : t;
}

/**
 * A fixed slot's own name ("front" -> "Front", "loading_dock" -> "Loading dock", "wc_male_female" -> "Wc male female") -- the
 * label a composer is given is the inspector's typed title when there is one, so the standard name comes from the slot's key.
 */
export function slotName(inst: AnswerTree, label: string): string {
  const key = inst.__instanceKey;
  return typeof key === "string" && /^[a-z][a-z_]*(_\d+)?$/.test(key) ? capitalize(key.replace(/_/g, " ")) : label;
}

/** "Sections were obscured by vegetation and stored goods." (or "Sections of the walls were obscured by ...") */
function obscured(itemFields: TemplateField[], inst: AnswerTree, key = "obscuredBy", of = ""): string {
  const labels = many(itemFields, inst, [key])
    .map(lower)
    .map((l) => l.replace(/\bcar\/s\b/g, "cars"))
    // "Equipment / machinery" is two things in a list: "equipment, machinery and shelving".
    .flatMap((l) => l.split(/\s+\/\s+/));
  return labels.length ? `Sections ${of ? `of the ${of} ` : ""}were obscured by ${joinList(labels)}.` : "";
}

const hasDefects = (inst: AnswerTree, key: string): boolean => Array.isArray(inst[key]) && (inst[key] as unknown[]).length > 0;

/**
 * The template's defect sentences, word for word: "At the corner, there is a crack starting at the gate and running to the north. The
 * crack is 3 millimetres wide and 500 millimetres long." External ones state the size plainly, internal ones say "approximately".
 */
const external = templateDamageSentences({ approximately: false, exact: true });
const internal = templateDamageSentences({ approximately: true, exact: true });

/**
 * A part's own photos, printed straight after its sentence -- which then ends "Please refer to Photographs 9 to 12." as the template's
 * does ("PHOTOS::" marks; see ReportSection). `keys`: the part's photo answers (default: every photo question of the part's form).
 */
function photosMark(inst: AnswerTree, itemFields: TemplateField[], keys?: string[]): string {
  const wanted = keys ?? itemFields.filter((f) => f.type === "photos").map((f) => f.key);
  const urls = wanted
    .flatMap((k) => (Array.isArray(inst[k]) ? (inst[k] as unknown[]) : []))
    .filter((u): u is string => typeof u === "string" && u.length > 0)
    .map((u) => u.split("?")[0] ?? u);
  return urls.length ? `PHOTOS::${[...new Set(urls)].join(",")}` : "";
}

/** `body` with `extra` said at the end of its last paragraph (so the part's photo reference follows the whole description). */
function withSentence(body: string, extra: string): string {
  if (!extra) return body;
  const lines = body.split("\n\n");
  const last = lines.length - 1;
  if (last >= 0 && !/^(ROOMHEAD|COND|PART)::/.test(lines[last]!)) lines[last] = `${lines[last]} ${extra}`;
  else lines.push(extra);
  return lines.join("\n\n");
}

/**
 * A House composer for the part's description, with the defects and notes said the template's way after it:
 * "At the corner, there is a crack starting at the gate and running to the north. The crack is 3 millimetres wide and 500 millimetres long."
 */
const withDefects =
  (compose: Composer, damageSentences: typeof external, extra?: (inst: AnswerTree) => string): Composer =>
  (inst, itemFields, label) => {
    const body = compose({ ...inst, damages: [], notes: "", hasDefects: undefined }, itemFields, label);
    if (!body) return body;
    const notes = asString(inst.notes).trim();
    return [withSentence(body, extra?.(inst) ?? ""), photosMark(inst, itemFields), damageSentences(inst, itemFields, { key: "damages" }), notes ? withPeriod(notes) : ""]
      .filter(Boolean)
      .join("\n\n");
  };

// ---- Description and Overview --------------------------------------------------------------

/** "concrete panels" walls read "concrete panel walls". */
const wallMaterial = (m: string): string => m.replace(/\bpanels$/, "panel");

/**
 * "The property is a warehouse, facing north on a flat block of land and estimated to have been constructed around 1990. It is
 * constructed of ..." -- `kindOf` words what the building is (the Apartment report says "commercial office building").
 */
export const makeDescription =
  (kindOf: (label: string) => string = (l) => l): Composer =>
  (inst, itemFields) => {
    const constructionType = many(itemFields, inst, ["constructionIs"]).map(lower).map(amp).map(kindOf);
    const streetFrontage = one(itemFields, inst, ["streetFrontage"]);
    const blockSlope = one(itemFields, inst, ["blockSlope"]);
    // A decade is said as the template says it: "around the 1990s"; "N/A" or "-" typed into a required box is no year.
    // "Is the property under construction?" decides which of the two is said; without an answer (before the question), the year comes first.
    const yearTyped = inst.underConstruction === "yes" ? "" : asString(inst.constructedYear).trim();
    const constructedYear = /^(n\/?a|none|nil|-+|unknown)$/i.test(yearTyped) ? "" : /^\d{4}'?s$/i.test(yearTyped) ? `the ${yearTyped.replace("'", "")}` : yearTyped;
    const design = lower(one(itemFields, inst, ["buildingDesign"]));
    const stageTyped = inst.underConstruction === "no" ? "" : asString(inst.underConstructionStage).trim();
    const underConstructionStage = /^(n\/?a|none|nil|no|-+)$/i.test(stageTyped) ? "" : stageTyped;
    // "Not applicable" is the first-floor cladding's way of saying there is no first floor -- it isn't a material.
    const wallGround = materialWords(many(itemFields, inst, ["wallCladdingGround"]).map(lower).map(wallMaterial));
    const wallFirst = materialWords(
      many(itemFields, inst, ["wallCladdingFirst"])
        .map(lower)
        .filter((w) => w !== "not applicable")
        .map(wallMaterial),
    );
    const foundations = one(itemFields, inst, ["foundations"]);
    const roofDesign = one(itemFields, inst, ["roofDesign"]);
    const roofCovering = materialWords(many(itemFields, inst, ["roofCovering"]).map(lower));
    const windows = materialWords(many(itemFields, inst, ["windows"]).map(lower));

    const parts: string[] = [];
    const opening: string[] = [];
    const age = constructedYear
      ? `estimated to have been constructed around ${constructedYear}`
      : underConstructionStage
        ? `currently under construction at ${lower(typedCase(underConstructionStage))}${/\bstage\b/i.test(underConstructionStage) ? "" : " stage"}`
        : "";
    // "facing north on a flat block of land" is one clause.
    const where = [streetFrontage ? `facing ${compassPhrase(streetFrontage)}` : "", blockSlope ? `on a ${lower(blockSlope)} block of land` : ""].filter(Boolean).join(" ");
    if (where) opening.push(where);
    // The template: "... on a flat block of land. It is of a two storey design and estimated to have been constructed around the 1990s."
    if (age && !design) opening.push(age);
    if (constructionType.length) {
      const kind = joinList(constructionType);
      const subject = `The property is ${article(kind)} ${kind}`;
      parts.push(opening.length ? `${subject}, ${joinClauses(opening)}.` : `${subject}.`);
    } else if (opening.length) {
      parts.push(`The property is ${joinClauses(opening)}.`);
    }
    if (design) parts.push(`It is of ${article(design)} ${design} design${age ? ` and ${age}` : ""}.`);

    const wallsBit = wallGround.length
      ? `${wallsOf(wallGround)}${wallFirst.length ? ` to the ground floor and ${joinList(wallFirst.map(wallNoun))} to the first floor` : ""}`
      : wallFirst.length
        ? `${wallsOf(wallFirst)} to the first floor`
        : "";
    const build: string[] = [];
    if (wallsBit) build.push(`constructed of ${wallsBit}`);
    if (foundations) build.push(`on ${lower(foundations)}`);
    if (roofDesign)
      build.push(
        /^combo (of )?/i.test(roofDesign) ? `with a combination of ${lower(roofDesign).replace(/^combo (of )?/, "")} roofs` : `with a ${lower(roofDesign)} roof`,
      );
    if (roofCovering.length) build.push(`a covering of ${joinList(roofCovering)}`);
    if (build.length) parts.push(`It is ${joinClauses(build)}.`);
    if (windows.length) parts.push(`Windows are constructed of ${joinList(windows)}.`);
    // What the project works are, and the scope, are said on the Description page itself (descriptionBlocks); the extension, then
    // safety and limitations follow here.
    return [parts.join(" "), extensionSentence(inst, itemFields), ...scopeAndSafetyParagraphs(inst)].filter(Boolean).join("\n\n");
  };

/**
 * The template's extension: "There is an extension to the rear built around 2010. It is constructed of brick walls on a concrete
 * slab with a flat roof and a covering of colorbond."
 */
function extensionSentence(inst: AnswerTree, itemFields: TemplateField[]): string {
  if (!yesNo(inst, "extensionPresent")) return "";
  const where = one(itemFields, inst, ["extensionLocation"]);
  const year = asString(inst.extensionYear).trim();
  const walls = materialWords(many(itemFields, inst, ["extensionWalls"]).map(lower).map(wallMaterial));
  const foundations = one(itemFields, inst, ["extensionFoundations"]);
  const roof = one(itemFields, inst, ["extensionRoofDesign"]);
  const covering = materialWords(many(itemFields, inst, ["extensionRoofCovering"]).map(lower));
  const ext = [`There is an extension${where ? ` to the ${lower(where)}` : ""}${year ? ` built around ${/^\d{4}'?s$/i.test(year) ? `the ${year.replace("'", "")}` : year}` : ""}.`];
  const c: string[] = [];
  if (walls.length) c.push(`constructed of ${wallsOf(walls)}`);
  if (foundations) c.push(`on a ${lower(foundations)}`);
  if (roof) c.push(/^combo (of )?/i.test(roof) ? `with a combination of ${lower(roof).replace(/^combo (of )?/, "")} roofs` : `with a ${lower(roof)} roof`);
  if (covering.length) c.push(`a covering of ${joinList(covering)}`);
  if (c.length) ext.push(`It is ${joinClauses(c)}.`);
  return ext.join(" ");
}

const description = makeDescription();

/**
 * "The project works are to the property at {address}, which is at the left - approximately east - of the site of this inspection."
 * -- the template's one sentence. Works that are not to a property (a road, a pipeline, a rail line, a bridge, a new housing estate)
 * say what they are to: "The project works are to the rail line at {address}, ...".
 */
function descriptionBlocks(input: { fields: Record<string, unknown>; areaCount: number }): { works?: string; scope?: string } {
  const label = typeof input.fields.worksTypeLabel === "string" ? input.fields.worksTypeLabel.trim() : "";
  const out = descriptionBlocksNov2026({ ...input, fields: { ...input.fields, worksTypeLabel: "Residential property" } });
  if (!out.works || !label || /^(residential property|development site)$/i.test(label)) return out;
  return { ...out, works: out.works.replace(/^The project works are to the property at /, `The project works are to the ${lower(label)} at `) };
}

// ---- External ------------------------------------------------------------------------------

/** "The driveway is to the front left of the block and is constructed of concrete. It is in fair condition. ..." */
const driveway: Composer = withDefects((inst, itemFields, label) => house.driveway!(inst, itemFields, label), external);

/** "There is paving to the front of the block, constructed of concrete. ..." / "There is no paving to the front of property." */
const pavingPaths: Composer = withDefects((inst, itemFields, label) => {
  const std = slotName(inst, label);
  const named = ownName(inst.areaName, std);
  const side = named || handed(std);
  if (isNotPresent(inst)) return `There is no paving to the ${/-hand$/.test(side) ? `${side} side` : side} of property.`;
  return house.paving_paths!({ ...inst, name: named }, itemFields, std);
}, external);

/** The inspector's own description of the worst item, as a sentence of its own after what the form says. */
const worstItem = (inst: AnswerTree): string => {
  const worst = asString(inst.worstItem)
    .trim()
    .replace(/\s*\n+\s*/g, " ");
  return worst ? withPeriod(worst) : "";
};

/** "The front fence is constructed of timber palings and is in satisfactory condition with typical weathering. ..." / "There is no front fence." */
const fences: Composer = withDefects(
  (inst, itemFields, label) => {
    // A renamed fence ("Main boundary fence") is said by its own name.
    const std = slotName(inst, label);
    const named = ownName(inst.fenceName, std).replace(/\s+fence$/i, "");
    // The template: "Sections of the fence are obscured by vegetation/stored goods."
    return house.fences!(inst, itemFields, named || std).replace(/Sections of the fence were obscured/g, "Sections of the fence are obscured");
  },
  external,
  worstItem,
);

/** "There is a retaining wall to the left, constructed of brick. It is in satisfactory condition with typical weathering." */
const retainingWalls: Composer = withDefects(
  (inst, itemFields, label) => {
    // "Retaining wall" or "Left retaining wall" typed for the wall to the left is not a name of its own.
    const named = ownName(ownName(inst.wallName, "Retaining wall"), one(itemFields, inst, ["location"]));
    const text = house.retaining_walls!(inst, itemFields, label);
    return named ? text.replace(/There is a retaining wall/, `There is a retaining wall (${named})`) : text;
  },
  external,
  worstItem,
);

/** A parked vehicle is said as the template does: "A parked car obscured part of the hardstand." */
const isParked = (value: string): boolean => /^parked/.test(value);

/** The template's two headings for this section: the garage under the first, sheds, the loading dock and any other structure under the second. */
export const GARAGE_HEADING = "Garage/Carport/Loading Bay";
export const SHEDS_HEADING = "Sheds / Loading dock and any other structures";

/** A garage, shed or loading dock: the template's heading for it, then the House sentence for a structure. */
const garageCarportSheds: Composer = (inst, itemFields, label) => {
  if (isNotPresent(inst)) return "";
  // A name of the inspector's own -- not "Garage", "Shed" or "Loading dock" typed again into the required box.
  const std = slotName(inst, label);
  const custom = ownName(ownName(inst.structureName, std), "Shed");
  // Under the template's own heading (said once, however many structures sit under it); the sentence names the structure.
  const heading = /^garage$/i.test(std) ? GARAGE_HEADING : SHEDS_HEADING;
  // The form's "Shed/s" slot reads as "a shed" mid-sentence.
  const name = custom || (/^sheds?$|^shed\/s$/i.test(std) ? "Shed" : std);
  // "Not applicable as basement" is the roof choice for a basement garage -- there is no roof to describe.
  const roof = Array.isArray(inst.roof) ? (inst.roof as string[]).filter((r) => !/^not_applicable/.test(r)) : inst.roof;
  // "Basement" as the wall material of a garage in the basement just repeats where it is.
  const walls = Array.isArray(inst.walls) ? (inst.walls as string[]).filter((w) => w !== "basement") : inst.walls;
  const rawObscured = inst.obscuredBy;
  const obscuredBy = Array.isArray(rawObscured) ? (rawObscured as string[]) : typeof rawObscured === "string" && rawObscured ? [rawObscured] : [];
  const parked = obscuredBy.filter(isParked);
  let body = house.garage_carport_sheds!(
    { ...inst, structureName: name, roof, walls, obscuredBy: obscuredBy.filter((v) => !isParked(v)), damages: [], notes: "", hasDefects: undefined },
    itemFields,
    label,
  );
  if (!body) return "";
  // The Commercial template words what gets obscured as "the walls and hardstand" (a carport: "the hardstand").
  const floors = Array.isArray(inst.floor) ? (inst.floor as string[]) : [];
  if (/garage|carport/i.test(name) || floors.some((f) => /hardstand/i.test(f))) {
    body = body.replace(/Sections of the walls and floor were/, "Sections of the walls and hardstand were").replace(/Sections of the floor were/, "Sections of the hardstand were");
  }
  if (parked.length) {
    const sentence = parked.length === 1 && /car/.test(parked[0]!) ? "A parked car obscured part of the hardstand." : "Parked vehicles obscured part of the hardstand.";
    body = body.replace(/^(There is [^\n]*)$/m, `$1 ${sentence}`);
  }
  const notes = asString(inst.notes).trim();
  return [`PART::${heading}`, body, photosMark(inst, itemFields), external(inst, itemFields, { key: "damages" }), notes ? withPeriod(notes) : ""].filter(Boolean).join("\n\n");
};

/** "Front Elevation (north)", then the elevation's sentences: "Satisfactory and in typical condition." (any other grade: "It is in poor condition.") and the defects. */
const elevations: Composer = (inst, itemFields, label) => {
  const std = slotName(inst, label);
  const named = ownName(inst.elevationName, std);
  const partyWall = yesNo(inst, "partyWall");
  // A party wall is said the template's way (below), so the House sentence is worded as for any other elevation.
  let body = house.elevations!({ ...inst, partyWall: "no", damages: [], notes: "", hasDefects: undefined }, itemFields, std);
  if (!body) return "";
  if (partyWall) {
    // "The left elevation is a party wall abutting the next property at No. 12. It is constructed of brick which is in fair condition."
    const no = asString(inst.partyWallNumber).trim();
    const at = no ? ` at ${/^\d/.test(no) ? `No. ${no}` : no}` : "";
    const material = materialWords(many(itemFields, inst, ["partyWallConstruction"]).map(lower).map(wallMaterial));
    const cond = conditionOf(itemFields, inst, ["condition"]);
    const gradeSentence = cond.word ? typicalCondition(cond.word) : "";
    const constructed =
      material.length && cond.word
        ? ` It is constructed of ${joinList(material)} which is in ${cond.word === "satisfactory" ? "satisfactory and typical" : cond.word} condition.`
        : material.length
          ? ` It is constructed of ${joinList(material)}.`
          : "";
    const lead = `The ${lower(std)} elevation is a party wall abutting the next property${at}.${constructed}`;
    const lines = body.split("\n\n");
    const i = lines.findIndex((l) => !/^(ROOMHEAD|COND)::/.test(l));
    // With the material said, its condition is in that sentence; otherwise the grade sentence stays.
    const rest = i >= 0 ? (constructed && cond.word && gradeSentence ? lines[i]!.replace(gradeSentence, "").replace(/\s{2,}/g, " ").trim() : lines[i]!) : "";
    if (i >= 0) lines[i] = [lead, rest].filter(Boolean).join(" ");
    else lines.push(lead);
    body = lines.join("\n\n");
  }
  if (named) {
    // A renamed elevation keeps its direction in the heading too.
    const orientation = one(itemFields, inst, ["orientation"]);
    body = body.replace(/^ROOMHEAD::[^\n]*/, `ROOMHEAD::${named}${orientation ? ` (${compassPhrase(orientation)})` : ""}`);
  }
  const notes = asString(inst.notes).trim();
  return [body, photosMark(inst, itemFields), external(inst, itemFields, { key: "damages" }), notes ? withPeriod(notes) : ""].filter(Boolean).join("\n\n");
};

/** "Was this elevation inspected? No": its heading, and that it was not inspected. A renamed elevation goes by its own name. */
function notInspected(sectionKey: string, inst: AnswerTree, _itemFields: TemplateField[], label: string): string | undefined {
  if (sectionKey !== "elevations" || asString(inst.inScope) !== "no") return undefined;
  const std = slotName(inst, label);
  const named = ownName(inst.elevationName, std);
  if (!named) return elevationNotInspected(std);
  const name = lower(typedCase(named));
  return `ROOMHEAD::${named}\n\nThe ${/\b(elevation|wall|facade)$/i.test(name) ? name : `${name} elevation`} was not inspected.`;
}

// ---- Roof ----------------------------------------------------------------------------------

/**
 * The commercial roof is one roof (no upper / lower): "The roof covering of kliplock decking appears to be in satisfactory
 * condition with typical weathering. Comments are based on limited observations from the ground only and using a camera zoom."
 */
const roofChimneys: Composer = (inst, itemFields) => {
  const status = many(itemFields, inst, ["inspectionStatus"]);
  const covering = materialWords(many(itemFields, inst, ["coveringType"]).map(lower));
  const noted = many(itemFields, inst, ["generalObservations"]);
  const satisfactoryToFair = noted.some((n) => /^satisfactory to fair with typical weathering$/i.test(n));
  const others = noted.filter((n) => !/^satisfactory to fair with typical weathering$/i.test(n));
  const chimney = others.filter((n) => /^chimney appears/i.test(n)).map((n) => `${capitalize(n)}.`);
  const observed = others.filter((n) => !/^chimney appears/i.test(n)).map(lower);
  const cond = conditionOf(itemFields, inst, ["generalCondition"]);
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  // "appears to be in {new / poor / aged / satisfactory} condition with {typical weathering / rust spots / gaps at flashings}"
  const gradePhrase = satisfactoryToFair ? "satisfactory to fair condition" : cond.word ? `${cond.word} condition` : "";
  const withBits = [...(satisfactoryToFair || (cond.word === "satisfactory" && observed.length === 0) ? ["typical weathering"] : []), ...observed];
  const material = covering.length ? ` of ${joinList(covering)}` : "";
  const main = gradePhrase
    ? `The roof covering${material} appears to be in ${gradePhrase}${withBits.length ? ` with ${joinList(withBits)}` : ""}.`
    : covering.length
      ? `The roof covering is constructed of ${joinList(covering)}.`
      : "";
  // How the roof was seen: from the ground with a camera zoom, from a ladder, or not at all in a multi-level complex.
  const seen = status.map((s) =>
    /ladder/i.test(s)
      ? "Comments are based on limited observations standing on a ladder to the lower roof and from the ground using a camera zoom."
      : /multi-level building complex/i.test(s)
        ? "The roof could not be inspected as the building is a multi-level building complex. Roof coverings in a building complex are common property and need to be maintained through the Owners Corporation."
        : roofStatusSentence(s),
  );
  const text = [main, ...seen, ...chimney].filter(Boolean).join(" ");
  if (text) parts.push(text);
  parts.push(photosMark(inst, itemFields, ["photos"]));
  const damages = external(inst, itemFields, { key: "damages" });
  if (damages) parts.push(damages);
  const notes = asString(inst.notes).trim();
  if (notes) parts.push(withPeriod(notes));
  return parts.filter(Boolean).join("\n\n");
};

// ---- Internal: office and staff facilities --------------------------------------------------

/** A floor as the template's sub-heading says it: "Ground Floor", "First Floor", "Second Floor", "Mezzanine". */
function floorTitle(label: string): string {
  const l = lower(label).trim();
  if (/^1st\b/.test(l)) return "First Floor";
  if (/^2nd\b/.test(l)) return "Second Floor";
  if (/^3rd\b/.test(l)) return "Third Floor";
  return l.replace(/\b\w/g, (c) => c.toUpperCase());
}

/** The template's names for the areas whose form name differs: "Toilets", "Staff Rooms / Kitchens". */
function officeAreaName(label: string): string {
  if (/^wc\b|toilet/i.test(label)) return "Toilets";
  if (/^staff rooms?\b/i.test(label)) return "Staff Rooms / Kitchens";
  return label;
}

/**
 * The template's Offices and Staff Facilities: each area under its own heading, the floor under it ("Ground Floor"), then
 * "Satisfactory and in typical condition." (any other grade: "It is in fair condition.") and the defects.
 */
const officesAndStaff: Composer = withDefects((inst, itemFields, label) => {
  if (isNotPresent(inst)) return "";
  const name = ownName(inst.areaName, slotName(inst, label)) || officeAreaName(label);
  const level = one(itemFields, inst, ["floorLevel"]);
  const cond = conditionOf(itemFields, inst, ["generalCondition", "condition"]);
  const parts = [`ROOMHEAD::${name}`];
  if (level) parts.push(`ROOMHEAD::${floorTitle(level)}`);
  if (cond.tag) parts.push(cond.tag);
  const text = [typicalCondition(cond.word), overviewIfIssue(itemFields, inst, ["damageSummary"])].filter(Boolean).join(" ");
  if (text) parts.push(text);
  return parts.join("\n\n");
}, internal);

// ---- Internal: warehouse and production ------------------------------------------------------

/** The template's headings for Warehouse & Production, as it prints them. */
export const WALLS_HEADING = "WAREHOUSE AND PRODUCTION AREAS - WALLS, WINDOWS AND DOORS";
export const FLOORS_HEADING = "WAREHOUSE AND PRODUCTION AREAS - FLOORS";
export const ROOF_UNDERSIDE_HEADING = "WAREHOUSE ROOF UNDERSIDE AND FRAME";

/**
 * The areas of "Warehouse & Production", in the template's order, each under its heading. The floors are asked for the warehouse
 * ("hard_") and the production area ("pfl_") separately on the current form; a form from before that asks for one "hardstand and
 * floors" group, which prints under the floors heading with no area title.
 */
const WAREHOUSE_GROUPS: {
  prefix: string;
  title: string;
  heading: string;
  /** Said under the heading as its own title; `split`: only when the form asks the production area's floors separately. */
  titled: boolean | "split";
}[] = [
  { prefix: "wh", title: "Warehouse", heading: WALLS_HEADING, titled: true },
  { prefix: "prod", title: "Production Area", heading: WALLS_HEADING, titled: true },
  { prefix: "hard", title: "Warehouse", heading: FLOORS_HEADING, titled: "split" },
  { prefix: "pfl", title: "Production Area", heading: FLOORS_HEADING, titled: true },
  { prefix: "roofin", title: "Roof Underside and Frame", heading: ROOF_UNDERSIDE_HEADING, titled: false },
];

/** Whether this form asks the production area's floors separately from the warehouse's. */
const splitFloors = (itemFields: TemplateField[]): boolean => itemFields.some((f) => f.key === "pfl_generalCondition");

/** A floors group (the warehouse's or the production area's): forklift scuff marks and line markings are asked about. */
const isFloors = (prefix: string): boolean => prefix === "hard" || prefix === "pfl";

/** A group has been filled in once its condition has been answered. */
const groupAnswered = (inst: AnswerTree, prefix: string): boolean => asString(inst[`${prefix}_generalCondition`]) !== "";

/** What was recorded about the whole building before the areas: renovations, safety advisories, rooms not accessed, movement. */
function leadIn(inst: AnswerTree, itemFields: TemplateField[]): string[] {
  const parts: string[] = [];
  if (yesNo(inst, "gen_renovationsInProgress")) {
    const rooms = asString(inst.gen_renovationsRooms).trim();
    parts.push(rooms ? `Renovations in progress to ${lower(rooms)}.` : "Renovations were in progress at the time of the inspection.");
  }
  if (yesNo(inst, "gen_safetyAdvisories")) {
    const types = many(itemFields, inst, ["gen_safetyAdvisoryTypes"]).map(lower);
    const notes = asString(inst.gen_safetyAdvisoryNotes).trim();
    parts.push(
      `${types.length ? `A safety advisory was given to the owner regarding ${joinList(types)}.` : "A safety advisory was given to the owner."}${notes ? ` ${capitalize(withPeriod(notes))}` : ""}`,
    );
  }
  const notAccessed = asString(inst.gen_roomsNotAccessed).trim();
  if (notAccessed) parts.push(`No access granted to ${withPeriod(notAccessed)}`);
  // The four movement questions (December 2026); an inspection made before them prints its one movement answer as it always did.
  if (movementChecksAnswered(inst, "gen_")) parts.push(movementChecks(inst, "gen_"));
  else if (yesNo(inst, "gen_movementObserved")) {
    const where = asString(inst.gen_movementWhere).trim();
    parts.push(`Movement was observed in the internal areas${where ? `, at ${where.replace(/[.\s]+$/, "")}` : ""}.`);
  }
  return parts;
}

const warehouseAndProduction: Composer = (inst, itemFields) => {
  const offsets = defectOffsets(itemFields, inst);
  const blocks: string[] = [...leadIn(inst, itemFields)];
  const split = splitFloors(itemFields);
  let lastHeading = "";
  for (const group of WAREHOUSE_GROUPS) {
    const p = group.prefix;
    if (!groupAnswered(inst, p)) continue;
    if (group.heading !== lastHeading) blocks.push(`PART::${group.heading}`);
    lastHeading = group.heading;
    if (group.titled === true || (group.titled === "split" && split)) blocks.push(`ROOMHEAD::${group.title}`);
    // The floor is the template's sub-heading ("Ground Floor", "First Floor"), not a sentence.
    const level = one(itemFields, inst, [`${p}_floorLevel`]);
    if (level) blocks.push(`ROOMHEAD::${floorTitle(level)}`);
    const cond = conditionOf(itemFields, inst, [`${p}_generalCondition`]);
    if (cond.tag) blocks.push(cond.tag);
    const sentences: string[] = [];
    if (p === "roofin") {
      const covering = many(itemFields, inst, ["roofin_coveringOf"]).map(lower);
      const frame = one(itemFields, inst, ["roofin_frameOf"]);
      if (covering.length || frame) {
        sentences.push(
          covering.length ? `The roof covering is ${joinList(covering)}${frame ? `, on a ${lower(frame)} frame` : ""}.` : `The roof has a ${lower(frame)} frame.`,
        );
      }
      if (yesNo(inst, "roofin_sarking")) sentences.push("The roof is covered in sarking, obscuring inspection.");
    }
    // The template's own line: "Satisfactory and in typical condition." -- any other grade is just stated.
    // Under sarking: "From these limited observations, the roof underside appears to be in satisfactory and in typical condition."
    if (cond.word) {
      const sarking = p === "roofin" && yesNo(inst, "roofin_sarking");
      const state = cond.word === "satisfactory" ? "satisfactory and in typical condition" : `${cond.word} condition`;
      sentences.push(
        sarking
          ? `From these limited observations, the roof underside appears to be in ${state}.`
          : cond.word === "satisfactory"
            ? "Satisfactory and in typical condition."
            : `It is in ${cond.word} condition.`,
      );
    }
    if (p === "roofin") {
      // What was seen on the underside: only what was ticked.
      const observed = many(itemFields, inst, ["roofin_damageSummary"]).map(lower);
      // "Items of damage throughout" is said "Items of damage observed throughout."
      const throughout = observed.some((o) => / throughout$/.test(o));
      if (observed.length) sentences.push(`${capitalize(joinList(observed.map((o) => o.replace(/ throughout$/, ""))))} observed${throughout ? " throughout" : ""}.`);
    } else {
      // The damage overview is said only when it records an issue; the obstructions follow.
      const overview = overviewIfIssue(itemFields, inst, [`${p}_damageSummary`]);
      if (overview) sentences.push(overview);
      const obstruction = obscured(itemFields, inst, `${p}_obscuredBy`);
      if (obstruction) sentences.push(obstruction);
      // Floors: "There are scuff marks from forklifts. The painted line markings are worn."
      if (isFloors(p)) {
        if (yesNo(inst, `${p}_scuffMarks`)) sentences.push("There are scuff marks from forklifts.");
        const markings = one(itemFields, inst, [`${p}_lineMarkings`]);
        if (markings) sentences.push(`The painted line markings are ${lower(markings)}.`);
      }
    }
    if (sentences.length) blocks.push(sentences.join(" "));
    blocks.push(photosMark(inst, itemFields, [`${p}_photos`]));
    const key = `${p}_damages`;
    if (hasDefects(inst, key)) blocks.push(internal(inst, itemFields, { key, indexOffset: offsets[key] ?? 0 }));
    const notes = asString(inst[`${p}_notes`]).trim();
    if (notes) blocks.push(withPeriod(notes));
  }
  return blocks.filter(Boolean).join("\n\n");
};

/** One Condition Summary row per area of Warehouse & Production. */
function summaryRows(sectionKey: string, inst: AnswerTree, itemFields: TemplateField[]): ConditionSummaryRow[] | undefined {
  if (sectionKey !== "internal_areas") return undefined;
  const rows: ConditionSummaryRow[] = [];
  for (const group of WAREHOUSE_GROUPS) {
    const field = itemFields.find((f) => f.key === `${group.prefix}_generalCondition`);
    if (!field || !isGateSatisfied(field, inst)) continue;
    const grade = gradeOf(field.options?.find((o) => o.value === asString(inst[field.key])));
    if (!grade) continue;
    const damageField = itemFields.find((f) => f.key === `${group.prefix}_damages`);
    rows.push({
      subLabel: isFloors(group.prefix) ? `${group.titled === "split" && !splitFloors(itemFields) ? "" : `${group.title} `}Floors`.trim() : group.title,
      conditionLabel: grade.label,
      conditionColor: grade.color,
      defectNote: damageField ? buildDefectNote(damageField, inst) : undefined,
    });
  }
  return rows;
}

// ---- Headings --------------------------------------------------------------------------------

/** Whether a fixed-slot structure ("garage") was recorded as there. */
function structurePresent(answers: AnswerTree | undefined, key: string): boolean {
  const structures = answers?.structures;
  const slot = structures && typeof structures === "object" && !Array.isArray(structures) ? (structures as Record<string, AnswerTree>)[key] : undefined;
  return !!slot && asString(slot.present) === "yes";
}

/**
 * The template's heading for each section, where it differs from the form's name. Warehouse & Production has none of its own: its
 * text starts with the template's "WAREHOUSE AND PRODUCTION AREAS - ..." headings, right under INTERNAL.
 */
function sectionTitle(sectionKey: string, answers?: AnswerTree): string | undefined {
  switch (sectionKey) {
    case "paving_paths":
      return "Paving / Parking areas / Basement car parks";
    case "garage_carport_sheds":
      // With no garage, the section starts at the second heading (which the structures' own heading then does not repeat).
      return !answers || structurePresent(answers, "garage") ? GARAGE_HEADING : SHEDS_HEADING;
    case "elevations":
      return "Main structure";
    case "roof_chimneys": {
      // "Roof Covering and Chimney" -- "If no chimney then delete from sub head."
      const status = Array.isArray(answers?.inspectionStatus) ? (answers!.inspectionStatus as unknown[]).map(String) : [];
      return status.some((s) => /^no_chimney/.test(s)) ? "Roof Covering" : "Roof Covering and Chimney";
    }
    case "internal_areas":
      return "";
    case "pool_spa":
      return "OFFICES AND STAFF FACILITIES";
    default:
      return undefined;
  }
}

// ---- The wording ----------------------------------------------------------------------------

export const dilapidationCommercialProperties: ReportWording = {
  profile: {
    inspectionType: "dilapidation",
    propertyType: "commercial_properties",
  },
  status: "final",
  // The form's Pool / Spa slot holds the Offices & Staff Facilities here -- a commercial report has no pool disclaimer.
  poolSpaDisclaimer: false,
  // The Industrial-Commercial template has no Condition Summary page (its grades are explained in the Agreement).
  conditionSummary: false,
  // "... Sections of the paving were obscured by vegetation. Please refer to Photographs 9 to 12." / "... 500 millimetres long. Please refer to Photographs 13 to 14."
  photoRefsInline: true,
  sectionTitle,
  descriptionLead: signedAsLead,
  composers: {
    description,
    driveway,
    paving_paths: pavingPaths,
    fences,
    retaining_walls: retainingWalls,
    garage_carport_sheds: garageCarportSheds,
    elevations,
    roof_chimneys: roofChimneys,
    pool_spa: officesAndStaff, // the template's "Offices & Staff Facilities" is served from the pool_spa slot
    internal_areas: warehouseAndProduction,
    notes: house.notes!,
    custom_structure: withDefects(house.custom_structure!, external),
  },
  presence: PRESENCE,
  absence: {
    driveway: "There is no driveway.",
    paving_paths: "There is no paving to the property.",
    fences: "There are no fences surrounding this property.",
    retaining_walls: "There are no retaining walls to the property.",
    garage_carport_sheds: "There is no garage, shed or loading dock to the property.",
  },
  notInspected,
  // The same sentence for the structures answered No, when others were answered N/A.
  absenceOf: (sectionKey, itemKeys) =>
    sectionKey === "garage_carport_sheds"
      ? noneToTheProperty([["garage", "garage"], ["sheds", "shed"], ["loading_dock", "loading dock"]].filter(([key]) => itemKeys.includes(key!)).map(([, name]) => name!))
      : undefined,
  // Description, the driveway, the roof and Warehouse & Production are flat (no repeating group) in this report type's form.
  isFlatComposed: (sectionKey, templateFields) =>
    sectionKey === "description" ||
    sectionKey.startsWith("custom_") ||
    (["driveway", "roof_chimneys", "internal_areas"].includes(sectionKey) && !templateFields.some((f) => f.type === "repeating-group")),
  metadataFields: { notes: ["hasDamage"] },
  plainFields: { notes: ["additionalNotes"] },
  // "Post project?" at the top of Notes is said as a sentence, not dropped.
  leadIn: {
    sectionKey: "notes",
    keys: new Set(["postProject"]),
    compose: (scope) => (yesNo(scope, "postProject") ? "This is a post-project inspection." : ""),
  },
  noSummarySections: ["description"],
  absentSlotSections: ["paving_paths", "fences"],
  damageSentences: external,
  descriptionBlocks,
  derivedFields,
  summaryRows,
};
