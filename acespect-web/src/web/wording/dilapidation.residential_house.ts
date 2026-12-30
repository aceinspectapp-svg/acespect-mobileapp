// Dilapidation / Residential House -- the wording for this report type, and only this one.
import type { AnswerTree, TemplateField } from "../templateFields";
import { asString, asStringArray, isGateSatisfied, otherAnswerText, withPeriod } from "../templateFields";
import { gradeOf, shortConditionLabel } from "../conditionGrades";
import type { Composer } from "./shared";
import {
  DAMAGE_TYPE_PHRASES,
  DIRECTION_ADVERBS,
  MOVEMENT_CHECKS,
  movementChecks,
  movementChecksAnswered,
  nothingObserved,
  LOCATION_STARTS_WITH_PREPOSITION_RE,
  article,
  atLocation,
  typedCase,
  withThe,
  capitalize,
  conditionOf,
  damageLeadIn,
  damageOverviewSentence,
  damageSentences,
  damageWording,
  defectsSentence,
  handedSide,
  hasAnswer,
  isNotPresent,
  isUntypedDefect,
  joinClauses,
  joinList,
  joinOr,
  keyOf,
  labelFor,
  lower,
  many,
  observationLine,
  observedSentence,
  obstructionsSentence,
  one,
  optionLabel,
  tail,
  typicalCondition,
  proposedWorksParagraph,
  scopeAndSafetyParagraphs,
  signedAsLead,
  yesNo,
} from "./shared";
import type { ReportWording } from "./types";

/**
 * Per-section sentence composers matching Houspect Victoria's own master
 * report template's exact fill-in-the-blank wording ("Draft Report.docx.pdf")
 * -- e.g. driveway: "The driveway is to the {location} of the block and is
 * constructed of {material}. It is in {condition} condition [with typical
 * wear and tear -- satisfactory only]. Sections of the driveway were obscured by {obstructions}."
 *
 * Wired into `flattenSectionToDraft` (templateFields.ts): when a section's
 * key has a composer here, its auto-generated draft paragraph uses this
 * exact wording instead of the generic "Label: value." fallback. Only runs
 * on the web inspector editor's save path -- a section drafted on mobile
 * keeps the generic wording until a reviewer re-saves it here.
 *
 * Two generations of template field names exist in the wild -- the original
 * seed (`location`, `obstructions`, `condition`, `cracks`, ...) and the
 * published Dilapidation templates (`locatedAt`, `obscuredBy`, `wallsCondition`,
 * `present` yes/no, ...) -- so every field is read through a list of
 * accepted keys (see `keyOf`) rather than one hardcoded name. Whichever the
 * inspector actually answered wins; the wording is identical either way.
 */

// ---- Defects, in the Houspect report's own form ---------------------------------------------------
// "At the right corner there is a diagonal crack approximately 1.4 millimetres wide and approximately 500 millimetres long."
// "At the porch there is a chip to the rendered pier."

/** What each defect type / sub-type is called in a sentence ("there is a chip", "there is rot"). `count`: takes "a". */
const DEFECT_NOUNS: Record<string, { noun: string; count?: boolean; plural?: boolean }> = {
  chips: { noun: "chip", count: true },
  scratches: { noun: "scratch", count: true },
  "impact damage": { noun: "impact damage" },
  abrasion: { noun: "abrasion" },
  "corrosion/rust": { noun: "corrosion" },
  rot: { noun: "rot" },
  spalling: { noun: "spalling" },
  "concrete cancer": { noun: "concrete cancer" },
  decay: { noun: "decay" },
  weathering: { noun: "weathering" },
  leaning: { noun: "leaning" },
  "settlement indicators": { noun: "settlement indicators" },
  separation: { noun: "separation" },
  bulging: { noun: "bulging" },
  misalignment: { noun: "misalignment" },
  "water staining": { noun: "water staining" },
  dampness: { noun: "dampness" },
  efflorescence: { noun: "efflorescence" },
  mould: { noun: "mould" },
  "crack patching": { noun: "previous crack patching" },
  repainting: { noun: "previous repainting" },
  "replacement materials": { noun: "previous replacement materials" },
  "structural repairs": { noun: "previous structural repairs" },
  "tripping hazard": { noun: "tripping hazard", count: true },
  "leaning wall": { noun: "leaning wall", count: true },
  "unsafe pool safety barrier": { noun: "unsafe pool safety barrier", count: true },
  "missing balustrades/rails": { noun: "missing balustrades or rails" },
  "doors tight/not closing": { noun: "doors that are tight or not closing", plural: true },
  "windows tight/not closing": { noun: "windows that are tight or not closing", plural: true },
  "gates sagging": { noun: "sagging gates", plural: true },
  "garage doors out of alignment/not closing": { noun: "garage doors out of alignment or not closing", plural: true },
};
const DEFECT_TYPE_NOUNS: Record<string, string> = {
  surface_damage: "surface damage",
  material_deterioration: "material deterioration",
  movement_displacement: "movement or displacement",
  moisture_evidence: "moisture-related evidence",
  operational_defects: "operational defects",
  previous_repairs: "previous repairs",
  safety_issues: "safety issues",
};
const RUNS: Record<string, string> = { vertical: "vertical", diagonal: "diagonal", horizontal: "horizontal" };

/** "At the porch there is" / "Near the garage door there is" / "There is" -- the lead of a defect sentence. `comma`: the Nov 2026 template's "At the porch, there is". */
function defectLead(location: string, plural: boolean, comma = false): string {
  const be = plural ? "there are" : "there is";
  const loc = location.trim();
  const c = comma ? "," : "";
  if (!loc) return capitalize(be);
  if (LOCATION_STARTS_WITH_PREPOSITION_RE.test(loc)) return `${capitalize(loc)}${c} ${be}`;
  if (/^the\s/i.test(loc)) return `At ${loc}${c} ${be}`;
  return `At the ${loc}${c} ${be}`;
}

/**
 * How defects are worded. "nov2026" is Houspect's Dilapidation Residential office template (Nov 2026):
 * "At the front path, there is a crack starting at the gate. The crack is 2 millimetres wide and 600 millimetres long." --
 * measurements in their own sentence, "approximately" in the internal areas only (`approx`), as the template words them.
 */
export interface DefectStyle {
  nov2026?: boolean;
  approx?: boolean;
  /** The template's fence form for anything that is not a crack: "A {defect} at {location}." */
  fence?: boolean;
  /** No severity word before "crack" ("there is a crack", not "there is a fine crack") -- the Multi Level Office template's form. */
  noSeverity?: boolean;
  /**
   * The Multi Level Office template's "There is damage to the {element} at {location}." for anything that is not a crack, with the kind
   * of damage named ("There is weathering to the sheet joints at the stairwell cladding.").
   */
  damageForm?: boolean;
  /** No direction word ("a vertical crack") when the crack's start or end is recorded: the template's "starting at ... and running to ..." says where it runs. */
  noDirection?: boolean;
  /** No "to the {element}" in a crack's sentence when its start or end is recorded -- the template's "At the ..., there is a crack starting at ... and running to the ...." has no place for it. */
  noCrackElement?: boolean;
  /** The defect's typed notes are not printed: the template's defect line ends with its measurements. */
  noNotes?: boolean;
}
export const NOV2026: DefectStyle = { nov2026: true };
export const NOV2026_INTERNAL: DefectStyle = { nov2026: true, approx: true };
export const NOV2026_FENCE: DefectStyle = { nov2026: true, fence: true };

const num = (n: number): string => String(Number(n.toFixed(2)));

