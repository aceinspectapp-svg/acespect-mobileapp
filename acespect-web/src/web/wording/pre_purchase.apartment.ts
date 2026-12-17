// pre_purchase / apartment -- this report type's wording.
// The office template is "ACESPECT Building (Pre-Purchase)_Apartment Nov 2026". Until each element's sentences are written from it,
// the sections keep the provisional sentences (provisional.ts), with this report type's own fixes on top:
//   - a list of sentences ("General Comments") prints one bullet per sentence, never joined with ".,";
//   - a room's moisture observations: "None observed" says so in the template's words, and findings are listed ("Staining noted.");
//   - no full stop is added after text that already ends with ".", "!" or "?";
//   - Common Areas (Dec 2026 form: Driveway, External paving, Pool / Spa, Fences) and the General Description's building sentence are
//     the template's own sentences.
import type { Composer } from "./shared";
import { capitalize, conditionOf, damageSentences, lower, typedCase } from "./shared";
import type { AnswerTree, ConditionSummaryRow, TemplateField } from "../templateFields";
import { asString, asStringArray, buildDefectNote, isGateSatisfied, otherAnswerText, resolveInstances, withPeriod } from "../templateFields";
import { gradeOf } from "../conditionGrades";
import { provisionalWording } from "./provisional";
import type { ReportWording } from "./types";

const base = provisionalWording({ inspectionType: "pre_purchase", propertyType: "apartment" });

/** What the template says when no moisture was found in a room. */
export const NO_MOISTURE = "No signs of moisture or musty odour were observed at the time of inspection.";

/** A typed "Other" moisture answer that means nothing was found ("None observed", "Nil", "No moisture", "N/A"). */
const NOTHING_FOUND = /^\s*(none\b|nil\b|no\b|not observed\b|n\/?a\b)/i;

/** A mark the room composer is given in place of the moisture answers, so this report type can put its own sentence where that one was. */
const MOISTURE_MARK = "\u0001";

/** The moisture observations of one room, as this report type words them ("" when none were recorded). */
export function moistureSentence(raw: unknown, field: TemplateField | undefined): string {
  const found: string[] = [];
  let nothing = false;
  for (const v of asStringArray(raw as never)) {
    const typed = otherAnswerText(v);
    if (typed !== undefined) {
      if (NOTHING_FOUND.test(typed)) nothing = true;
      else if (typed) found.push(typed);
      continue;
    }
    if (v === "other") continue; // the bare "Other" choice: its typed words carry the answer
    found.push(field?.options?.find((o) => o.value === v)?.label ?? v);
  }
  if (found.length > 0) {
    const words = found.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()));
    const list = words.length === 1 ? words[0]! : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
    return `${list} noted.`;
  }
  return nothing ? NO_MOISTURE : "";
}

/** A room composer with the moisture observations worded as above (also used by Pre-Purchase / Commercial). */
export function withMoistureWording(room: Composer): Composer {
  return (inst, itemFields, label) => {
    if (asStringArray(inst.moistureObservations).length === 0) return room(inst, itemFields, label);
    const sentence = moistureSentence(inst.moistureObservations, itemFields.find((f) => f.key === "moistureObservations"));
    // The room composer writes "<observations> noted." at the end of the room's paragraph: given the mark, it writes "<mark> noted.".
    const text = room({ ...inst, moistureObservations: [`__other__:${MOISTURE_MARK}`] }, itemFields, label);
    return text
      .replace(new RegExp(`[ ]*${MOISTURE_MARK} noted\\.`, "g"), sentence ? ` ${sentence}` : "")
      .split("\n\n")
      .map((p) => p.trim())
      .filter(Boolean)
      .join("\n\n");
  };
}

/** The rooms: the provisional sentences, with the moisture observations worded as above. */
const internalAreas: Composer = withMoistureWording(base.composers.internal_areas!);

/** "A., B." -> one bullet per sentence, when every chosen answer is a sentence of its own. */
export function listLine(_sectionKey: string, _field: TemplateField, labels: string[]): string | undefined {
  if (labels.length === 0 || !labels.every((l) => /[.!?]$/.test(l.trim()))) return undefined;
  return labels.map((l) => `BULLET::${l.trim()}`).join("\n\n");
}

