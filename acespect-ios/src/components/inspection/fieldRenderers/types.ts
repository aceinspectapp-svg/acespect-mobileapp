import type { AutoYesRule, TemplateField } from '../../../services/templateApi';

/**
 * A single nested JSON tree of answers, not typed per-section state --
 * every field reads/writes its own slice by key. Leaf fields hold a
 * string/string[]; repeating-group/damage-list fields hold either an array
 * of instance trees (strip/checklist presentation, or damage-list) or a
 * record keyed by instance key (fixed-tabs/nested presentation).
 */
export type AnswerValue = string | string[] | AnswerTree | AnswerTree[] | Record<string, AnswerTree> | undefined;
export interface AnswerTree {
  [fieldKey: string]: AnswerValue;
}

/**
 * A new value, or what to make of the value as it is when the change is applied. Anything that waits (a photo being taken) must use the
 * second form: other answers can change in the meantime, and a value worked out beforehand would undo them.
 */
export type AnswerChange = AnswerValue | ((latest: AnswerValue) => AnswerValue);
export function applyChange(latest: AnswerValue, change: AnswerChange): AnswerValue {
  return typeof change === 'function' ? change(latest) : change;
}

export interface FieldRendererProps {
  field: TemplateField;
  value: AnswerValue;
  onChange: (value: AnswerChange) => void;
  /** Field path so far, including this field's own key -- used for React keys and photo sectionKeys. */
  path: string[];
  /**
   * The answer tree this field is a sibling within -- i.e. `scope[field.key]
   * === value`. Most renderers don't need it (they only read/write their own
   * value), but a repeating-group/damage-list needs to see a *sibling's*
   * value to check `repeat.requireWhen` (e.g. "Condition" next to
   * "Damages"). Optional so existing renderers that ignore it are unaffected.
   */
  scope?: AnswerTree;
  /**
   * True when THIS field is currently a required-but-unfilled gap -- set by
   * `FieldListRenderer` from the section's one list of what is missing
   * (utils/missingAnswers), once the inspector has tried to leave. Leaf
   * renderers use it to draw a red outline.
   */
  missing?: boolean;
  /** The answer is set by another question and cannot be changed here (isAutoYes). */
  locked?: boolean;
  /** Why it is locked, said under it (autoYesReason). */
  lockedReason?: string;
}

/**
 * A field with a `gate` only renders when the named sibling field's answer
 * satisfies it. For a scalar sibling (yesno/pill-select) that means an exact
 * match; for a multi-select sibling (chip-multiselect) it means the gate
 * value is one of the selected options -- this is what lets a checklist like
 * "which items are present here?" reveal one fillable form per ticked item.
 * `equalsAny` is the OR-of-many form (fires on any one of several sibling
 * values, e.g. "Internal only" OR "External only" -- but not the other
 * options on that same field).
 */
export function isGateSatisfied(field: TemplateField, scope: AnswerTree): boolean {
  if (!field.gate) return true;
  // `also`: a second condition that must hold too (a question shown only on some tabs that also hides when the tab is N/A).
  // An app that predates it ignores it and keeps the first condition alone, as before.
  return gateHolds(field.gate, scope) && (!field.gate.also || gateHolds(field.gate.also, scope));
}

function gateHolds(gate: { fieldKey: string; equals?: string; equalsAny?: string[] }, scope: AnswerTree): boolean {
  const { equals, equalsAny } = gate;
  const val = scope[gate.fieldKey];
  const matches = (target: string) => (Array.isArray(val) ? (val as unknown[]).includes(target) : val === target);
  if (equalsAny) return equalsAny.some(matches);
  return equals !== undefined && matches(equals);
}

/**
 * `scope` without the answers of the questions that are hidden right now, so they neither open other questions nor trigger a required
 * defect. A gate only reads one answer, so without this a chain broke: "Available for inspection? No" hid "Any damage?" and the
 * condition, but their earlier "Yes" / "Average" stayed saved and still opened the damages list and demanded a defect. Repeats until
 * nothing more hides (a chain of any length). Nothing is deleted: answering "Yes" again brings the saved answers back.
 */
