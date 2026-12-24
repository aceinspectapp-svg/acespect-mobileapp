import type { AnswerTree, AnswerValue, AutoYesRule, TemplateField } from "./templateFields";
import { isGateSatisfied, otherAnswerText, withoutHiddenAnswers } from "./templateFields";
import { isRetiredField } from "./retiredFields";

/**
 * "Any damage / defects?" in the defect lists of Dilapidation House, Commercial, Apartment and Public Assets (December 2026,
 * acespect-backend/src/scripts/align-dilap-defects-dec2026.ts). Yes opens the list, where every defect needs a description and a photo;
 * an Average or Poor condition sets it to Yes and locks it.
 *
 * The website reads every inspection with the current form, so an item filled in before the question existed is read by the rules it was
 * filled in with (asLevel). No other form has the question: every function here gives those back untouched.
 */
export const DEFECT_QUESTION = "hasDefects";

const blank = (v: AnswerValue): boolean => v === undefined || v === null || v === "";

const isDefectQuestion = (f: TemplateField): boolean => f.type === "yesno" && (f.key === DEFECT_QUESTION || f.key.endsWith(`_${DEFECT_QUESTION}`));
const opens = (q: TemplateField, f: TemplateField): boolean => f.gate?.fieldKey === q.key;
/**
 * A defect list of its own yes / no question ("Any damage / defects?", "Notable Cracking?"): shown on it, and Yes needs a defect. Not a
 * list that a photo in each defect alone marks (Dec 24 2026: Investigations, Pre-Purchase, the Public Assets street lists), whose defect
 * comes from the condition or from nothing.
 */
export const ownsQuestion = (l: TemplateField): boolean => !!l.gate?.fieldKey && l.repeat?.requireWhen?.fieldKey === l.gate.fieldKey;
export const hasDefectQuestion = (fields: TemplateField[]): boolean => fields.some(isDefectQuestion);

/** The earlier questions the new one replaced: they say nothing once it is answered. */
const REPLACED = new Set(["noDefects", "hasDamage", "notableDamage", "notableCracking"]);
/** Forms whose defect list showed whatever else was answered (the Dilapidation House pool, the Apartment roof), by a question only they have. */
const LIST_ALWAYS_SHOWN = new Set(["poolKind", "lowerCondition"]);

/** Set by markOlderForm: the inspection was filled in with the form from before the question. */
const OLDER = "olderForm";

/** `fields` for an inspection known to come from before the question, at every depth (see startedOnOlderForm in constructionAge.ts). */
export function markOlderForm(fields: TemplateField[]): TemplateField[] {
  let changed = false;
  const out = fields.map((f) => {
    if (isDefectQuestion(f)) {
      changed = true;
      return { ...f, [OLDER]: true };
    }
    const itemFields = f.type === "repeating-group" && f.itemFields ? markOlderForm(f.itemFields) : f.itemFields;
    if (itemFields === f.itemFields) return f;
    changed = true;
    return { ...f, itemFields };
  });
  return changed ? out : fields;
}

/**
 * One level of the form for these answers. Where the question is unanswered on an older inspection (`older`: the caller knows every
 * unanswered one is, as the report does), the list, the overview and the rules are as they were before it; where it is answered, the
 * questions it replaced are gone.
 */
export function asLevel(fields: TemplateField[], scope: AnswerTree, older = false): TemplateField[] {
  let out = fields;
  for (const q of fields) {
    if (!isDefectQuestion(q)) continue;
    if (!blank(scope[q.key])) {
      if (q.key === DEFECT_QUESTION && out.some((f) => isRetiredField(f) && REPLACED.has(f.key))) out = out.filter((f) => !(isRetiredField(f) && REPLACED.has(f.key)));
      continue;
    }
    if (!older && !(q as TemplateField & { [OLDER]?: boolean })[OLDER]) continue;
    const alwaysShown = fields.some((f) => LIST_ALWAYS_SHOWN.has(f.key));
    out = out.map((f) => {
      if (f.key === q.key) return { ...f, required: false, autoYesWhen: undefined, autoYesWhenAny: undefined };
      if (!opens(q, f)) return f;
      if (f.type !== "damage-list") return { ...f, gate: q.gate };
      return {
        ...f,
        gate: alwaysShown ? undefined : q.gate,
        repeat: { ...f.repeat!, requireWhen: q.autoYesWhen, requiredInEach: undefined },
        itemFields: f.itemFields?.map((x) => (f.repeat?.requiredInEach?.includes(x.key) ? { ...x, required: false } : x)),
      };
    });
  }
  return out;
}