/** No full stop after a sentence that already ends with ".", "!" or "?" ("... owners corporation).." -> "... owners corporation)."). */
export function tidyFullStops(text: string): string {
  return text.replace(/([.!?])\.(?=\s|$)/g, "$1");
}

// ---------------------------------------------------------------------------------------------------------------------------------
// COMMON AREAS (the paving_paths slot): the template's Driveway, External paving, Pool / Spa and Fences.

const said = (a: AnswerTree, key: string): string => asString(a[key]).replace(/\s*\n+\s*/g, " ").trim().replace(/[.\s]+$/, "");
const optionLabel = (fields: TemplateField[], key: string, raw: string) => fields.find((f) => f.key === key)?.options?.find((o) => o.value === raw)?.label ?? "";
/** A choice's words mid-sentence; an "Other" says what its own box has. */
function material(fields: TemplateField[], a: AnswerTree, key: string): string {
  const raw = asString(a[key]);
  if (raw === "other") return typedCase(said(a, `${key}Other`));
  return fields.find((f) => f.key === key)?.options?.length ? lower(optionLabel(fields, key, raw)) : typedCase(said(a, key));
}
const grade = (fields: TemplateField[], a: AnswerTree, key: string): string => (asString(a[key]) ? conditionOf(fields, a, [key]).word : "");
/** The ticked observations as sentences (an instruction to the inspector, "Add to Safety matters", is not one). */
function ticks(fields: TemplateField[], a: AnswerTree, key: string): string[] {
  return asStringArray(a[key])
    .map((raw) => otherAnswerText(raw) ?? optionLabel(fields, key, raw))
    .map((t) => t.replace(/\s*[–-]\s*add to safety matters\.?$/i, "").trim())
    .filter((t) => t && !/^add to safety matters\.?$/i.test(t))
    .map((t) => capitalize(withPeriod(t)));
}

/** Common Areas on the Dec 2026 form (undefined for the earlier form's list of areas, which keeps its own sentences). */
export function apartmentCommonAreas(a: AnswerTree, fields: TemplateField[]): string | undefined {
  if (!fields.some((f) => f.key === "driveway_present")) return undefined;
  // Each defect list's defects, numbered where they start in the section's defect list (so each finds its own photos).
  const starts = new Map<string, number>();
  let n = 0;
  for (const f of fields) {
    if (f.type !== "damage-list" || !isGateSatisfied(f, a)) continue;
    starts.set(f.key, n);
    n += resolveInstances(f, a[f.key]).length;
  }
  const defects = (key: string) => (starts.has(key) ? damageSentences(a, fields, { key, indexOffset: starts.get(key) }) : "");
  const typed = (key: string) => (said(a, key) ? capitalize(withPeriod(said(a, key))) : "");
  const yes = (key: string) => asString(a[key]) === "yes";
  const no = (key: string) => asString(a[key]) === "no";
  const paragraph = (parts: string[]) => parts.filter(Boolean).join(" ");
  const blocks: string[] = [];

  if (yes("driveway_present")) {
    const made = material(fields, a, "driveway_construction"), cond = grade(fields, a, "driveway_condition");
    blocks.push(paragraph([made ? `The driveway is constructed of ${made}.` : "There is a driveway.", cond ? `It is in ${cond} condition.` : "", ...ticks(fields, a, "driveway_checks0")]), defects("driveway_damages"));
  } else if (no("driveway_present")) blocks.push("There is no driveway.");

  if (yes("paving_present")) {
    const made = material(fields, a, "paving_construction"), cond = grade(fields, a, "paving_condition");
    blocks.push(
      paragraph([made ? `External paving is constructed of ${made}.` : "There is external paving.", cond ? `It is in ${cond} condition.` : "", ...ticks(fields, a, "paving_checks0")]),
      typed("paving_comments"),
      defects("paving_damages"),
    );
  } else if (no("paving_present")) blocks.push("There is no external paving.");

  if (yes("pool_present")) {
    const kinds = asStringArray(a.pool_type).filter((k) => k === "pool" || k === "spa");
    const kind = kinds.length === 2 ? "pool and spa" : kinds[0] ?? "pool / spa";
    const made = material(fields, a, "pool_construction");
    const concerns = ticks(fields, a, "pool_checks0");
    const where = asStringArray(a.pool_checks0).includes("item0") ? said(a, "pool_areasOfConcern") : "";
    blocks.push(
      paragraph([
        made ? `There is a ${kind} constructed of ${made}.` : `There is a ${kind}.`,
        yes("pool_fencingAdequate") ? `The ${kind} fencing appears to be adequate.` : no("pool_fencingAdequate") ? `The ${kind} fencing does not appear to be adequate.` : "",
        ...concerns,
        where ? `The areas of concern are ${where}.` : "",
      ]),
      typed("pool_comments"),
    );
  } else if (no("pool_present")) blocks.push("There is no pool or spa.");

  if (yes("fences_present")) blocks.push(typed("fences_comments") || "There are fences.");
  else if (no("fences_present")) blocks.push("There are no fences.");

  return blocks.filter(Boolean).join("\n\n");
}