export function withoutHiddenAnswers(fields: TemplateField[], scope: AnswerTree): AnswerTree {
  let out = scope;
  for (let changed = true; changed; ) {
    changed = false;
    for (const f of fields) {
      if (f.gate && f.key in out && !isGateSatisfied(f, out)) {
        if (out === scope) out = { ...scope };
        delete out[f.key];
        changed = true;
      }
    }
  }
  return out;
}

/**
 * `fields` with the either/or groups that have a decided question settled: while a question marked `requiredInGroup` shows, that question is
 * required on its own and the others of its group are optional. Every other group stays either/or. The same array when nothing changes.
 * `scope` is this level's answers, without those of hidden questions.
 */
export function withGroupLeads(fields: TemplateField[], scope: AnswerTree): TemplateField[] {
  const leads = fields.filter((f) => f.requiredInGroup && f.required && f.requiredGroup && isGateSatisfied(f, scope));
  if (!leads.length) return fields;
  return fields.map((f) => {
    if (leads.includes(f)) return { ...f, requiredGroup: undefined };
    return f.requiredGroup && leads.some((l) => l.requiredGroup === f.requiredGroup) ? { ...f, required: false } : f;
  });
}

const answers = (value: unknown, equals: string[]): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && equals.includes(v));

/**
 * What sets `field` to Yes and locks it, or null: its sibling's answer (`autoYesWhen`, the condition Average or Poor), or another answer on
 * the item that means a defect (`autoYesWhenAny`). `scope`: this level's answers, without those of hidden questions. The same rule as the
 * website's (acespect-web defectQuestion.ts).
 */
export function autoYesCause(field: TemplateField, scope: AnswerTree): { fieldKey: string; equals?: string[]; rows?: AutoYesRule['rows']; reason?: string } | null {
  if (field.type !== 'yesno' || !isGateSatisfied(field, scope)) return null;
  const auto = field.autoYesWhen;
  if (auto && auto.equals.includes(scope[auto.fieldKey] as string)) return auto;
  for (const rule of field.autoYesWhenAny ?? []) {
    const value = scope[rule.fieldKey];
    if (rule.rows) {
      const { when, anyOf } = rule.rows;
      const rows = Array.isArray(value) ? (value as unknown[]) : [];
      const hit = rows.some((row) => {
        if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
        const r = row as AnswerTree;
        return (!when || answers(r[when.fieldKey], when.equals).length > 0) && anyOf.some((c) => answers(r[c.fieldKey], c.equals).length > 0);
      });
      if (hit) return rule;
    } else if (rule.equals && answers(value, rule.equals).length > 0) return rule;
  }
  return null;
}

/** True while `field` is set to Yes and locked (autoYesCause). `scope`: this level's answers, without those of hidden questions. */
export function isAutoYes(field: TemplateField, scope: AnswerTree): boolean {
  return autoYesCause(field, scope) !== null;
}

/** Why the answer is locked, said under it: "the condition is Average or Poor" / "of the answer “Leaning” (Condition details)". */
export function autoYesReason(field: TemplateField, fields: TemplateField[], scope: AnswerTree): string {
  const cause = autoYesCause(field, scope);
  if (!cause) return '';
  if (cause === field.autoYesWhen) return 'the condition is Average or Poor';
  if (cause.reason) return cause.reason;
  const asked = fields.find((f) => f.key === cause.fieldKey);
  const said = answers(scope[cause.fieldKey], cause.equals ?? []).map((v) => `“${asked?.options?.find((o) => o.value === v)?.label ?? v}”`);
  const label = asked?.label?.replace(/\s*\*$/, '');
  return `of the answer ${said.join(', ')}${label ? ` (${label})` : ''}`;
}