/** One paragraph per recorded defect, each tagged `DEFECT::<n>::` so its photos print under it. */
export function houseDamageSentences(
  inst: AnswerTree,
  itemFields: TemplateField[],
  options: { key?: string; indexOffset?: number; style?: DefectStyle } = {},
): string {
  const nov = options.style?.nov2026 === true;
  const damageKey = options.key ?? keyOf(itemFields, inst, ["damages", "cracks"]);
  const damageField = itemFields.find((f) => f.key === damageKey);
  const list = Array.isArray(inst[damageKey]) ? (inst[damageKey] as AnswerTree[]) : [];
  if (!damageField || list.length === 0) return "";
  const subFields = damageField.itemFields ?? [];
  const damageTypeField = subFields.find((f) => f.key === "damageType");
  return list
    .map((d, i) => {
      // The Nov 2026 template words typed places in sentence case ("At the front door, there is a crack to the wall").
      const location = nov ? lower(typedCase(asString(d.location).trim())) : asString(d.location);
      const element = nov ? lower(typedCase(asString(d.element).trim())) : asString(d.element).trim();
      const width = Number(d.widthMm) || 0;
      const length = Number(d.lengthMm) || 0;
      const rawType = asString(d.damageType);
      const typedType = otherAnswerText(rawType);
      const subField = subFields.find((f) => f.gate?.fieldKey === "damageType" && f.gate.equals === rawType);
      const subRaw = subField ? asString(d[subField.key]) : "";
      const subTyped = otherAnswerText(subRaw);
      // "Hairline (<=0.1mm -- Damage Category 0)" -> "hairline": the bracketed category is not sentence wording.
      const sub =
        subTyped !== undefined
          ? lower(typedCase(subTyped))
          : subRaw
            ? lower((subField?.options?.find((o) => o.value === subRaw)?.label ?? subRaw).split(" (")[0])
            : "";

      const directionRaw = asString(d.direction);
      const directionTyped = otherAnswerText(directionRaw);
      // "vertical" / "diagonal" / "horizontal" sit before the noun ("a diagonal crack"); anything the inspector typed follows it ("running diagonally down").
      const run = RUNS[directionRaw] ?? "";
      const runTyped = directionTyped ? lower(typedCase(directionTyped)) : "";
      const startRaw = asString(d.crackStartLocation).trim();
      const start = nov ? lower(typedCase(startRaw)) : startRaw;
      // "... starting at the gate and running to the kerb." -- the template's end point, when the form records one.
      const end = lower(typedCase(asString(d.crackEndLocation).trim()));

      let np: string; // the noun phrase after "there is"
      let plural = false;
      const untyped = isUntypedDefect(d, damageTypeField);
      const isCrack = typedType === undefined && !untyped && (!rawType || rawType === "cracking" || rawType === "crack" || !damageTypeField);
      if (isCrack) {
        // A typed severity that already says "crack" ("stress crack") must not become "a stress crack crack".
        const named = /\bcrack(s|ing)?$/i.test(sub);
        const adjectives = [options.style?.noDirection && (start || end) ? "" : run, options.style?.noSeverity ? "" : sub].filter(Boolean).join(" ");
        np = `${article(adjectives || "crack")} ${adjectives ? `${adjectives}${named ? "" : " "}` : ""}${named ? "" : "crack"}`.replace(/\s+$/, "");
      } else if (rawType === "leaning") {
        np = "a leaning defect"; // the original seed's types
      } else if (untyped || rawType === "other") {
        np = "a defect";
      } else if (typedType !== undefined) {
        const typed = lower(typedCase(typedType)) || "defect";
        np = `${article(typed)} ${typed}`;
      } else {
        const known = DEFECT_NOUNS[sub];
        const noun = known?.noun ?? (sub ? sub : DEFECT_TYPE_NOUNS[rawType] ?? lower(damageTypeField?.options?.find((o) => o.value === rawType)?.label ?? rawType));
        plural = known?.plural ?? (/[^s]s$/.test(noun) && !known?.count);
        np = known?.count ? `${article(noun)} ${noun}` : noun;
      }

      let sentence: string;
      if (nov) {
        const about = options.style?.approx ? "approximately " : "";
        const size = [width > 0 ? `${about}${num(width)} millimetres wide` : "", length > 0 ? `${about}${num(length)} millimetres long` : ""].filter(Boolean).join(" and ");
        const place = (p: string): string => (LOCATION_STARTS_WITH_PREPOSITION_RE.test(p) ? p : withThe(p));
        const startAt = start ? ` starting at ${place(start)}` : "";
        const endAt = end ? `${start ? " and" : ""} running to ${place(end)}` : "";
        const sizeSentence = size ? ` ${isCrack ? "The crack is" : plural ? "They are" : "It is"} ${size}.` : "";
        if (options.style?.fence && !isCrack) {
          // The template's fence form: "A {defect} at {location}." -- "A chip to the brick pier at the front corner.", "Decay to the posts at the rear corner."
          const at = location ? ` ${LOCATION_STARTS_WITH_PREPOSITION_RE.test(location) ? location : `at ${withThe(location)}`}` : "";
          sentence = `${capitalize(np)}${element ? ` to ${withThe(element)}` : ""}${at}${run ? `, running ${DIRECTION_ADVERBS[directionRaw] ?? run}` : ""}${runTyped ? `, running ${runTyped}` : ""}.${sizeSentence}`;
        } else if (options.style?.damageForm && !isCrack) {
          // The Multi Level Office template's "There is damage to the {element} at {location}.", naming the kind of damage.
          const at = location ? ` ${LOCATION_STARTS_WITH_PREPOSITION_RE.test(location) ? location : `at ${withThe(location)}`}` : "";
          sentence = `${plural ? "There are" : "There is"} ${np}${element ? ` to ${withThe(element)}` : ""}${at}${run ? `, running ${DIRECTION_ADVERBS[directionRaw] ?? run}` : ""}${runTyped ? `, running ${runTyped}` : ""}.${sizeSentence}`;
        } else {
          const part = element && !(isCrack && options.style?.noCrackElement && (start || end)) ? ` to ${withThe(element)}` : "";
          sentence = `${defectLead(location, plural, true)} ${np}${part}${startAt}${endAt}${
            !isCrack && run ? `, running ${DIRECTION_ADVERBS[directionRaw] ?? run}` : ""
          }${runTyped ? `, running ${runTyped}` : ""}.${sizeSentence}`;
        }
      } else {
        const measure = [width > 0 ? `approximately ${num(width)} millimetres wide` : "", length > 0 ? `approximately ${num(length)} millimetres long` : ""].filter(Boolean).join(" and ");
        sentence = `${defectLead(location, plural)} ${np}${element ? ` to ${withThe(element)}` : ""}${start ? ` starting from ${start}` : ""}${
          !isCrack && run ? `, running ${DIRECTION_ADVERBS[directionRaw] ?? run}` : ""
        }${runTyped ? `, running ${runTyped}` : ""}${measure ? ` ${measure}` : ""}.`;
      }
      const notes = options.style?.noNotes ? "" : asString(d.notes).replace(/\s*\n+\s*/g, " ").trim();
      return `DEFECT::${(options.indexOffset ?? 0) + i}::${notes ? `${sentence} ${withPeriod(notes)}` : sentence}`;
    })
    .join("\n\n");
}

/** The end of an item's text: its defects, then its notes ("No defects were observed." is no longer said: Dec 2026 client feedback). */
export function houseTail(parts: string[], itemFields: TemplateField[], inst: AnswerTree, style?: DefectStyle): string {
  const damages = houseDamageSentences(inst, itemFields, { style });
  if (damages) parts.push(damages);
  const notes = asString(inst.notes);
  if (notes) parts.push(withPeriod(notes));
  return parts.join("\n\n");
}

/** "Gal steel post & sleepers" reads "gal steel post and sleepers" inside a sentence. */
export const amp = (s: string): string => s.replace(/\s&\s/g, " and ");

/** "Mix of" / "Combo of" read as "a mix of ..." / "a combination of ..." inside a list of materials. */
/** "concrete panels" -> "concrete panel", "weatherboards" -> "weatherboard": the noun that goes in front of "walls". */
export function wallNoun(material: string): string {
  return material.replace(/\s+walls?$/, "").replace(/^concrete panels$/, "concrete panel").replace(/^weatherboards$/, "weatherboard").replace(/^render$/, "rendered");
}
/** "brick veneer and rendered brick walls"; a mix of materials is not a kind of wall: "walls of a combination of materials". */
export function wallsOf(materials: string[]): string {
  const mixed = materials.some((m) => /^(a combination of|a mix of)\b/.test(m));
  return mixed ? `walls of ${joinList(materials)}` : `${joinList(materials.map(wallNoun))} walls`;
}

export function materialWords(labels: string[]): string[] {
  return labels.map((m) => {
    if (/^mix of$/i.test(m)) return "a mix of materials";
    if (/^combo of$/i.test(m)) return "a combination of materials";
    if (/^mix of /i.test(m)) return `a ${m}`;
    if (/^combo of /i.test(m)) return `a combination of ${m.slice(9)}`;
    return m;
  });
}

/**
 * The inspector's cracking / damage overview answer ("Several minor cracks", "Numerous cracking throughout"), as a sentence --
 * only when it records an issue. "No visible significant cracking / damage" prints nothing: a part in good condition is just
 * reported as good.
 */
export function overviewIfIssue(itemFields: TemplateField[], inst: AnswerTree, keys: string[]): string {
  const answer = one(itemFields, inst, keys);
  if (!answer || /^(no|none|nil)\b/i.test(answer.trim())) return "";
  return observedSentence(answer);
}

/**
 * "with typical wear and tear" belongs to the "Satisfactory with typical wear and tear" choice only -- a fair, average or poor
 * item is just reported as fair, average or poor. ("and some gaps" is the inspector's own tick, so it is kept for any grade.)
 */
export function typically(word: string, what: string, someGaps = false): string {
  const typical = word === "satisfactory" ? `with typical ${what}` : "";
  const gaps = someGaps ? (typical ? " and some gaps" : " with some gaps") : "";
  return `${typical ? " " : ""}${typical}${gaps}`;
}

const make_driveway = (nov: boolean, extra: DefectStyle = {}): Composer => (inst, itemFields, label) => {
  // A driveway divided into parts (Front left / Front right / Rear / Side) is called with the part's name as `label` and
  // has no "Located at" question of its own; the older single-item form is called with no label.
  const part = label && itemFields.some((f) => f.key === "present") ? label : "";
  if (isNotPresent(inst)) return part ? "" : "There is no driveway.";
  const location = one(itemFields, inst, ["location", "locatedAt"]) || part;
  const material = one(itemFields, inst, ["material"]);
  const cond = conditionOf(itemFields, inst);
  // "Is there a driveway? Yes" with nothing else recorded yet says there is one; it is not "There is no driveway."
  if (!location && !material && !cond.word) return asString(inst.present) === "yes" ? PRESENCE.driveway! : "There is no driveway.";
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);

  let first = "";
  if (location || material) {
    const semiCircle = /^semi-circle/i.test(location);
    const base = location
      ? semiCircle
        ? `The driveway is a ${lower(location)}`
        : `The driveway is to the ${lower(location)} of the block`
      : "The driveway";
    const made = material ? `${location ? " and is" : " is"} constructed of ${lower(material)}` : "";
    first = `${base}${made}.`;
  }
  const second = cond.word
    ? `${first ? "It" : "The driveway"} is in ${cond.word} condition${typically(cond.word, "wear and tear")}.`
    : "";
  const cracking = overviewIfIssue(itemFields, inst, ["crackingSummary"]);
  parts.push(`${[first, second, cracking].filter(Boolean).join(" ")}${obstructionsSentence(itemFields, inst, "driveway")}`);
  return houseTail(parts, itemFields, inst, nov ? { ...NOV2026, ...extra } : undefined);
};

const make_pavingPaths = (nov: boolean): Composer => (inst, itemFields, label) => {
  if (isNotPresent(inst)) return "";
  const name = asString(inst.name);
  const materials = many(itemFields, inst, ["pathType", "material"]).map(lower);
  const cond = conditionOf(itemFields, inst);
  // A fixed-instance template (Front / Left / Rear / Right) names the area by its tab; the original seed had a free-text name instead.
  const isFixedArea = itemFields.some((f) => f.key === "present");
  const side = isFixedArea && label ? handedSide(label) : "";
  const where = name
    ? `to the ${lower(typedCase(name))}`
    : side
      ? `to the ${side}${/-hand$/.test(side) ? " side" : ""} of the block`
      : "to the block";
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  const first =
    materials.length === 1 && materials[0] === "grass only"
      ? `There is grass only ${where}.`
      : materials.length
        ? `There is paving ${where}, constructed of ${joinList(materials)}.`
        : `There is paving ${where}.`;
  const second = cond.word ? ` It is in ${cond.word} condition${typically(cond.word, "wear and tear")}.` : "";
  parts.push(`${first}${second}${defectsSentence(itemFields, inst)}${obstructionsSentence(itemFields, inst, "paving")}`);
  const drainage = one(itemFields, inst, ["drainage"]);
  if (drainage) {
    const drainageNote = asString(inst.drainageNote);
    const lowerDrainage = lower(drainage);
    // "Adequate" reads fine as a bare adjective ("Drainage is adequate"), but "Minor Issue"/"Major Issue" are noun phrases and need their own article ("Drainage is a minor issue").
    const drainagePhrase = /issue$/.test(lowerDrainage) ? `${article(lowerDrainage)} ${lowerDrainage}` : lowerDrainage;
    parts.push(`Drainage is ${drainagePhrase}.${drainageNote ? ` ${drainageNote}` : ""}`);
  }
  return houseTail(parts, itemFields, inst, nov ? NOV2026 : undefined);
};