/** Common Areas on the Dec 2026 form: one Condition Summary row each for the Driveway and the External paving. */
const isCommonAreas = (sectionKey: string, fields: TemplateField[]) => sectionKey === "paving_paths" && fields.some((f) => f.key === "driveway_present");
function commonAreasRows(a: AnswerTree, fields: TemplateField[]): ConditionSummaryRow[] {
  const rows: ConditionSummaryRow[] = [];
  for (const [prefix, title] of [["driveway", "Driveway"], ["paving", "External Paving"]] as const) {
    const field = fields.find((f) => f.key === `${prefix}_condition`);
    if (!field || asString(a[`${prefix}_present`]) !== "yes") continue;
    const g = gradeOf(field.options?.find((o) => o.value === asString(a[field.key])));
    if (!g) continue;
    const list = fields.find((f) => f.key === `${prefix}_damages`);
    rows.push({ subLabel: title, conditionLabel: g.label, conditionColor: g.color, defectNote: list ? buildDefectNote(list, a) : undefined });
  }
  return rows;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// GENERAL DESCRIPTION: "Apartment: single storey / double storey / Other. Built around ... Renovations Yes / No".

const COUNCIL_APPROVAL =
  "The inspector recommends if the property has renovations or extensions, that you confirm if they have been approved by the local council. Renovations or extensions require a building permit and should have a transferable structural building warranty.";

/** The General Description's sentences from the Description answers (none on an inspection started before the form asked them). */
export function apartmentGeneralDescription(a: AnswerTree): string[] {
  const design = asString(a.design) === "other" ? lower(said(a, "designOther")) : ({ single_storey: "single storey", double_storey: "double storey" } as Record<string, string>)[asString(a.design)] ?? "";
  const built = said(a, "builtAround");
  return [
    design ? `The apartment is ${design}${built ? ` and was built around ${built}` : ""}.` : built ? `The apartment was built around ${built}.` : "",
    asString(a.renovations) === "yes" ? COUNCIL_APPROVAL : "",
  ].filter(Boolean);
}

export const prePurchaseApartment: ReportWording = {
  ...base,
  composers: { ...base.composers, internal_areas: internalAreas },
  listLine,
  // The Dec 2026 Common Areas is one set of questions (no list of areas): written whole, with its own summary rows.
  isFlatComposed: (sectionKey, fields) => isCommonAreas(sectionKey, fields) || base.isFlatComposed(sectionKey, fields),
  summaryRows: (sectionKey, inst, fields, label) => (isCommonAreas(sectionKey, fields) ? commonAreasRows(inst, fields) : base.summaryRows?.(sectionKey, inst, fields, label)),
  sectionText: (sectionKey, answers, fields) => (sectionKey === "paving_paths" ? apartmentCommonAreas(answers, fields) : undefined),
  finish: (_sectionKey, text) => tidyFullStops(text),
};