const answersIn = (value: unknown, equals: string[]): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === "string" && equals.includes(v));

/**
 * What sets the answer to Yes and locks it, or null: the condition (`autoYesWhen`, Average or Poor), or another answer on the item that
 * means a defect (`autoYesWhenAny`, Dec 2026). `scope`: this level's answers, without those of hidden questions. The phone apps have the
 * same rule (fieldRenderers/types.ts autoYesCause).
 */
export function autoYesCause(field: TemplateField, scope: AnswerTree): { fieldKey: string; equals?: string[]; rows?: AutoYesRule["rows"]; reason?: string } | null {
  if (field.type !== "yesno" || !isGateSatisfied(field, scope)) return null;
  const auto = field.autoYesWhen;
  if (auto && auto.equals.includes(scope[auto.fieldKey] as string)) return auto;
  for (const rule of field.autoYesWhenAny ?? []) {
    const value = scope[rule.fieldKey];
    if (rule.rows) {
      const { when, anyOf } = rule.rows;
      const rows = Array.isArray(value) ? (value as unknown[]) : [];
      const hit = rows.some((row) => {
        if (!row || typeof row !== "object" || Array.isArray(row)) return false;
        const r = row as AnswerTree;
        return (!when || answersIn(r[when.fieldKey], when.equals).length > 0) && anyOf.some((c) => answersIn(r[c.fieldKey], c.equals).length > 0);
      });
      if (hit) return rule;
    } else if (rule.equals && answersIn(value, rule.equals).length > 0) return rule;
  }
  return null;
}

/** True while the answer is set to Yes and locked (autoYesCause). `scope`: this level's answers, without those of hidden questions. */
export function isAutoYes(field: TemplateField, scope: AnswerTree): boolean {
  return autoYesCause(field, scope) !== null;
}

/** Why the answer is locked, said under it: "the condition is Average or Poor" / "of the answer “Leaning” (Condition details)". */
export function autoYesReason(field: TemplateField, fields: TemplateField[], scope: AnswerTree): string {
  const cause = autoYesCause(field, scope);
  if (!cause) return "";
  if (cause === field.autoYesWhen) return `the condition is ${humanList(cause.equals ?? [])}`;
  if (cause.reason) return cause.reason;
  const asked = fields.find((f) => f.key === cause.fieldKey);
  const said = answersIn(scope[cause.fieldKey], cause.equals ?? []).map((v) => `“${asked?.options?.find((o) => o.value === v)?.label ?? v}”`);
  const label = asked?.label?.replace(/\s*\*$/, "");
  return `of the answer ${said.join(", ")}${label ? ` (${label})` : ""}`;
}