/** What the "Condition - what was noted" choices say: "There is some decay." / "The fence is leaning." / "There are loose or missing palings." */
function conditionDetailWords(itemFields: TemplateField[], inst: AnswerTree, subject = "fence"): { someGaps: boolean; noted: string } {
  const all = many(itemFields, inst, ["conditionDetails"]);
  const someGaps = all.some((d) => /^typical weathering and some gaps$/i.test(d));
  const sentences = all
    .filter((d) => !/^typical weathering and some gaps$/i.test(d))
    .map((d) => {
      const l = lower(d);
      if (l === "decayed") return "There is some decay.";
      if (l === "leaning") return `The ${subject} is leaning.`;
      if (l === "bowed") return `The ${subject} is bowed.`;
      if (l === "loose or missing palings") return "There are loose or missing palings.";
      return `${capitalize(l)} noted.`;
    });
  return { someGaps, noted: sentences.length ? ` ${sentences.join(" ")}` : "" };
}

const make_fences = (nov: boolean): Composer => (inst, itemFields, label) => {
  const isFixedSide = itemFields.some((f) => f.key === "present");
  // One side ticked "not present": the report says so ("There is no front fence.") -- the walk drops these lines when no side has a fence, and the section's own "There are no fences surrounding this property." stands in instead.
  if (isNotPresent(inst)) return isFixedSide && label ? `There is no ${handedSide(label)} fence.` : "";
  const location = one(itemFields, inst, ["location"]) || (isFixedSide ? handedSide(label) : "");
  const structure = materialWords(many(itemFields, inst, ["structureType", "material"]).map(lower).map(amp));
  const cond = conditionOf(itemFields, inst);
  const details = conditionDetailWords(itemFields, inst);
  // "Typical weathering and some gaps" is the form's own satisfactory choice: ticked on its own, it still states the condition.
  const grade = cond.word || (details.someGaps ? "satisfactory" : "");
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  const predicates = [
    structure.length ? `is constructed of ${joinList(structure)}` : "",
    grade ? `is in ${grade} condition${typically(grade, "weathering", details.someGaps)}` : "",
  ].filter(Boolean);
  const subject = `The ${location ? `${lower(location)} ` : ""}fence`;
  parts.push(
    `${predicates.length ? `${subject} ${predicates.join(" and ")}.` : `${subject} was inspected.`}${details.noted}${obstructionsSentence(itemFields, inst, "fence")}`,
  );
  return houseTail(parts, itemFields, inst, nov ? NOV2026_FENCE : undefined);
};

const make_retainingWalls = (nov: boolean): Composer => (inst, itemFields) => {
  const location = one(itemFields, inst, ["location"]);
  const materials = materialWords(many(itemFields, inst, ["material", "materials"]).map(lower).map(amp));
  const cond = conditionOf(itemFields, inst);
  const details = conditionDetailWords(itemFields, inst, "wall");
  // "Typical weathering and some gaps" is the form's own satisfactory choice: ticked on its own, it still states the condition.
  const grade = cond.word || (details.someGaps ? "satisfactory" : "");
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  // The Nov 2026 template: "There is a retaining wall to the left. It is constructed of timber sleepers."
  const first = nov
    ? `There is a retaining wall${location ? ` to ${withThe(lower(location))}` : ""}.${materials.length ? ` It is constructed of ${joinList(materials)}.` : ""}`
    : `There is a retaining wall${location ? ` to ${withThe(lower(location))}` : ""}${materials.length ? `, constructed of ${joinList(materials)}` : ""}.`;
  const second = grade ? ` It is in ${grade} condition${typically(grade, "weathering", details.someGaps)}.` : "";
  parts.push(`${first}${second}${details.noted}${obstructionsSentence(itemFields, inst, nov ? "" : "wall")}`);
  return houseTail(parts, itemFields, inst, nov ? NOV2026 : undefined);
};

/** A typed answer read mid-sentence: "The roof space" -> "the roof space" ("No access granted to the roof space"); a room name keeps its capital ("Bedroom 3"). */
const midSentence = (typed: string): string => typed.replace(/^(The|A|An|All|Some|This|That|These|Those|Both)\b/, (w) => w.toLowerCase());

/** "tiles" -> "tiled": the roof is described by its covering ("with a tiled roof"). */
const ROOF_WORDS: Record<string, string> = { tile: "tiled", tiles: "tiled" };

/** "generally in fair state of repair" -- but a new structure is just "new" ("generally in new state of repair" reads wrong). */
export function repairState(word: string): string {
  return word === "new" ? "new" : `generally in ${word} state of repair`;
}

/** The form's wall choices that are not materials on their own: "timber framed" is a timber frame, "concrete basement" is concrete. */
const GARAGE_WALL_WORDS: Record<string, string> = { "timber framed": "timber frame", "concrete basement": "concrete" };

/** A garage's, carport's or shed's four parts, in the order the report says them: the question, its heading, its name in the one-sentence form. */
const GARAGE_PARTS = [
  { key: "cladding", heading: "Cladding", name: "cladding" },
  { key: "windowsDoors", heading: "Windows and doors", name: "windows/doors" },
  { key: "eaves", heading: "Eaves", name: "eaves" },
  { key: "downpipesGutters", heading: "Downpipes and gutters", name: "downpipes and gutters" },
] as const;
const NO_VISIBLE_DAMAGE = "no visible significant damage";

/**
 * What was ticked for the four parts (manager, Dec 24 2026). Nothing wrong with any of them -- every part answered is "No visible
 * significant damage" -- is one sentence: "There are no visible significant damages or gaps to cladding, windows/doors, eaves, downpipes
 * and gutters." A part answered "Not applicable", or not answered, is left out of it (as it is left out today), and so is a part the form
 * does not ask (Commercial, which borrows this sentence, has no eaves). Anything else on any part (a defect, "Paint is weathered", a typed
 * Other) keeps today's sentence for each part, in order.
 */
export function garagePartsLine(itemFields: TemplateField[], inst: AnswerTree): string {
  const said = GARAGE_PARTS.map((p) => ({ ...p, labels: many(itemFields, inst, [p.key]).map((l) => lower(l).replace(/[.\s]+$/, "")) })).filter((p) => p.labels.length);
  if (said.length && said.every((p) => p.labels.every((l) => l === NO_VISIBLE_DAMAGE))) {
    const names = said.map((p) => p.name);
    // The manager's own list: "cladding, windows/doors, eaves, downpipes and gutters" -- the last part already has its "and".
    const list = names.length > 1 && names[names.length - 1] === "downpipes and gutters" ? names.join(", ") : joinList(names);
    return ` There are no visible significant damages or gaps to ${list}.`;
  }
  return said.map((p) => observationLine(itemFields, inst, [p.key], p.heading)).join("");
}

const make_garageCarportSheds = (nov: boolean): Composer => (inst, itemFields, label) => {
  if (isNotPresent(inst)) return "";
  const isFixedSlot = itemFields.some((f) => f.key === "present");
  // The inspector's own name for the structure ("Pergola") wins over the fixed tab's.
  let name = typedCase(asString(inst.structureName).trim()) || asString(inst.name) || (isFixedSlot ? label : "") || "structure";
  // The fixed "Shed / other" tab reads as just "shed" mid-sentence; an inspector-added extra tab is labelled "Structures 5", which isn't a name at all.
  name = name.replace(/\s*\/\s*other$/i, "");
  if (/^structures?\s+\d+$/i.test(name)) name = "structure";
  name = name.replace(/\s*\/\s*studio$/i, "");
  const lowerName = lower(name);
  const attachment = one(itemFields, inst, ["attachment"]);
  const position = one(itemFields, inst, ["position"]);
  const at = position ? lower(position) : "";
  const openStructure = /pergola|verandah|veranda|deck|gazebo/i.test(name);
  // Attached: "attached to the house at the front". Separate: "located at the rear of the property". Basement: "in the basement".
  // The Nov 2026 template left the word out ("There is a garage to the house at the front"), which is not a sentence: the office asked for
  // "attached to the house" (Dec 24 2026). A name that already says it ("Attached carport") does not say it twice.
  // A shed, pergola, verandah or deck is "located at the rear of the property".
  const where = nov && /^attached/i.test(attachment) && !openStructure
    ? `${/\battached\b/i.test(name) ? "" : " attached"} to the house${at ? ` at the ${at}` : ""}`
    : nov && openStructure && at
      ? ` located at the ${at} of the property`
      : /basement/i.test(attachment)
    ? " in the basement"
    : /^separate/i.test(attachment)
      ? ` located${at ? ` at the ${at} of` : " at"} the property`
      : attachment
        ? ` ${lower(attachment).replace(/\bto house\b/, "to the house")}${at ? ` at the ${at}` : ""}`
        : at
          ? ` located at the ${at} of the property`
          : "";
  const walls = many(itemFields, inst, ["wallConstruction", "walls"]).map(lower).map(amp).map((w) => GARAGE_WALL_WORDS[w] ?? w);
  const roof = many(itemFields, inst, ["roofConstruction", "roof"]).map((r) => ROOF_WORDS[lower(r)] ?? lower(r));
  const floor = many(itemFields, inst, ["floorType", "floor"]).map(lower).map(amp).map((f) => (f === "pavers" ? "paved" : f));
  const cond = conditionOf(itemFields, inst);

  // "with a tiled roof and concrete hardstand" -- a hardstand is not "a hardstand floor".
  const floorBit = floor.length ? (floor.some((f) => /hardstand/.test(f)) ? joinList(floor) : `${article(floor[0])} ${joinList(floor)} floor`) : "";
  // "a tiled roof", but a typed "laserlite roof covering" already says what it is.
  const roofBit = roof.length ? `${article(roof[0])} ${joinList(roof)}${/\broof\b/i.test(roof[roof.length - 1]) ? "" : " roof"}` : "";
  const withBits = [roofBit, floorBit].filter(Boolean);
  // "constructed of brick with a tiled roof and concrete hardstand" -- or, with no walls recorded (a basement garage), just "with a ...".
  const constructionText = walls.length
    ? `, constructed of ${[joinList(walls), withBits.length ? `with ${withBits.join(" and ")}` : ""].filter(Boolean).join(" ")}`
    : withBits.length
      ? `, with ${withBits.join(" and ")}`
      : "";
  // A pergola / verandah / deck reads "which is generally in ...", the others "and is generally in ...".
  const linker = /pergola|verandah|veranda|deck|gazebo/i.test(name) ? ", which is" : ", and is";
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  // What gets obscured: the garage's walls and floor, a shed's walls and hardstand, a carport's floor.
  const obscuredOf = nov
    ? // The Nov 2026 template: a garage's or shed's "walls and hardstand", a carport's "hardstand", a deck's or pergola's "Sections were obscured by".
      /carport/i.test(name)
      ? "hardstand"
      : /pergola|verandah|veranda|deck|gazebo/i.test(name)
        ? ""
        : "walls and hardstand"
    : /carport/i.test(name)
      ? "floor"
      : /garage|granny/i.test(name)
        ? "walls and floor"
        : floor.some((f) => /hardstand/.test(f))
          ? "walls and hardstand"
          : "walls and floor";
  // The Nov 2026 template's carport: "A parked car obscured part of the hardstand." -- anything else that was in the way keeps "Sections of the hardstand were obscured by ...".
  let obscured = obstructionsSentence(itemFields, inst, obscuredOf);
  if (nov && /carport/i.test(name)) {
    const all = many(itemFields, inst, ["obscuredBy"]);
    const car = all.some((o) => /parked car/i.test(o));
    const rest = all.filter((o) => !/parked car/i.test(o)).map(lower);
    if (car) obscured = ` A parked car obscured part of the hardstand.${rest.length ? ` Sections of the hardstand were obscured by ${joinList(rest)}.` : ""}`;
  }
  parts.push(
    `There is ${article(lowerName)} ${lowerName}${where}${constructionText}${cond.word ? `${linker} ${repairState(cond.word)}.` : "."}${obscured}${garagePartsLine(itemFields, inst)}`,
  );
  return houseTail(parts, itemFields, inst, nov ? NOV2026 : undefined);
};