/**
 * `answers` with every "Any damage / defects?" set to Yes where the condition says so, or where defects are already recorded and the
 * question was never answered (an inspection from before it). Nothing else changes: when the condition goes back, the answer stays and
 * can be changed again, and no defect is ever removed. The same tree when there is nothing to set.
 */
export function withAutoAnswers(fields: TemplateField[], answers: AnswerTree): AnswerTree {
  let out = answers;
  const shown = withoutHiddenAnswers(fields, answers);
  for (const f of fields) {
    if (f.type === 'yesno' && out[f.key] !== 'yes' && isGateSatisfied(f, shown)) {
      const recorded = !out[f.key] && fields.some((l) => {
        // Only a list of this question's own (Yes needs a defect), not one a photo in each defect alone marks (Dec 24 2026).
        const list = l.gate?.fieldKey === f.key && l.repeat?.requiredInEach && l.repeat.requireWhen?.fieldKey === f.key ? out[l.key] : undefined;
        return Array.isArray(list) && list.length > 0;
      });
      if (isAutoYes(f, shown) || recorded) out = { ...out, [f.key]: 'yes' };
    }
    const value = out[f.key];
    const itemFields = f.itemFields;
    if (f.type !== 'repeating-group' || !itemFields || !value || typeof value !== 'object') continue;
    const each = (item: unknown) =>
      item && typeof item === 'object' && !Array.isArray(item) ? withAutoAnswers(itemFields, item as AnswerTree) : item;
    if (Array.isArray(value)) {
      const list = value as unknown[];
      const next = list.map(each);
      if (next.some((x, i) => x !== list[i])) out = { ...out, [f.key]: next as AnswerTree[] };
    } else {
      const next = Object.entries(value).map(([k, v]) => [k, each(v)] as const);
      if (next.some(([k, v]) => v !== (value as AnswerTree)[k])) out = { ...out, [f.key]: Object.fromEntries(next) as AnswerTree };
    }
  }
  return out;
}

/**
 * True when a repeating-group/damage-list's `repeat.requireWhen` condition is
 * satisfied -- i.e. either it doesn't apply (the trigger sibling isn't one of
 * the named values), or it applies and at least one instance has been added.
 * `scope` here is the level ABOVE the field (its siblings), matching how
 * `isGateSatisfied` reads a sibling's value.
 *
 * The trigger sibling can be a scalar (color-select/pill-select Condition,
 * the common case) or a multi-select (e.g. Rooms' `generalCondition` chip
 * list, which can hold "Fair" alongside other picks at once) -- either way,
 * it's triggered once ANY one of its values is in `req.equals`.
 */
export function isRepeatRequirementMet(field: TemplateField, value: AnswerValue, scope: AnswerTree | undefined): boolean {
  const req = field.repeat?.requireWhen;
  if (!req || !scope) return true;
  const triggerVal = scope[req.fieldKey];
  const triggered = Array.isArray(triggerVal)
    ? triggerVal.some((v) => typeof v === 'string' && req.equals.includes(v))
    : typeof triggerVal === 'string' && req.equals.includes(triggerVal);
  if (!triggered) return true;
  return Array.isArray(value) && value.length > 0;
}

/**
 * A required multi-select that only lists things that might be present ("obscured by", "obstructions", "observations & defects")
 * has no way to say "none of these" -- yet "nothing" is the usual answer. Those lists must never block a section from being
 * completed, or an inspector with nothing to report is stuck on a section that cannot be finished.
 */
const NOTHING_IS_VALID = /(obscur|obstruct|observation|_checks\d*$|checks\d*$|Obs$|damageSummary|^defects$)/i;
export function isNothingValid(field: TemplateField): boolean {
  if (field.type !== 'chip-multiselect' && field.type !== 'tile-multiselect') return false;
  return NOTHING_IS_VALID.test(field.key) || NOTHING_IS_VALID.test(field.label ?? '');
}