/** "average", "poor" -> "Average or Poor". */
function humanList(values: string[]): string {
  const words = values.map((v) => v.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()));
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}` : words[0] ?? "";
}

/**
 * `answers` with every "Any damage / defects?" set to Yes where the condition says so, or where defects are already recorded and the
 * question was never answered. Nothing else changes, and no defect is ever removed. The same tree when there is nothing to set.
 */
export function withAutoAnswers(allFields: TemplateField[], answers: AnswerTree): AnswerTree {
  const fields = asLevel(allFields, answers);
  let out = answers;
  const set = (key: string, value: AnswerValue) => (out = { ...out, [key]: value });
  const shown = withoutHiddenAnswers(fields, answers);
  for (const f of fields) {
    if (f.type === "yesno" && out[f.key] !== "yes" && isGateSatisfied(f, shown)) {
      const recorded = blank(out[f.key]) && fields.some((l) => opens(f, l) && l.repeat?.requiredInEach && ownsQuestion(l) && Array.isArray(out[l.key]) && (out[l.key] as unknown[]).length > 0);
      if (isAutoYes(f, shown) || recorded) set(f.key, "yes");
    }
    const value = out[f.key];
    if (f.type !== "repeating-group" || !f.itemFields || !value || typeof value !== "object") continue;
    const each = (item: unknown) => (item && typeof item === "object" && !Array.isArray(item) ? withAutoAnswers(f.itemFields!, item as AnswerTree) : item);
    if (Array.isArray(value)) {
      const next = (value as unknown[]).map(each);
      if (next.some((x, i) => x !== (value as unknown[])[i])) set(f.key, next as AnswerTree[]);
    } else {
      const entries = Object.entries(value).map(([k, v]) => [k, each(v)] as const);
      if (entries.some(([k, v]) => v !== (value as AnswerTree)[k])) set(f.key, Object.fromEntries(entries) as AnswerTree);
    }
  }
  return out;
}

/**
 * `answers` with every "Any damage / defects?" that is locked (autoYesCause) read as Yes, at any depth -- what the report reads, so an
 * older phone build that saved No beside "Leaning" or a Poor condition prints the item as the form shows it. Unlike withAutoAnswers,
 * a question never answered is left alone. The same tree when there is nothing to set.
 */
export function withLockedAnswers(fields: TemplateField[], answers: AnswerTree): AnswerTree {
  if (!fields.some((f) => f.autoYesWhen || f.autoYesWhenAny || f.itemFields)) return answers;
  let out = answers;
  const shown = withoutHiddenAnswers(fields, answers);
  for (const f of fields) {
    if (isDefectQuestion(f) && out[f.key] === "no" && isAutoYes(f, shown)) out = { ...out, [f.key]: "yes" };
    const value = out[f.key];
    if (f.type !== "repeating-group" || !f.itemFields || !value || typeof value !== "object") continue;
    const each = (item: unknown) => (item && typeof item === "object" && !Array.isArray(item) ? withLockedAnswers(f.itemFields!, item as AnswerTree) : item);
    if (Array.isArray(value)) {
      const next = (value as unknown[]).map(each);
      if (next.some((x, i) => x !== (value as unknown[])[i])) out = { ...out, [f.key]: next as AnswerTree[] };
    } else {
      const entries = Object.entries(value).map(([k, v]) => [k, each(v)] as const);
      if (entries.some(([k, v]) => v !== (value as AnswerTree)[k])) out = { ...out, [f.key]: Object.fromEntries(entries) as AnswerTree };
    }
  }
  return out;
}

/**
 * What the report reads: an item answered No (or whose question no longer shows: "Is there a driveway? No") keeps its defects saved, but
 * none of them, nor its damage overview, is reported.
 */
export function withoutDeniedDefects(fields: TemplateField[], answers: AnswerTree): AnswerTree {
  let out = answers;
  const shown = hasDefectQuestion(fields) ? withoutHiddenAnswers(fields, answers) : answers;
  for (const q of fields) {
    if (!isDefectQuestion(q) || blank(answers[q.key]) || shown[q.key] === "yes" || isAutoYes(q, shown)) continue;
    const denied = fields.filter((f) => opens(q, f) && f.key in out).map((f) => f.key);
    if (denied.length) out = Object.fromEntries(Object.entries(out).filter(([k]) => !denied.includes(k)));
  }
  for (const f of fields) {
    const value = out[f.key];
    if (f.type !== "repeating-group" || !f.itemFields || !value || typeof value !== "object") continue;
    const each = (item: unknown) => (item && typeof item === "object" && !Array.isArray(item) ? withoutDeniedDefects(f.itemFields!, item as AnswerTree) : item);
    if (Array.isArray(value)) {
      const next = (value as unknown[]).map(each);
      if (next.some((x, i) => x !== (value as unknown[])[i])) out = { ...out, [f.key]: next as AnswerTree[] };
    } else {
      const entries = Object.entries(value).map(([k, v]) => [k, each(v)] as const);
      if (entries.some(([k, v]) => v !== (value as AnswerTree)[k])) out = { ...out, [f.key]: Object.fromEntries(entries) as AnswerTree };
    }
  }
  return out;
}

// ---- Answers on an item that describe damage ("No defects were observed." is no longer printed, Dec 2026) --------------------------------------------

/** Tick-lists of what is wrong. Anything ticked or typed counts, except the answers that say there is nothing or only ordinary weathering. */
const DAMAGE_LISTS = new Set([
  "cladding", "windowsDoors", "eaves", "downpipesGutters", // House and Commercial elevations and garages
  "conditionDetails", // House and Commercial fences and retaining walls: decayed, loose or missing palings, leaning
  "generalCondition", "generalObservations", // House and Commercial roofs: rust, cracked tiles, gaps at flashings, the chimney
  "with", "chimneyWith", "alsoNoted", "details", // Apartment roof and chimney, elevations, retaining walls
  "damageSummary", // Commercial roof underside: water stains, cracks and gaps
  "defects", "moistureObservations", // Public Assets paths and internal areas
]);
const NOT_DAMAGE = new Set(["no_visible_significant_damage", "not_applicable_item", "typical_weathering", "typical_weathering_and_some_gaps", "satisfactory_to_fair_with_typical_weathering"]);
/** The condition of another part of the same item (its own condition already sets the answer to Yes). */
const OTHER_PARTS = new Set(["lowerCondition", "chimneyCondition", "pavingCondition", "fenceCondition"]);
const WORSE = ["average", "poor"];
/** Single answers that say something is wrong. */
const DAMAGE_ANSWERS: Record<string, string[]> = {
  significantDamage: ["yes"],
  safetyHazard: ["yes"],
  fenceSafety: ["not_safe", "no_does_not_appear_to_be_safe"],
  drainage: ["minor_issue", "major_issue"],
};
/** Typed words that say there is nothing: "None", "N/A", "No visible damage noted". */
const NOTHING_TYPED = /^(none|nil|nothing|n\/?a|not applicable|ok|okay|-+|no|no( (visible|significant|notable|obvious))*( (damage|defects?|issues?))?)( (noted|observed|seen|visible))?[.\s]*$/i;
const saysDamage = (typed: unknown): boolean => typeof typed === "string" && !!typed.trim() && !NOTHING_TYPED.test(typed.trim());

const ticksDamage = (value: AnswerValue): boolean =>
  Array.isArray(value) &&
  (value as unknown[]).some((v) => typeof v === "string" && !NOT_DAMAGE.has(v) && saysDamage(otherAnswerText(v) ?? v));

/** A street asset that prints (its count is not Nil) with a defect noted, or in Average or Poor condition. */
function assetIsDamaged(field: TemplateField, asset: AnswerTree): boolean {
  const count = field.itemFields?.find((f) => f.key === "count")?.options?.find((o) => o.value === asset.count)?.label;
  if (!Number(count)) return false;
  return (!blank(asset.defectKind) && asset.defectKind !== "ok") || WORSE.includes(asset.condition as string);
}

/**
 * True when another answer on the item describes damage. `prefix`: the area of
 * a form that holds several ("wh_", "footpaths_"); only that area's answers are its own. Free notes are not read.
 */
export function describesDamage(fields: TemplateField[], answers: AnswerTree, prefix = ""): boolean {
  const shown = withoutHiddenAnswers(fields, answers);
  return fields.some((f) => {
    const value = shown[f.key];
    if (blank(value) || !isGateSatisfied(f, shown)) return false;
    // Public Assets prints the guard rails, retaining walls and bridges with the road surface, each with its own defects.
    if (prefix === "roadsurface_" && f.type === "damage-list" && ["guardRailsDamages", "retainingWallsDamages", "bridgesDamages"].includes(f.key)) return Array.isArray(value) && value.length > 0;
    if (!f.key.startsWith(prefix)) return false;
    const key = f.key.slice(prefix.length);
    if (f.type === "chip-multiselect") return DAMAGE_LISTS.has(key) && ticksDamage(value);
    if (f.type === "color-select" && OTHER_PARTS.has(key)) return WORSE.includes(value as string);
    if (key === "worstItem") return saysDamage(value);
    if (key === "assets" && Array.isArray(value)) return (value as AnswerTree[]).some((asset) => assetIsDamaged(f, asset));
    return !!DAMAGE_ANSWERS[key]?.includes(value as string);
  });
}