const make_poolSpa = (nov: boolean, extra: DefectStyle = {}): Composer => (inst, itemFields, label) => {
  // A pool / spa divided into parts (Pool, Spa) is called with the part's name as `label`; the older single-item form is called with no label.
  const part = label && itemFields.some((f) => f.key === "present") ? label : "";
  if (isNotPresent(inst)) return part ? "" : "There is no pool or spa to the property.";
  // "pool", "spa" or "pool and spa" -- from the form's pool-or-spa choice when it has one.
  const kind = lower(one(itemFields, inst, ["poolKind"]));
  // The Nov 2026 report says "pool" or "spa", never "pool/spa": the inspector's answer, or "pool" when the form did not ask.
  if (nov) return novPool(inst, itemFields, typedCase(asString(inst.name)) || part || kind || "pool", part);
  const name = typedCase(asString(inst.name)) || part || kind || "pool/spa";
  const poolType = one(itemFields, inst, ["poolType"]);
  const position = one(itemFields, inst, ["position"]);
  const construction = many(itemFields, inst, ["construction", "constructed"]).map(lower);
  const paving = many(itemFields, inst, ["paving"]).map(lower);
  const cond = conditionOf(itemFields, inst);
  const fenceType = many(itemFields, inst, ["fenceType", "poolFence"]).map(lower);
  const fenceSafety = lower(one(itemFields, inst, ["fenceSafety"]));
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  const lowerPoolName = lower(name);
  const lowerPoolType = lower(poolType);
  parts.push(
    `There is ${article(lowerPoolName)} ${lowerPoolName} located at the ${position ? `${lower(position)} of the ` : ""}property${
      poolType ? `, ${article(lowerPoolType)} ${lowerPoolType}` : ""
    }${construction.length ? `, constructed of ${joinList(construction)}` : ""}${
      cond.word ? `, which${nov ? "" : " from limited views"} is ${repairState(cond.word)}` : ""
    }.${
      // The Nov 2026 template: "Observations of the structure were obscured or limited by water in the pool." and "The pool surrounds are paved with ...".
      nov && /pool|spa/i.test(lowerPoolName) ? ` Observations of the structure were obscured or limited by water in the ${lowerPoolName}.` : ""
    }${paving.length ? ` The ${nov ? `${lowerPoolName} ` : ""}surrounds are paved with ${joinList(paving)}.` : ""}${obstructionsSentence(itemFields, inst, "pool/spa area")}`,
  );
  // PPI House asks "There are signs of subsidence?" (no other report type's pool / spa form here does): said after the pool itself.
  const subsidence = itemFields.some((f) => f.key === "subsidence") ? poolSubsidenceSentence(asString(inst.subsidence), lowerPoolName) : "";
  if (subsidence) parts.push(subsidence);
  if (fenceType.length || fenceSafety) {
    // "Compliant" needs "appears to be ___"; the published templates' own options are already full phrases ("Appears to be okay", "No, does not appear to be safe").
    const safetyPhrase = /^appears/.test(fenceSafety)
      ? fenceSafety
      : /^no, /.test(fenceSafety)
        ? fenceSafety.slice(4)
        : fenceSafety
          ? `appears to be ${fenceSafety}`
          : "";
    const fenceName = `The ${part ? lower(part) : "pool"} fence`;
    // With no safety answer, only what the fence is made of is said (never "appears to be not observed").
    if (fenceType.length) parts.push(`${fenceName} is constructed of ${joinList(fenceType)}${safetyPhrase ? ` and ${safetyPhrase}` : ""}.`);
    else if (safetyPhrase) parts.push(`${fenceName} ${safetyPhrase}.`);
  }
  return houseTail(parts, itemFields, inst, nov ? { ...NOV2026, ...extra } : undefined);
};

/** "There are signs of subsidence?" -- Yes / No, and No access / Not in scope / Other where the form has them. Unanswered: nothing. */
function poolSubsidenceSentence(raw: string, name: string): string {
  if (raw === "yes") return `There are signs of subsidence around the ${name}.`;
  if (raw === "no") return `There are no signs of subsidence around the ${name}.`;
  if (raw === "no_access") return `The ${name} could not be checked for subsidence as there was no access.`;
  if (raw === "not_in_scope") return `Checking the ${name} for subsidence was not within the scope of this inspection.`;
  const typed = otherAnswerText(raw)?.trim();
  return typed ? `Subsidence: ${withPeriod(typed)}` : "";
}

/**
 * The Nov 2026 template's pool:
 * "There is a pool located at the rear of the property, constructed of concrete and tile, which is generally in satisfactory state of
 * repair. Observations of the structure were obscured or limited by water in the pool."
 * "The pool fence is constructed of glass panels and is in satisfactory condition with typical weathering. The pool surrounds are paved
 * with tiles in satisfactory condition."
 */
function novPool(inst: AnswerTree, itemFields: TemplateField[], name: string, part: string): string {
  const position = one(itemFields, inst, ["position"]);
  // An apartment complex's form asks the pool type ("in-ground pool"): it is printed after where the pool is.
  const poolType = lower(one(itemFields, inst, ["poolType"]));
  const construction = many(itemFields, inst, ["construction", "constructed"]).map(lower);
  const paving = many(itemFields, inst, ["paving"]).map(lower);
  const cond = conditionOf(itemFields, inst);
  const fenceType = many(itemFields, inst, ["fenceType", "poolFence"]).map(lower);
  const fenceSafety = lower(one(itemFields, inst, ["fenceSafety"]));
  const fenceCond = conditionOf(itemFields, inst, ["fenceCondition"]);
  const pavingCond = conditionOf(itemFields, inst, ["pavingCondition"]);
  const n = lower(name);
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  parts.push(
    `There is ${article(n)} ${n} located at the ${position ? `${lower(position)} of the ` : ""}property${poolType ? `, ${article(poolType)} ${poolType}` : ""}${construction.length ? `, constructed of ${joinList(construction)}` : ""}${
      cond.word ? `, which is ${repairState(cond.word)}` : ""
    }.${/pool|spa/i.test(n) ? ` Observations of the structure were obscured or limited by water in the ${n}.` : ""}${obstructionsSentence(itemFields, inst, `${n} area`)}`,
  );
  const fenceName = `The ${part ? lower(part) : "pool"} fence`;
  // The fence's condition when the form asks for it; otherwise what the inspector said about its safety ("appears to be okay").
  const safetyPhrase = /^appears/.test(fenceSafety) ? fenceSafety : /^no, /.test(fenceSafety) ? fenceSafety.slice(4) : fenceSafety ? `appears to be ${fenceSafety}` : "";
  // The fence's condition (the template's wording) and, when answered, whether it appears safe -- a safety answer is never dropped.
  const fenceState = fenceCond.word ? `is in ${fenceCond.word} condition${typically(fenceCond.word, "weathering")}${safetyPhrase ? ` and ${safetyPhrase}` : ""}` : safetyPhrase;
  const fence = fenceType.length ? `${fenceName} is constructed of ${joinList(fenceType)}${fenceState ? ` and ${fenceState}` : ""}.` : fenceState ? `${fenceName} ${fenceState}.` : "";
  const surrounds = paving.length ? `The ${n} surrounds are paved with ${joinList(paving)}${pavingCond.word ? ` in ${pavingCond.word} condition${typically(pavingCond.word, "wear and tear")}` : ""}.` : "";
  const second = [fence, surrounds].filter(Boolean).join(" ");
  if (second) parts.push(second);
  return houseTail(parts, itemFields, inst, NOV2026);
}

/** North/South/East/West read fine lower-cased mid-sentence ("facing north"); the 4 intercardinal abbreviations don't ("facing ne" reads like a typo) -- this spells them out instead. */
const COMPASS_EXPANSIONS: Record<string, string> = {
  NE: "north-east",
  NW: "north-west",
  SE: "south-east",
  SW: "south-west",
};
function compassPhrase(label: string): string {
  return COMPASS_EXPANSIONS[label] ?? lower(label);
}

