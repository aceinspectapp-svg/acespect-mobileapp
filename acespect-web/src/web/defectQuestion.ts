import type { AnswerTree, AnswerValue, TemplateField } from "./templateFields";
import { isGateSatisfied, withoutHiddenAnswers } from "./templateFields";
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
      if (f.key === q.key) return { ...f, required: false, autoYesWhen: undefined };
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

/** True while the condition is one that sets the answer to Yes and locks it. `scope`: this level's answers, without those of hidden questions. */
export function isAutoYes(field: TemplateField, scope: AnswerTree): boolean {
  const auto = field.autoYesWhen;
  return !!auto && isGateSatisfied(field, scope) && auto.equals.includes(scope[auto.fieldKey] as string);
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
      const recorded = blank(out[f.key]) && fields.some((l) => opens(f, l) && l.repeat?.requiredInEach && Array.isArray(out[l.key]) && (out[l.key] as unknown[]).length > 0);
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

/** True when the item (or, with `listKey`, the area whose defects that list holds) was answered "Any damage / defects? No". */
export function saidNoDefects(fields: TemplateField[], inst: AnswerTree, listKey?: string): boolean {
  const list = fields.find((f) => f.type === "damage-list" && (listKey ? f.key === listKey : f.key === "damages" || f.key === "cracks"));
  const q = list && fields.find((f) => isDefectQuestion(f) && opens(f, list));
  // An app from before the lock could send No for an Average or Poor item: the report does not say it.
  return !!q && inst[q.key] === "no" && !isAutoYes(q, inst);
}