const make_elevations = (nov: boolean): Composer => (inst, itemFields, label) => {
  if (isNotPresent(inst)) return "";
  const orientation = one(itemFields, inst, ["orientation"]);
  const cond = conditionOf(itemFields, inst);
  const claddingObs = many(itemFields, inst, ["claddingObs"]).map(lower);
  const windowDoorObs = many(itemFields, inst, ["windowDoorObs"]).map(lower);
  const partyWall = yesNo(inst, "partyWall");
  const partyWallNumber = asString(inst.partyWallNumber).trim();
  const partial = many(itemFields, inst, ["partialInspection"]).map(lower);
  // "N/A" on "Could only be partly inspected to the" (Dec 2026): `many` already leaves it out, so no "Could only be partly inspected"
  // sentence; on a party wall it also means the wall is not "could not be inspected" -- its condition is given as for any elevation.
  const partlyNotApplicable = asStringArray(inst.partialInspection).includes("not_applicable_item");
  // "to the front and rear", "to the parapet above the roof line": the options are places, some already worded "To parapet ..."
  const partialPlaces = partial.map((p) => p.replace(/^to\s+(the\s+)?/, ""));
  const partialText = partialPlaces.every((p) => !/\s/.test(p)) ? `the ${joinList(partialPlaces)}` : joinList(partialPlaces.map((p) => `the ${p}`));
  const side = lower(label);
  // The elevation's own heading, as the report prints it: "Front Elevation (east)".
  const parts: string[] = [`ROOMHEAD::${capitalize(side)} Elevation${orientation ? ` (${compassPhrase(orientation)})` : ""}`];
  if (cond.tag) parts.push(cond.tag);
  const gradeSentence = cond.word ? typicalCondition(cond.word) : "";
  const at = /^\d/.test(partyWallNumber) ? `No. ${partyWallNumber}` : partyWallNumber;
  // A party wall, and what could be seen of it: "The right elevation is a party wall abutting the next property at No. 2 and could only be partly inspected to the rear which is in satisfactory and in typical condition."
  let access = "";
  let gradeSaid = false;
  if (partyWall && partial.length && nov) {
    // The Nov 2026 template: "... and could only be partly inspected to the rear. To the sections observed, it appears to be in satisfactory and typical condition."
    const grade = cond.word ? ` To the sections observed, it appears to be in ${cond.word === "satisfactory" ? "satisfactory and typical" : cond.word} condition.` : "";
    access = `The ${side} elevation is a party wall abutting the next property${at ? ` at ${at}` : ""} and could only be partly inspected to ${partialText}.${grade}`;
    gradeSaid = true;
  } else if (partyWall && partial.length) {
    const grade = cond.word ? ` which is in ${cond.word === "satisfactory" ? "satisfactory and in typical" : cond.word} condition` : "";
    access = `The ${side} elevation is a party wall abutting the next property${at ? ` at ${at}` : ""} and could only be partly inspected to ${partialText}${grade}.`;
    gradeSaid = true;
  } else if (partyWall && partlyNotApplicable) {
    access = `The ${side} elevation is a party wall abutting the next property${at ? ` at ${at}` : ""}.`;
  } else if (partyWall) {
    // Not inspected at all: there is no condition to state.
    access = `The ${side} elevation is a party wall abutting the next property${at ? ` at ${at}` : ""} and could not be inspected.`;
    gradeSaid = true;
  } else if (partial.length) {
    access = `Could only be partly inspected to ${partialText}.`;
  }
  parts.push(
    `${[access, gradeSaid ? "" : gradeSentence, overviewIfIssue(itemFields, inst, ["damageSummary"])].filter(Boolean).join(" ")}${
      claddingObs.length ? ` ${capitalize(joinList(claddingObs))} noted to the cladding.` : ""
    }${windowDoorObs.length ? ` ${capitalize(joinList(windowDoorObs))} noted to windows/doors.` : ""}${obstructionsSentence(
      itemFields,
      inst,
      "",
    )}${observationLine(itemFields, inst, ["cladding"], "Cladding")}${observationLine(
      itemFields,
      inst,
      ["windowsDoors"],
      "Windows and doors",
    )}${observationLine(itemFields, inst, ["eaves"], "Eaves")}${observationLine(itemFields, inst, ["downpipesGutters"], "Downpipes and gutters")}`.trim(),
  );
  return houseTail(parts, itemFields, inst, nov ? NOV2026 : undefined);
};

const LOWER_ROOF_NOT_INSPECTED = "The lower level roofing was not inspected.";

/** The heading and sentence of an elevation the inspector answered was not inspected: "Left Elevation" / "The left elevation was not inspected." */
export function elevationNotInspected(label: string, said = "was not inspected"): string {
  return `ROOMHEAD::${capitalize(lower(label))} Elevation\n\nThe ${lower(label)} elevation ${said}.`;
}

/** "Was this elevation inspected? No" and "Was this part of the roof inspected? No", with the names the report gives each. */
function notInspected(sectionKey: string, inst: AnswerTree, _itemFields: TemplateField[], label: string): string | undefined {
  if (asString(inst.inScope) !== "no") return undefined;
  if (sectionKey === "elevations") return elevationNotInspected(label);
  if (sectionKey === "roof_chimneys") return /lower/i.test(label) ? LOWER_ROOF_NOT_INSPECTED : "The roof covering was not inspected.";
  return undefined;
}

/** What the roof status choices say in the report. */
export function roofStatusSentence(status: string): string {
  const s = status.toLowerCase();
  if (/^not applicable/.test(s)) return "";
  if (/^no chimney/.test(s)) return "There are no chimneys visible.";
  if (/limited observations from ground level using camera zoom/.test(s)) return "Comments are based on limited observations from the ground only and using a camera zoom.";
  // The choice "Could not observe due to flat roof", as a sentence.
  if (/^could not observe due to flat roof/.test(s)) return "The roof covering could not be observed as the roof is flat.";
  return `${capitalize(status)}.`;
}

/**
 * The roof's "Comments are based on" (manager feedback 24 Dec 2026, part 3): one sentence from the choices, in the form's order --
 * "Comments are based on limited observations from ground level using camera zoom and monopod and aerial photographs captured using a
 * drone." Nothing when none is chosen. When it is answered it is the roof's only "Comments are based on" sentence: the one worked out from
 * "Inspection status / limitations" (camera zoom, ladder, balcony, upstairs windows) is left out.
 */
export function roofCommentsBasedOn(itemFields: TemplateField[], inst: AnswerTree): string {
  const chosen = many(itemFields, inst, ["commentsBasedOn"]);
  if (!chosen.length) return "";
  const order = (itemFields.find((f) => f.key === "commentsBasedOn")?.options ?? []).map((o) => o.label);
  const rank = (l: string) => (order.indexOf(l) < 0 ? order.length : order.indexOf(l));
  return `Comments are based on ${joinList([...chosen].sort((x, y) => rank(x) - rank(y)))}.`;
}

const make_roofChimneys = (nov: boolean): Composer => (inst, itemFields, label) => {
  if (isNotPresent(inst)) return "";
  const status = many(itemFields, inst, ["inspectionStatus"]);
  // The roof of a single-storey house has no upper / lower: the first roof is simply "the roof covering".
  const lowerRoof = /lower/i.test(label);
  if (nov) return novRoof(inst, itemFields, status, lowerRoof);
  // Everything on this roof is "not applicable" (single storey, apartment): nothing to say.
  if (status.length > 0 && status.every((x) => /^not applicable/i.test(x)) && !asString(inst.notes) && !many(itemFields, inst, ["generalCondition"]).length) return "";
  const covering = materialWords(many(itemFields, inst, ["coveringType"]).map(lower));
  // "General Condition" is what was noted on some forms and the roof's grade on others (Poor, Fair ...). A grade is said once, as the
  // condition, and what was observed is asked on its own ("General Observations").
  const graded = itemFields.some((f) => f.key === "generalCondition" && f.type === "color-select");
  const noted = many(itemFields, inst, graded ? ["generalObservations"] : ["generalCondition", "generalObservations"]);
  const satisfactoryToFair = noted.some((n) => /^satisfactory to fair with typical weathering$/i.test(n));
  const others = noted.filter((n) => !/^satisfactory to fair with typical weathering$/i.test(n));
  const chimney = others.filter((n) => /^chimney appears/i.test(n)).map((n) => `${capitalize(n)}.`);
  const observed = others.filter((n) => !/^chimney appears/i.test(n)).map(lower);
  const cond = conditionOf(itemFields, inst);
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  // The Nov 2026 template: "The lower level roofing generally appears to be in ... condition."
  const subject = lowerRoof ? (nov ? "The lower level roofing" : "The lower roof covering") : "The roof covering";
  const appears = lowerRoof && nov ? "generally appears" : "appears";
  const gradePhrase = satisfactoryToFair ? "satisfactory to fair condition with typical weathering" : cond.word ? `${cond.word} condition` : "";
  const main = gradePhrase
    ? `${subject} ${appears} to be in ${gradePhrase}${covering.length ? `, constructed of ${joinList(covering)}` : ""}.`
    : covering.length
      ? `${subject} is constructed of ${joinList(covering)}.`
      : "";
  const basedOn = roofCommentsBasedOn(itemFields, inst);
  const statusSentences = status.map((x) => (basedOn && /limited observations from ground level using camera zoom/i.test(x) ? "" : roofStatusSentence(x)));
  const text = [main, basedOn, ...statusSentences, observed.length ? `${capitalize(joinList(observed))} noted.` : "", ...chimney].filter(Boolean).join(" ");
  if (text) parts.push(text);
  const notes = asString(inst.notes);
  const damages = houseDamageSentences(inst, itemFields, { style: nov ? NOV2026 : undefined });
  if (damages) parts.push(damages);
  if (notes) parts.push(withPeriod(notes));
  return parts.join("\n\n");
};

/** Where the roof was seen from, as the Nov 2026 template words it after "Comments are based on limited observations". */
function roofViewpoint(status: string, lowerRoof: boolean): string {
  const s = status.toLowerCase();
  if (/camera zoom/.test(s) && /ground/.test(s)) return "from the ground only and using a camera zoom";
  if (/ladder/.test(s)) return "standing on a ladder to the lower roof and from the ground using a camera zoom";
  if (/balcony/.test(s)) return lowerRoof ? "from the upper balcony" : "from balcony over sections of roofing";
  if (/upstairs windows/.test(s)) return "from the upstairs windows";
  return "";
}

/**
 * The Nov 2026 template's roof:
 * "The roof covering appears to be in fair condition with cracked tiles. Comments are based on limited observations from the ground only
 * and using a camera zoom." / "The lower level roofing generally appears to be in satisfactory condition." / "There are no chimneys
 * visible." / "The chimney is constructed of brick and appears to be in fair condition with gaps and cracking to the brickwork." /
 * an apartment: "The roof could not be inspected as the building is a multi-level building complex. ..."
 */
function novRoof(inst: AnswerTree, itemFields: TemplateField[], status: string[], lowerRoof: boolean): string {
  const apartment = status.some((x) => /^not applicable\s*-\s*apartment/i.test(x));
  const covering = materialWords(many(itemFields, inst, ["coveringType"]).map(lower));
  const noted = many(itemFields, inst, ["generalCondition", "generalObservations"]);
  const satisfactoryToFair = noted.some((n) => /^satisfactory to fair with typical weathering$/i.test(n));
  const chimneyNoted = noted.filter((n) => /chimney/i.test(n));
  const roofNoted = noted.filter((n) => !/chimney/i.test(n) && !/^satisfactory to fair with typical weathering$/i.test(n)).map(lower);
  const cond = conditionOf(itemFields, inst);
  const notes = asString(inst.notes);
  const recordedDamages = houseDamageSentences(inst, itemFields, { style: NOV2026 });
  const nothingRecorded = !covering.length && !noted.length && !cond.word && !notes && !recordedDamages;
  const damages = recordedDamages;
  // Every status "not applicable": an apartment's roof gets the template's complex sentence (once, on the main roof); a single-storey house's "lower roof" says nothing.
  if (status.length > 0 && status.every((x) => /^not applicable/i.test(x)) && nothingRecorded) {
    return apartment && !lowerRoof
      ? "The roof could not be inspected as the building is a multi-level building complex. Roof coverings in a unit complex are common property and need to be maintained through the Owners Corporation."
      : "";
  }
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  const subject = `${lowerRoof ? "The lower level roofing" : "The roof covering"}${covering.length ? ` of ${joinList(covering)}` : ""}`;
  const appears = lowerRoof ? "generally appears" : "appears";
  const grade = satisfactoryToFair ? "satisfactory to fair" : cond.word;
  // The main roof: "in {grade} condition with {what was noted}" ("typical weathering" for a satisfactory roof). The template's lower roof
  // is just "in {grade} condition", so "with" there only carries what was noted.
  const withWhat = [!lowerRoof && (satisfactoryToFair || cond.word === "satisfactory") ? "typical weathering" : "", ...roofNoted].filter(Boolean);
  const main = grade
    ? `${subject} ${appears} to be in ${grade} condition${withWhat.length ? ` with ${joinList(withWhat)}` : ""}.`
    : covering.length
      ? `${subject} was observed.${roofNoted.length ? ` ${capitalize(joinList(roofNoted))} noted.` : ""}`
      : roofNoted.length
        ? `${capitalize(joinList(roofNoted))} noted.`
        : "";
  const viewpoints = status.map((x) => roofViewpoint(x, lowerRoof)).filter(Boolean);
  const comments = roofCommentsBasedOn(itemFields, inst) || (viewpoints.length ? `Comments are based on limited observations ${joinList(viewpoints)}.` : "");
  const otherStatus = status
    .filter((x) => !roofViewpoint(x, lowerRoof))
    .map((x) => (/^not applicable/i.test(x) ? "" : roofStatusSentence(x)))
    .filter(Boolean);
  // The chimney: "The chimney is constructed of {material} and appears to be in {grade} condition with {what was noted}."
  const chimneyMaterial = materialWords(many(itemFields, inst, ["chimneyMaterial"]).map(lower));
  const chimneyCond = conditionOf(itemFields, inst, ["chimneyCondition"]);
  const gaps = chimneyNoted.some((n) => /gaps|cracking/i.test(n));
  const unstable = chimneyNoted.some((n) => /unstable/i.test(n));
  let chimney = "";
  if (chimneyCond.word) {
    const chWith = [gaps ? "gaps and cracking to the brickwork" : chimneyCond.word === "satisfactory" ? "typical weathering" : ""].filter(Boolean);
    chimney = `The chimney ${chimneyMaterial.length ? `is constructed of ${joinList(chimneyMaterial)} and ` : ""}appears to be in ${chimneyCond.word} condition${chWith.length ? ` with ${chWith[0]}` : ""}.${unstable ? " The chimney appears to be unstable." : ""}`;
  } else if (chimneyMaterial.length || gaps || unstable) {
    chimney = [
      chimneyMaterial.length ? `The chimney is constructed of ${joinList(chimneyMaterial)}.` : "",
      gaps ? "There are gaps and cracking to the chimney brickwork." : "",
      unstable ? "The chimney appears to be unstable." : "",
    ].filter(Boolean).join(" ");
  }
  const text = [main, comments, ...otherStatus].filter(Boolean).join(" ");
  if (text) parts.push(text);
  // The template's chimney is its own paragraph, ending with the same "Comments are based on ..." as the roof.
  if (chimney) parts.push([chimney, comments].filter(Boolean).join(" "));
  if (damages) parts.push(damages);
  if (notes) parts.push(withPeriod(notes));
  return parts.join("\n\n");
}

/** "1st floor" -> "FIRST FLOOR" etc. -- the band ReportSection.tsx draws above each floor's rooms. */
function floorHeading(label: string): string {
  if (/^1st\b/i.test(label)) return "FIRST FLOOR";
  if (/^2nd\b/i.test(label)) return "SECOND FLOOR";
  if (/^3rd\b/i.test(label)) return "THIRD FLOOR";
  return label.toUpperCase();
}

/**
 * The Nov 2026 template's room headings for the form's standard rooms, used when the inspector leaves the room name blank
 * ("Entry and Hallway", "Kitchen, Living and Dining", "Toilet", "Stairwell", "Balcony", "Other room"). A typed name always wins.
 */
const TEMPLATE_ROOM_NAMES: Record<string, string> = {
  "front entry and hallway": "Entry and Hallway",
  "kitchen / family / living": "Kitchen, Living and Dining",
  "lounge (separate, if any)": "Lounge",
  "dining (separate, if any)": "Dining",
  "bedroom 4 / study": "Bedroom 4",
  "wc / powder room": "Toilet",
  "stairs / stairwell / landing / hallway": "Stairwell",
  "balcony / terrace": "Balcony",
  "other internal area": "Other room",
};

/** What a room is called inside a sentence: "The entry and hallway are ...", "The bedroom and ensuite are ...", "The bathroom is ...". */
export function roomSubject(label: string): { subject: string; plural: boolean } {
  // "Kitchen / Family / Living" -> "kitchen, family and living"
  const listed = lower(label).split(/\s*\/\s*/);
  let name = (listed.length > 1 ? `${listed.slice(0, -1).join(", ")} and ${listed[listed.length - 1]}` : listed[0])
    .replace(/\s*&\s*/g, " and ")
    .replace(/\s+\d+\b/g, "") // "bedroom 1" -> "bedroom"
    .replace(/\s+\(.*\)\s*$/, "")
    .trim();
  // A toilet block ("WC Male / Female") is just "the toilets".
  if (/^wc\b/i.test(name)) return { subject: "toilets", plural: true };
  const parts = name.split(/,\s*|\s+and\s+/).filter(Boolean);
  // "kitchen, family and living" are areas; "entry and hallway" and "bedroom and ensuite" are two rooms; "offices" and "storerooms" are plural by themselves.
  const plural = parts.length > 1 || /[^s]s$/.test(name);
  if (parts.length > 2) name = `${name} areas`;
  return { subject: name, plural };
}

const make_internalAreas = (nov: boolean): Composer => (inst, itemFields, rawLabel) => {
  if (isNotPresent(inst)) return "";
  // An inspector-added extra room with no name typed is labelled "Rooms 11" by the list -- that isn't a heading.
  const typedName = asString(inst.roomName).trim();
  const standardLabel = /^rooms?\b.*\s\d+$/i.test(rawLabel) ? "Other room" : rawLabel;
  const baseLabel = typedName || (nov ? TEMPLATE_ROOM_NAMES[standardLabel.toLowerCase()] ?? standardLabel : standardLabel);
  // "Bedroom 1 [x] with Ensuite" is headed and worded "Bedroom 1 and ensuite" / "The bedroom and ensuite are ...".
  const label = yesNo(inst, "withEnsuite") && !/ensuite/i.test(baseLabel) ? `${baseLabel} and ensuite` : baseLabel;
  const cond = conditionOf(itemFields, inst);
  const moisture = many(itemFields, inst, ["moistureObservations"]).map(lower);
  const parts: string[] = [];
  // Room name as its own bold heading (see ReportSection.tsx's "ROOMHEAD::" handling), matching the reference report's "Bedroom 4" / "Bathroom" style.
  parts.push(`ROOMHEAD::${label}`);
  if (cond.tag) parts.push(cond.tag);
  const room = roomSubject(label);
  // "The bathroom is in satisfactory and typical condition." -- other grades: "The kitchen is in fair condition."
  // The Nov 2026 template words a room under its own heading: "Satisfactory and in typical condition." (another grade: "It is in fair condition.").
  const grade = !cond.word
    ? ""
    : nov
      ? typicalCondition(cond.word)
      : `The ${room.subject} ${room.plural ? "are" : "is"} in ${cond.word === "satisfactory" ? "satisfactory and typical" : cond.word} condition.`;
  const overview = overviewIfIssue(itemFields, inst, ["damageSummary"]);
  const text = `${[grade, overview].filter(Boolean).join(" ")}${obstructionsSentence(itemFields, inst, "")}${moisture.length ? ` ${capitalize(joinList(moisture))} noted.` : ""}`.trim();
  if (text) parts.push(text);
  return houseTail(parts, itemFields, inst, nov ? NOV2026_INTERNAL : undefined);
};

/** Internal Areas' section-level answers (everything above the room list) that are composed into prose by `make_internalAreasLeadIn` rather than printed as "Label: value." lines. */
const INTERNAL_AREAS_LEAD_IN_KEYS = new Set([
  "renovationsInProgress",
  "renovationsRooms",
  "safetyAdvisories",
  "safetyAdvisoryTypes",
  "safetyAdvisoryTypesOther",
  "safetyAdvisoryNotes",
  "roomsNotAccessed",
  "movementObserved",
  "movementWhere",
  // The four movement questions (shared.ts MOVEMENT_CHECKS; listed here, as this set is built while shared.ts may still be loading).
  "bouncyFloors",
  "bouncyFloorsWhere",
  "slopingFloors",
  "slopingFloorsWhere",
  "bindingDoors",
  "bindingDoorsWhere",
  "bindingWindows",
  "bindingWindowsWhere",
  "generalConditionComments",
  "generalConditionCommentsOther",
]);

/** A grade that says nothing is wrong. */
const nothingWrong = (word: string): boolean => word === "satisfactory" || word === "new";

/**
 * `findingsOnly` (Dilapidation House, Dec 24 2026): the two statements every ordinary inspection printed here are gone -- "There are
 * other general condition issues in the internal areas, which are in satisfactory condition." and "No bouncy floors were observed. No
 * sloping floors were observed. ...". What was found is still said: a fair, average or poor grade, the inspector's own note, movement
 * seen (or that could not be checked), renovations, a safety advisory, rooms not accessed.
 */
const make_internalAreasLeadIn = (findingsOnly: boolean) => (scope: AnswerTree, templateFields: TemplateField[]): string => {
  const parts: string[] = [];
  if (yesNo(scope, "renovationsInProgress")) {
    const rooms = asString(scope.renovationsRooms).trim();
    parts.push(rooms ? `Renovations in progress to ${lower(rooms)}.` : "Renovations were in progress at the time of the inspection.");
  }
  if (yesNo(scope, "safetyAdvisories")) {
    const types = many(templateFields, scope, ["safetyAdvisoryTypes"]).map(lower);
    const notes = asString(scope.safetyAdvisoryNotes).trim();
    parts.push(
      `${types.length ? `A safety advisory was given to the owner regarding ${joinList(types)}.` : "A safety advisory was given to the owner."}${
        notes ? ` ${capitalize(withPeriod(notes))}` : ""
      }`,
    );
  }
  const notAccessed = asString(scope.roomsNotAccessed).trim();
  if (notAccessed) parts.push(`No access granted to ${withPeriod(midSentence(notAccessed))}`);
  // "Other general condition issues -- note the areas affected": a grade, and the inspector's own note of what and where.
  const generalCond = conditionOf(templateFields, scope, ["generalConditionComments"]);
  const generalNote = asString(scope.generalConditionCommentsOther).trim();
  if (generalNote || (generalCond.word && !(findingsOnly && nothingWrong(generalCond.word)))) {
    parts.push(
      `${generalCond.word ? `There are other general condition issues in the internal areas, which are in ${generalCond.word} condition.` : "There are other general condition issues in the internal areas."}${generalNote ? ` ${capitalize(withPeriod(generalNote))}` : ""}`,
    );
  }
  // The four movement questions (December 2026); an inspection made before them prints its one movement answer as it always did.
  if (movementChecksAnswered(scope, "")) parts.push(movementChecks(scope, "", findingsOnly));
  else if (yesNo(scope, "movementObserved")) {
    const where = asString(scope.movementWhere).trim();
    parts.push(`Movement was observed in the internal areas${where ? `, at ${midSentence(where).replace(/[.\s]+$/, "")}` : ""}.`);
  }
  return parts.filter(Boolean).join("\n\n");
};

/** Internal Areas' statements above the rooms as every report type but Dilapidation House prints them. */
export const INTERNAL_AREAS_LEAD_IN = { sectionKey: "internal_areas", keys: INTERNAL_AREAS_LEAD_IN_KEYS, compose: make_internalAreasLeadIn(false) };

// ---- Report texts saved before Dec 24 2026 --------------------------------------------------------------------------------------
// A section's text is written when it is saved. What was dropped or corrected since is put right when it prints (savedText.ts).

/** The Description's "Construction is": a single storey house (a typed answer that says single storey counts). */
export function isSingleStorey(description: AnswerTree | undefined): boolean {
  const raw = asString(description?.constructionIs);
  return /\bsingle[\s_-]*(?:stor(?:e)?y|level)/i.test(otherAnswerText(raw) ?? raw);
}

const STANDING_CONDITION = /^There are other general condition issues in the internal areas, which are in (?:satisfactory|new) condition\.$/;
const FLOOR_LINE = /^(?:LEVEL \d+|[A-Z]+ FLOOR|LOWER GROUND|MEZZANINE|BASEMENT)$/;

/** A saved movement paragraph without its "No bouncy floors were observed." sentences; any other paragraph as it is. */
function movementFindings(line: string): string {
  const generated = MOVEMENT_CHECKS.some(
    ({ name, noun, check }) =>
      line.startsWith(nothingObserved(name)) || line.startsWith(`${name} were observed`) || line.startsWith(`${name}: `) ||
      line.startsWith(`The ${noun} could not be checked for ${check}`) || line.startsWith(`Checking the ${noun} for ${check}`),
  );
  if (!generated) return line;
  return MOVEMENT_CHECKS.reduce((text, { name }) => text.replace(nothingObserved(name), ""), line).replace(/ {2,}/g, " ").trim();
}

/** What a saved Dilapidation House paragraph prints as today: the garage sentence, the statements above the rooms, a single storey house's floor heading. */
function savedLines(sectionKey: string, lines: string[], description?: AnswerTree): string[] {
  // A single storey house has no lower level roofing: "No" on its tab ("Was this part of the roof inspected?") says nothing about the house.
  if (sectionKey === "roof_chimneys") return isSingleStorey(description) ? lines.map((line) => (line === LOWER_ROOF_NOT_INSPECTED ? "" : line)) : lines;
  if (sectionKey === "garage_carport_sheds") {
    // "There is a garage to the house at the front, ..." -- the word "attached" was missing. How it is attached, when the inspector typed
    // it ("connected to the house"), is left as it is.
    return lines.map((line) =>
      line.replace(
        /^(There is an? (?:(?!\b(?:attached|adjacent|adjoining|abutting|connected|joined|linked|fixed|next|close|built|located)\b)[^.,])+?) to the house(?= at the |, |\.|$)/i,
        "$1 attached to the house",
      ),
    );
  }
  if (sectionKey !== "internal_areas") return lines;
  // A single storey house has one floor, so its heading says nothing -- unless a room was put on another floor.
  const oneFloor = isSingleStorey(description) && lines.every((line) => line === "GROUND FLOOR" || !FLOOR_LINE.test(line));
  const firstRoom = lines.findIndex((line) => line.startsWith("ROOMHEAD::") || FLOOR_LINE.test(line));
  return lines.map((line, i) => {
    if (line === "GROUND FLOOR") return oneFloor ? "" : line;
    if (firstRoom >= 0 && i > firstRoom) return line;
    return STANDING_CONDITION.test(line) ? "" : movementFindings(line);
  });
}

/**
 * Description & Overview's property-description fields, composed into the
 * reference template's flowing prose ("The property is a single storey
 * house, facing north on a flat block of land and estimated to have been
 * constructed around 1980s. It is constructed of brick walls on concrete
 * slab with a pitched roof and a covering of concrete tiles. Windows are
 * constructed of aluminium.") instead of one "Label: value." line per field.
 * Unlike every other composer here, this one runs on the section's own flat
 * top-level fields directly (there's no repeating-group / per-instance
 * wrapper for Description) -- see templateFields.ts's `isFlatComposedSection`.
 * The section's other fields (site address, scope, safety) aren't part of
 * this paragraph; they stay in `fields` for the reviewer's own editing view.
 */
const description: Composer = (inst, itemFields) => {
  const constructionType = one(itemFields, inst, ["constructionIs"]);
  const streetFrontage = one(itemFields, inst, ["streetFrontage"]);
  const blockSlope = one(itemFields, inst, ["blockSlope"]);
  // "Is the property under construction?" decides which of the two is said; without an answer (before the question), the year comes first.
  const constructedYear = inst.underConstruction === "yes" ? "" : asString(inst.constructedYear).trim();
  const underConstructionStage = inst.underConstruction === "no" ? "" : asString(inst.underConstructionStage);
  // "Not applicable" is the first-floor cladding's way of saying there is no first floor -- it isn't a material.
  const wallGround = materialWords(many(itemFields, inst, ["wallCladdingGround"]).map(lower));
  const wallFirst = materialWords(
    many(itemFields, inst, ["wallCladdingFirst"])
      .map(lower)
      .filter((w) => w !== "not applicable"),
  );
  const foundations = one(itemFields, inst, ["foundations"]);
  const roofDesign = one(itemFields, inst, ["roofDesign"]);
  const roofCovering = materialWords(many(itemFields, inst, ["roofCovering"]).map(lower));
  const windows = materialWords(many(itemFields, inst, ["windows"]).map(lower));

  const parts: string[] = [];

  const frontageBlockBits: string[] = [];
  if (streetFrontage) frontageBlockBits.push(`facing ${compassPhrase(streetFrontage)}`);
  if (blockSlope) frontageBlockBits.push(`on a ${lower(blockSlope)} block of land`);
  // The template's "around the 1990s" for a decade; a year stays "around 1995".
  const decade = /^(\d{3}0)'?s$/i.exec(constructedYear);
  const ageBit = constructedYear
    ? `estimated to have been constructed around ${decade ? `the ${decade[1]}s` : constructedYear}`
    : underConstructionStage
      ? // If the inspector's own typed stage already says "stage" ("Frame Stage"), appending it again used to produce "frame stage stage".
        `currently under construction at ${lower(typedCase(underConstructionStage))}${/\bstage\b/i.test(underConstructionStage) ? "" : " stage"}`
      : "";
  const openingClauses = [frontageBlockBits.join(" "), ageBit].filter(Boolean);
  if (constructionType || openingClauses.length) {
    if (constructionType) {
      const lowerConstructionType = lower(constructionType);
      const subject = `The property is ${article(lowerConstructionType)} ${lowerConstructionType}`;
      parts.push(openingClauses.length ? `${subject}, ${joinClauses(openingClauses)}.` : `${subject}.`);
    } else {
      // No stray "The property is, facing..." comma when there's no construction-type clause in front of it to attach to.
      parts.push(`The property is ${joinClauses(openingClauses)}.`);
    }
  }

  const wallsBit = wallGround.length
    ? `${wallsOf(wallGround)}${wallFirst.length ? ` to the ground floor and ${joinList(wallFirst.map(wallNoun))} to the first floor` : ""}`
    : wallFirst.length
      ? // First-floor cladding recorded with no ground-floor answer used to drop the floor distinction entirely, reading as if the whole building were clad in it.
        `${wallsOf(wallFirst)} to the first floor`
      : "";
  const buildClauses: string[] = [];
  if (wallsBit) buildClauses.push(`constructed of ${wallsBit}`);
  if (foundations) buildClauses.push(`on ${lower(foundations)}`);
  if (roofDesign) buildClauses.push(/^combo of /i.test(roofDesign) ? `with a combination of ${lower(roofDesign).slice(9)} roofs` : `with a ${lower(roofDesign)} roof`);
  if (roofCovering.length) buildClauses.push(`a covering of ${joinList(roofCovering)}`);
  if (buildClauses.length) parts.push(`It is ${joinClauses(buildClauses)}.`);

  if (windows.length) parts.push(`Windows are constructed of ${joinList(windows)}.`);

  // The template's extension: "There is an extension to the rear built around 2010. It is constructed of weatherboard walls on concrete
  // slab with a pitched roof and a covering of colorbond." -- once the form asks about an extension.
  const extWhere = one(itemFields, inst, ["extensionLocation"]);
  const extYear = asString(inst.extensionYear).trim();
  const extWalls = materialWords(many(itemFields, inst, ["extensionWalls"]).map(lower));
  const extFoundations = one(itemFields, inst, ["extensionFoundations"]);
  const extRoof = one(itemFields, inst, ["extensionRoofDesign"]);
  const extCovering = materialWords(many(itemFields, inst, ["extensionRoofCovering"]).map(lower));
  let extension = "";
  if (asString(inst.extensionPresent) !== "no" && (extWhere || extYear || extWalls.length)) {
    const ext: string[] = [`There is an extension${extWhere ? ` to the ${lower(extWhere)}` : ""}${extYear ? ` built around ${extYear}` : ""}.`];
    const c: string[] = [];
    if (extWalls.length) c.push(`constructed of ${wallsOf(extWalls)}`);
    if (extFoundations) c.push(`on ${lower(extFoundations)}`);
    if (extRoof) c.push(`with a ${lower(extRoof)} roof`);
    if (extCovering.length) c.push(`a covering of ${joinList(extCovering)}`);
    if (c.length) ext.push(`It is ${joinClauses(c)}.`);
    extension = ext.join(" ");
  }

  // The scope and safety answers follow the property description, each as its own paragraph.
  return [parts.join(" "), extension, ...scopeAndSafetyParagraphs(inst)].filter(Boolean).join("\n\n");
};

/**
 * Notes & Post Project's two checklist-style repeating-groups ("Movement /
 * Safety Checklist" -- 6 fixed yes/no items with a gated detail box -- and
 * user-addable "No Access Areas"). Both route through this one composer
 * (templateFields.ts keys every repeating-group inside a section by that
 * section's key, not the field's own key), disambiguated by which fields
 * `itemFields` actually has. Unlike every other section, a checklist item
 * answered "No" -- the common case -- produces NOTHING here instead of a
 * "Bouncy / Squeaking Floors: Observed?: No." line, so an inspection with
 * nothing notable ends up with a genuinely empty reportText. That emptiness
 * is what lets ReportView.tsx hide the whole "NOTES" heading/list, matching
 * the reference report, which omits this section entirely rather than
 * printing a wall of "nothing to report" boilerplate.
 */
const notes: Composer = (inst, itemFields, label) => {
  const isChecklistItem = itemFields.some((f) => f.key === "value") && itemFields.some((f) => f.key === "note");
  if (isChecklistItem) {
    if (asString(inst.value) !== "yes") return "";
    const note = asString(inst.note).trim();
    // The published checklist's labels are sentence openers waiting for a detail ("Floors are bouncy / squeaking at…", "...vibrations. Where?"), not standalone item names -- the note completes them.
    if (/…$|\.\.\.$/.test(label)) {
      const opener = label.replace(/\s*(…|\.\.\.)$/, "");
      if (!note) return withPeriod(opener.replace(/\s+at$/i, ""));
      return /\sat$/i.test(opener) ? `${opener} ${withPeriod(note)}` : `${withPeriod(opener)} ${withPeriod(note)}`;
    }
    if (/\bWhere\?$/.test(label)) {
      const base = label.replace(/\s*Where\?$/, "");
      return `${base}${note ? ` This is at ${note.replace(/[.\s]+$/, "")}.` : ""}`;
    }
    return `${label} observed.${note ? ` ${withPeriod(note)}` : ""}`;
  }
  const isNoAccessItem = itemFields.some((f) => f.key === "area") && itemFields.some((f) => f.key === "reason");
  if (isNoAccessItem) {
    const area = asString(inst.area);
    const reason = asString(inst.reason);
    if (!area && !reason) return "";
    const line = `No access was granted to ${area || "an area of the property"}${reason ? ` (${reason.replace(/[.\s]+$/, "")})` : ""}`;
    return withPeriod(line);
  }
  return "";
};


/**
 * An extra structure the inspector added ("Water tank"): "There is a water tank, constructed of metal, which is generally in
 * satisfactory state of repair." then its defects and notes.
 */
const make_customStructure = (nov: boolean, extra: DefectStyle = {}): Composer => (inst, itemFields) => {
  const description = lower(typedCase(asString(inst.description).trim()));
  const materials = materialWords(many(itemFields, inst, ["material"]).map(lower).map(amp));
  const cond = conditionOf(itemFields, inst);
  const parts: string[] = [];
  if (cond.tag) parts.push(cond.tag);
  const subject = description ? `There is ${article(description)} ${description}` : "There is an additional structure";
  parts.push(`${subject}${materials.length ? `, constructed of ${joinList(materials)}` : ""}${cond.word ? `, which is ${repairState(cond.word)}` : ""}.`);
  return houseTail(parts, itemFields, inst, nov ? { ...NOV2026, ...extra } : undefined);
};

function composerSet(nov: boolean): Record<string, Composer> {
  return {
    custom_structure: make_customStructure(nov),
    description,
    notes,
    driveway: make_driveway(nov),
    paving_paths: make_pavingPaths(nov),
    fences: make_fences(nov),
    retaining_walls: make_retainingWalls(nov),
    garage_carport_sheds: make_garageCarportSheds(nov),
    pool_spa: make_poolSpa(nov),
    elevations: make_elevations(nov),
    roof_chimneys: make_roofChimneys(nov),
    internal_areas: make_internalAreas(nov),
  };
}

/**
 * The house sentences as the other report types reuse them (Apartment, Commercial, Public Assets, and the provisional types):
 * unchanged by the Nov 2026 Residential template, whose wording is for Dilapidation / Residential House only.
 */
export const residentialHouseComposers: Record<string, Composer> = composerSet(false);

/** The sentences for Dilapidation / Residential House, worded as Houspect's Nov 2026 office template words them. */
export const residentialHouseComposersNov2026: Record<string, Composer> = composerSet(true);

/**
 * The Multi Level Office template's (Apartment's) defects: "At the hallway wall, there is a crack starting at the door head and running to
 * the cornice." -- no severity word, no direction word when the start or end says where it runs -- and anything else as its "There is
 * damage to the ... at ...", naming the damage ("There is weathering to the sheet joints at the stairwell cladding.").
 */
export const MULTI_LEVEL: DefectStyle = { noSeverity: true, damageForm: true, noDirection: true, noCrackElement: true, noNotes: true };
/** The Nov 2026 house sentences the Apartment reuses, with its template's defects (MULTI_LEVEL). */
export const apartmentHouseComposersNov2026: Record<"driveway" | "custom_structure", Composer> = {
  driveway: make_driveway(true, MULTI_LEVEL),
  custom_structure: make_customStructure(true, MULTI_LEVEL),
};

/**
 * Defect sentences for Dilapidation / Residential House in the Nov 2026 form, for a defect list recorded at section level (Notes'
 * "Additional damage records"): not tied to one outside part, so its sizes keep "approximately", as the template's internal areas do.
 */
export const houseDamageSentencesNov2026: typeof houseDamageSentences = (inst, itemFields, options = {}) =>
  houseDamageSentences(inst, itemFields, { ...options, style: options.style ?? NOV2026_INTERNAL });

/** What to say when the inspector answered "Yes, there is one" and has recorded nothing about it yet. */
export const PRESENCE: Record<string, string> = {
  driveway: "There is a driveway to the property.",
  retaining_walls: "There are retaining walls to the property.",
};

/** What to say when a section that can legitimately not exist at a property has nothing recorded. */
const ABSENCE: Record<string, string> = {
  driveway: "There is no driveway.",
  paving_paths: "There is no paving to the property.",
  fences: "There are no fences surrounding this property.",
  retaining_walls: "There are no retaining walls to the property.",
  garage_carport_sheds: "There is no garage, carport or shed to the property.",
  pool_spa: "There is no pool or spa to the property.",
};

/**
 * Those sentences for some of the items only: the others were answered N/A, which is not "No" (types.ts absenceOf). "There is no carport or
 * shed to the property." / "There is no paving to the left-hand side or rear of the block."
 */
function absenceOf(sectionKey: string, itemKeys: string[]): string | undefined {
  if (sectionKey === "garage_carport_sheds") return noneToTheProperty(["garage", "carport", "shed"].filter((k) => itemKeys.includes(k)));
  if (sectionKey === "paving_paths") {
    const sides = itemKeys.map((k) => { const s = handedSide(k); return /-hand$/.test(s) ? `${s} side` : s; });
    return `There is no paving to the ${joinOr(sides)} of the block.`;
  }
  return undefined;
}
/** "There is no carport or shed to the property." ("" when the sentence names none of the items). */
export const noneToTheProperty = (names: string[]): string => (names.length ? `There is no ${joinOr(names)} to the property.` : "");

/**
 * The project-works sentence on the Description page. For a residential property it is the standard one ("The project works are
 * to the property at {address}, which is at the ..."); for any other kind of works the report says "The project works are the
 * Highlands Estate Stage 450, Mickleham, which is at the rear - approximately west - of the site of this inspection."
 */
export function descriptionBlocks(input: { fields: Record<string, unknown>; areaCount: number }): { works?: string; scope?: string } {
  return worksBlock(input, false);
}

/** The Nov 2026 template's "which is at the left/right/rear/front - approximately east - of the site of this inspection". */
export function descriptionBlocksNov2026(input: { fields: Record<string, unknown>; areaCount: number }): { works?: string; scope?: string } {
  return worksBlock(input, true);
}

function worksBlock({ fields }: { fields: Record<string, unknown>; areaCount: number }, nov: boolean): { works?: string; scope?: string } {
  const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
  const type = text(fields.worksTypeLabel) || text(fields.proposedWorksType);
  const address = text(fields.projectSiteAddress);
  if (!address || !type) return {};
  const sideLabel = lower(text(fields.siteSide));
  const side = nov ? sideLabel.replace(/^(left|right)-hand side$/, "$1") : sideLabel;
  const direction = text(fields.siteDirection);
  const where = side && direction ? `, which is at the ${side} - approximately ${compassPhrase(direction)} - of the site of this inspection` : "";
  // Works to a residential property: "to the property at {address}"; any other works: "the {project}".
  return { works: /^residential property$/i.test(type) ? `The project works are to the property at ${address}${where}.` : `The project works are the ${address}${where}.` };
}

/** What kind of works, read the way the sentences read an answer (a typed "Other" in either form included). */
export function derivedFields(sectionKey: string, scope: AnswerTree, templateFields: TemplateField[]): Record<string, unknown> {
  if (sectionKey !== "description") return {};
  const label = one(templateFields, scope, ["proposedWorksType"]);
  return label ? { worksTypeLabel: label } : {};
}

export const dilapidationResidentialHouse: ReportWording = {
  // Each side's, fence's, room's, ... photos under that item, then its elements' photos, then its defects (reportParts.ts).
  itemPhotos: true,
  profile: { inspectionType: "dilapidation", propertyType: "residential_house" },
  status: "final",
  composers: residentialHouseComposersNov2026,
  absence: ABSENCE,
  presence: PRESENCE,
  // Description is flat (no repeating group). Driveway and Pool / Spa are flat in the published templates, but the original seed wrapped them in a one-item list.
  isFlatComposed: (sectionKey, templateFields) =>
    sectionKey === "description" ||
    sectionKey.startsWith("custom_") ||
    ((sectionKey === "driveway" || sectionKey === "pool_spa") && !templateFields.some((f) => f.type === "repeating-group")),
  leadIn: { ...INTERNAL_AREAS_LEAD_IN, compose: make_internalAreasLeadIn(true) },
  // The rooms start right under the INTERNAL band: "Internal Areas" under it said the same thing twice (Dec 24 2026).
  sectionTitle: (sectionKey) => (sectionKey === "internal_areas" ? "" : undefined),
  savedLines,
  floorGrouped: { sectionKey: "internal_areas", heading: floorHeading },
  metadataFields: { notes: ["postProject", "hasDamage"] },
  plainFields: { notes: ["additionalNotes"] },
  noSummarySections: ["description"],
  absentSlotSections: ["fences"],
  notInspected,
  absenceOf,
  // "If house converted to business: business name / signage" (Job Information): "The property is a single storey house signed as ..."
  descriptionLead: signedAsLead,
  damageSentences: houseDamageSentencesNov2026,
  // The Condition Summary names a room as its heading does: the template's name for a standard room ("Entry and Hallway", "Toilet").
  instanceLabel: (sectionKey, label) => (sectionKey === "internal_areas" ? TEMPLATE_ROOM_NAMES[label.toLowerCase()] ?? label : label),
  descriptionBlocks: descriptionBlocksNov2026,
  derivedFields,
};
