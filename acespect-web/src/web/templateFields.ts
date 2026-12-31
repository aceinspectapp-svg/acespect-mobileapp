import { API_BASE, fetchWithRefresh, getToken } from "./api";
import { atLocation, damageSentences, isNotPresent, isUntypedDefect, stripKeepMarks } from "./wording/shared";
import { toSlug, type ReportProfile } from "./wording/profile";
import { withRetiredFields } from "./retiredFields";
import { withConstructionAge } from "./constructionAge";
import { asLevel, hasDefectQuestion, withAutoAnswers, withLockedAnswers, withoutDeniedDefects } from "./defectQuestion";
import { inReportOrder } from "./reportFieldOrder";
import { withItemPhotoMarks } from "./reportParts";
import { wordingFor } from "./wording/registry";
import { composeSection, composerFor, type ReportWording } from "./wording/types";
import { gradeOf } from "./conditionGrades";
import { isNotApplicable, isOutOfScope, withoutOutOfScope } from "./notApplicable";

/**
 * Template/answer-tree types + pure logic, ported from the mobile app
 * (acespect-mobile/src/services/templateApi.ts,
 * .../fieldRenderers/types.ts) so a section's raw `answers` tree can be
 * walked and rendered here exactly the way it was captured on mobile,
 * instead of the old flat one-line-per-key summary.
 */

export type TemplateFieldType =
  | "text" | "textarea" | "numeric" | "date"
  | "yesno"
  | "pill-select"
  | "select-tiles"
  | "color-select"
  | "chip-multiselect"
  | "tile-multiselect"
  | "photos"
  | "repeating-group"
  | "damage-list";

export interface TemplateFieldOption {
  value: string;
  label: string;
  icon?: string;
  color?: string;
  exclusive?: boolean;
}

export interface FieldGate {
  fieldKey: string;
  equals?: string;
  equalsAny?: string[];
  /** A second condition that must hold too (e.g. a Left/Right-only question that also hides when the tab is answered N/A). */
  also?: { fieldKey: string; equals?: string; equalsAny?: string[] };
}

export interface RepeatConfig {
  presentation: "strip" | "fixed-tabs" | "nested" | "checklist";
  fixedInstances?: { key: string; label: string }[];
  addable?: boolean;
  addButtonLabel?: string;
  titleFieldKey?: string;
  collapsible?: boolean;
  categoryNav?: { selectorFieldKey: string };
  itemNoun?: string;
  requireWhen?: { fieldKey: string; equals: string[] };
  /** damage-list only: what every recorded defect must have answered (its description and a photo). Without it a defect's own blanks do not hold the section open. */
  requiredInEach?: string[];
}

/**
 * One answer that means the item has a defect (`autoYesWhenAny`): the named sibling's answer (or one of its ticked answers) is one of
 * `equals`; or, for a list of rows (Public Assets' street assets), one row that counts (`rows.when`) has one of `rows.anyOf`.
 * `reason` is said under the locked answer when the answer itself does not say it ("a street asset is damaged").
 */
export interface AutoYesRule {
  fieldKey: string;
  equals?: string[];
  rows?: { when?: { fieldKey: string; equals: string[] }; anyOf: { fieldKey: string; equals: string[] }[] };
  reason?: string;
}

export interface TemplateField {
  key: string;
  label: string;
  type: TemplateFieldType;
  order: number;
  required?: boolean;
  requiredGroup?: string;
  /** Either/or groups only: while this question shows, it is the one that must be answered and the others in its group are optional ("Or under construction at stage" once the property is under construction). */
  requiredInGroup?: boolean;
  /** yesno only: while the named sibling's answer is one of `equals`, this answer is Yes and locked (defectQuestion.ts). */
  autoYesWhen?: { fieldKey: string; equals: string[] };
  /**
   * yesno only: more answers on the same item that set this answer to Yes and lock it (Dec 2026: "Leaning", "Cracked tiles", a pool fence
   * in Poor condition, a damaged street asset; defectQuestion.ts). Phone builds from before it read only `autoYesWhen`.
   */
  autoYesWhenAny?: AutoYesRule[];
  /** text only: a defect's location, chosen from the inspection's sections and areas or typed (areaChoices.ts). Older apps show a text box. */
  areaPicker?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  maxLength?: number;
  unit?: string;
  prefix?: string;
  options?: TemplateFieldOption[];
  allowOther?: boolean;
  /** pill-select rows: the option values (the red "Defect" choices) that open the mobile app's defect-details form. */
  defectOn?: string[];
  gate?: FieldGate;
  repeat?: RepeatConfig;
  itemFields?: TemplateField[];
  sectionLetter?: string;
}

export interface ActiveTemplate {
  id: string;
  inspectionType: string;
  propertyType: string;
  sectionKey: string;
  version: number;
  publishedAt?: string | null;
  fields: TemplateField[];
}

export type AnswerValue = string | string[] | AnswerTree | AnswerTree[] | Record<string, AnswerTree> | undefined;
export interface AnswerTree {
  [fieldKey: string]: AnswerValue;
}

/**
 * Mobile only ever submits (and the backend only ever stores) the
 * human-readable display labels for inspectionType/propertyType --
 * "Dilapidation", "Residential House" -- never the lowercase slugs
 * ("dilapidation", "residential_house") templates are keyed by; those slugs
 * are mobile-local state used for its own live template fetching and are
 * never sent to the backend. So a section's stored inspection carries only
 * the display label, and any template lookup from it needs to map back to
 * the slug first. Table covers every current INSPECTION_TYPES/
 * PROPERTY_TYPES entry (acespect-mobile/src/constants/inspectionData.ts);
 * the fallback (lowercase, spaces/hyphens -> underscore) handles anything
 * added later without needing this file touched, and is a no-op if a slug
 * was already passed in.
 */
/** The current published template for a profile + section; null if none exists (not every section key is templatable). */
export async function fetchActiveTemplate(
  inspectionType: string,
  propertyType: string,
  sectionKey: string,
): Promise<ActiveTemplate | null> {
  // Some older/malformed records have no type or property type stored at
  // all (predates this field being required) -- nothing to look up.
  if (!inspectionType || !propertyType) return null;
  // A post-dilapidation section (`pd_<original section id>`, postdilap/wording.ts) is the original report's paragraphs, never a template:
  // asking would only earn a 404 (and a "request rejected" line in the audit log) for every one of them.
  if (sectionKey.startsWith("pd_")) return null;
  // An area the inspector added ("custom_garden_shed") has no form of its own: the phone fills it in with the one "custom_structure" form.
  // Asked for by its own key it was never found, so its text stayed the phone's raw list of questions and answers.
  const formKey = sectionKey.startsWith("custom_") ? "custom_structure" : sectionKey;
  try {
    const token = getToken();
    const res = await fetchWithRefresh(
      `${API_BASE}/templates/active/${encodeURIComponent(toSlug(inspectionType))}/${encodeURIComponent(toSlug(propertyType))}/${encodeURIComponent(formKey)}`,
      { headers: token ? { Authorization: `Bearer ${token}` } : {} },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { template: ActiveTemplate };
    // Questions since removed from the form are put back for the inspections that answered them (retiredFields.ts).
    const fields = withRetiredFields({ inspectionType, propertyType }, sectionKey, data.template.fields);
    return fields === data.template.fields ? data.template : { ...data.template, fields };
  } catch {
    return null;
  }
}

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

export function isRepeatRequirementMet(field: TemplateField, value: AnswerValue, scope: AnswerTree | undefined): boolean {
  const req = field.repeat?.requireWhen;
  if (!req || !scope) return true;
  const triggerVal = scope[req.fieldKey];
  const triggered = Array.isArray(triggerVal)
    ? triggerVal.some((v) => typeof v === "string" && req.equals.includes(v))
    : typeof triggerVal === "string" && req.equals.includes(triggerVal);
  if (!triggered) return true;
  return Array.isArray(value) && value.length > 0;
}

function isAnswered(v: AnswerValue): boolean {
  return Array.isArray(v) ? v.length > 0 : v !== undefined && v !== "";
}

/**
 * Whether `field` is a currently-unmet required field within `siblings` (the
 * full sibling list at this level, needed to resolve either/or
 * `requiredGroup`s the same way `meetsAllRequiredFields` does) against
 * `scope` -- ported from acespect-mobile's fieldRenderers/index.tsx so the
 * web editor can red-outline missing fields the same way mobile does. A
 * gated-off field is never "missing" -- it isn't asking anything right now.
 */
export function isFieldMissing(field: TemplateField, siblings: TemplateField[], scope: AnswerTree): boolean {
  if (!field.required) return false;
  if (!isGateSatisfied(field, scope)) return false;
  if (field.requiredGroup) {
    const group = siblings.filter((f) => f.requiredGroup === field.requiredGroup);
    return !group.some((f) => isAnswered(scope[f.key]));
  }
  return !isAnswered(scope[field.key]);
}

/**
 * True when every `repeat.requireWhen` constraint in this template is
 * satisfied, at every nesting depth -- ported from
 * acespect-mobile's utils/flattenSectionToDraft.ts so the web editor blocks
 * Submit on the same mandatory-defect rule mobile does (Condition = Average/
 * Poor without a recorded defect).
 */
/**
 * `scope` without the answers of the questions that are hidden right now, so they neither open other questions nor trigger a required
 * defect. A gate only reads one answer, so without this a chain broke: "Available for inspection? No" hid "Any damage?" and the
 * condition, but their earlier "Yes" / "Average" stayed saved and still opened the damages list and demanded a defect. Repeats until
 * nothing more hides. Mirrors the mobile app's withoutHiddenAnswers.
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

export function meetsAllRequireWhen(allFields: TemplateField[], answers: AnswerTree): boolean {
  const templateFields = asLevel(allFields, answers);
  const scope = withoutHiddenAnswers(templateFields, withAutoAnswers(allFields, answers));
  for (const field of templateFields) {
    if (!isGateSatisfied(field, scope)) continue;
    const value = scope[field.key];
    if (field.repeat?.requireWhen && !isRepeatRequirementMet(field, value, scope)) return false;
    if (field.type === "repeating-group") {
      for (const { scope: inst } of resolveInstances(field, value)) {
        if (!meetsAllRequireWhen(field.itemFields ?? [], inst)) return false;
      }
    }
  }
  return true;
}

/** What each recorded defect still needs, by the list's `requiredInEach`: "Defect 2: Description". */
function blankDefectAnswers(field: TemplateField, value: AnswerValue): string[] {
  const keys = field.repeat?.requiredInEach ?? [];
  if (!keys.length) return [];
  return resolveInstances(field, value).flatMap(({ scope: d }, i) =>
    keys.filter((k) => !isAnswered(d[k])).map((k) => `Defect ${i + 1}: ${field.itemFields?.find((f) => f.key === k)?.label ?? k}`),
  );
}

/**
 * True when every `required` field is satisfied, at this level AND inside
 * every instance of every repeating-group -- ported from
 * acespect-mobile's utils/flattenSectionToDraft.ts. A required field hidden
 * by its own `gate` doesn't block completion while invisible, and fields
 * sharing a `requiredGroup` are "either/or".
 */
export function meetsAllRequiredFields(formFields: TemplateField[], answers: AnswerTree): boolean {
  const allFields = asLevel(formFields, answers);
  const scope = withoutHiddenAnswers(allFields, withAutoAnswers(formFields, answers));
  const templateFields = withGroupLeads(allFields, scope);
  const required = templateFields.filter((f) => f.required && isGateSatisfied(f, scope));
  const grouped = new Map<string, TemplateField[]>();
  const ungrouped: TemplateField[] = [];
  for (const f of required) {
    if (f.requiredGroup) {
      const arr = grouped.get(f.requiredGroup) ?? [];
      arr.push(f);
      grouped.set(f.requiredGroup, arr);
    } else {
      ungrouped.push(f);
    }
  }
  if (!ungrouped.every((f) => isAnswered(scope[f.key]))) return false;
  for (const fields of grouped.values()) {
    if (!fields.some((f) => isAnswered(scope[f.key]))) return false;
  }

  for (const field of templateFields) {
    if (field.type === "damage-list" && isGateSatisfied(field, scope) && blankDefectAnswers(field, scope[field.key]).length) return false;
    if (field.type !== "repeating-group") continue;
    if (!isGateSatisfied(field, scope)) continue;
    for (const { scope: inst } of resolveInstances(field, scope[field.key])) {
      if (!meetsAllRequiredFields(instanceItemFields(field), inst)) return false;
    }
  }
  return true;
}

/**
 * True when an instance's name box (`repeat.titleFieldKey`) has a standard name to fall back on: a room / side / area of a fixed list
 * ("Front Elevation", "Kitchen"), or an item of a list that opens in its own window, which is named "Part A", "Wall B" ... Blank then
 * means "keep the standard name". "No Access Areas -> Area" and the house retaining walls' "Location" have no standard name: they are
 * what the inspector writes, so they stay required.
 */
export function hasStandardName(field: TemplateField): boolean {
  return (field.repeat?.fixedInstances?.length ?? 0) > 0 || !!field.repeat?.collapsible;
}

/**
 * A repeating group's item fields for the completeness checks. The instance's name box (`repeat.titleFieldKey`, e.g. "Room name (leave
 * blank to keep the standard name)") is never required where it has a standard name (hasStandardName): blank means the standard name,
 * so a template that marks it required must not hold the section open over it.
 */
export function instanceItemFields(field: TemplateField): TemplateField[] {
  const titleKey = hasStandardName(field) ? field.repeat?.titleFieldKey : undefined;
  return (field.itemFields ?? []).map((f) => (titleKey && f.key === titleKey && f.required ? { ...f, required: false } : f));
}

/**
 * Every recorded defect's blank required answers (its list's `repeat.requiredInEach`: a description, a photo ...), anywhere in the
 * section, named as `listMissingItems` names them ("Rear: Defect 1: Description"). The reviewer's Save Changes and Approve refuse while
 * there are any (pre-deploy check of c2cef83): unlike the inspector's other gaps, a defect without its description or photo prints.
 */
export function incompleteDefects(formFields: TemplateField[], answers: AnswerTree, context = ""): string[] {
  const allFields = asLevel(formFields, answers);
  const scope = withoutHiddenAnswers(allFields, withAutoAnswers(formFields, answers));
  const named = (label: string) => (context ? `${context}: ${label}` : label);
  const out: string[] = [];
  for (const field of withGroupLeads(allFields, scope)) {
    if (!isGateSatisfied(field, scope)) continue;
    const value = scope[field.key];
    if (field.type === "damage-list") out.push(...blankDefectAnswers(field, value).map(named));
    if (field.type !== "repeating-group") continue;
    const each = field.repeat?.requiredInEach ?? [];
    for (const { label, scope: inst } of resolveInstances(field, value)) {
      const here = context ? `${context} / ${label}` : label;
      for (const k of each) if (!isAnswered(inst[k])) out.push(`${here}: ${field.itemFields?.find((f) => f.key === k)?.label ?? k}`);
      out.push(...incompleteDefects(instanceItemFields(field), inst, here));
    }
  }
  return out;
}

/**
 * Plain-language list of what is still missing from a section -- the same
 * required-field and mandatory-defect rules `meetsAllRequiredFields` /
 * `meetsAllRequireWhen` enforce at Submit, but naming each gap so an admin
 * can tell the inspector exactly what to finish. Items inside a repeating
 * group are prefixed with that instance's own label ("Front: Condition").
 * Fields sharing a `requiredGroup` (either/or) are listed once, joined with "or".
 */
export function listMissingItems(formFields: TemplateField[], answers: AnswerTree, context = ""): string[] {
  const allFields = asLevel(formFields, answers);
  const scope = withoutHiddenAnswers(allFields, withAutoAnswers(formFields, answers));
  const templateFields = withGroupLeads(allFields, scope);
  const out: string[] = [];
  const named = (label: string) => (context ? `${context}: ${label}` : label);
  const seenGroups = new Set<string>();
  for (const field of templateFields) {
    if (!isGateSatisfied(field, scope)) continue;
    const value = scope[field.key];
    if (field.type === "repeating-group") {
      // The instance's name box (repeat.titleFieldKey, "Room name (leave blank to keep the standard name)") is never missing where it
      // has a standard name: blank means the standard name, even when the template marks it required (instanceItemFields).
      const itemFields = instanceItemFields(field);
      for (const { label, scope: inst } of resolveInstances(field, value)) {
        out.push(...listMissingItems(itemFields, inst, context ? `${context} / ${label}` : label));
      }
      if (field.required && !isAnswered(value)) out.push(named(field.label));
    }
    if (field.repeat?.requireWhen && !isRepeatRequirementMet(field, value, scope)) {
      out.push(named("record at least one defect"));
      continue;
    }
    if (field.type === "damage-list") out.push(...blankDefectAnswers(field, value).map(named));
    if (field.type === "repeating-group" || !isFieldMissing(field, templateFields, scope)) continue;
    if (field.requiredGroup) {
      if (seenGroups.has(field.requiredGroup)) continue;
      seenGroups.add(field.requiredGroup);
      const labels = templateFields.filter((f) => f.requiredGroup === field.requiredGroup && isGateSatisfied(f, scope)).map((f) => f.label);
      out.push(named(labels.join(" or ")));
    } else {
      out.push(named(field.label));
    }
  }
  return out;
}

/** How the forms store a typed "Other" answer inline: "__other__:<text>". */
export const OTHER_PREFIX = "__other__:";

/**
 * What the inspector typed for an "Other" answer. `undefined` when `raw` is not
 * an inline "Other" at all; `""` when it is but nothing was typed after the
 * prefix. Used by the report wording only -- the form editors have their own
 * handling (see `displayValue`).
 */
export function otherAnswerText(raw: string): string | undefined {
  return raw.startsWith(OTHER_PREFIX) ? raw.slice(OTHER_PREFIX.length).trim() : undefined;
}

/** One key per floor: the option value, or a floor typed under "Other" ignoring case and spaces, so "Basement" and "basement " group together. */
function floorKey(raw: string): string {
  const typed = otherAnswerText(raw);
  return typed === undefined ? raw : `${OTHER_PREFIX}${typed.toLowerCase()}`;
}

export function asAnswerTree(v: AnswerValue): AnswerTree {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as AnswerTree) : {};
}
export function asStringArray(v: AnswerValue): string[] {
  return Array.isArray(v) && (v.length === 0 || typeof v[0] === "string") ? (v as string[]) : [];
}
export function asString(v: AnswerValue): string {
  return typeof v === "string" ? v : "";
}

/** Appends "." unless `s` already ends with sentence-ending punctuation --
 *  a free-text answer (e.g. a Notes textarea) is just as often typed with
 *  its own trailing period as without one, and blindly appending "." to
 *  build a report line produced visible ".." for the former. */
export function withPeriod(s: string): string {
  return /[.!?]$/.test(s) ? s : `${s}.`;
}

export const INSTANCE_KEY = "__instanceKey";

export function resolveInstances(
  field: TemplateField,
  value: AnswerValue,
): { key?: string; label: string; scope: AnswerTree }[] {
  const repeat = field.repeat ?? { presentation: "strip" as const };
  const titleKey = repeat.titleFieldKey;
  const named = (scope: AnswerTree, fallback: string): string => {
    const v = titleKey ? scope[titleKey] : undefined;
    return typeof v === "string" && v.trim() ? v.trim() : fallback;
  };

  if (repeat.presentation === "strip" || field.type === "damage-list") {
    const list = Array.isArray(value) ? (value as AnswerTree[]) : [];
    return list.map((scope, i) => ({ label: named(scope, `${field.label} ${i + 1}`), scope }));
  }
  const record = asAnswerTree(value) as unknown as Record<string, AnswerTree>;
  const fixed = repeat.fixedInstances ?? [];
  const seen = new Set(fixed.map((f) => f.key));
  // `key` here is the fixed instance's own stable identity -- callers that
  // write back an edit must key off *this*, not try to rediscover it by
  // scanning `record` for a value `===` this scope object: a fixed instance
  // with no data yet gets a freshly-allocated `{}` below, which is never
  // reference-equal to anything already in `record`, so that reverse lookup
  // silently fails (and the edit is dropped) for any instance not yet started.
  // `__instanceKey` is synthetic (nothing writes it back): it lets an itemField gate on WHICH instance it is asked in, e.g.
  // gate {fieldKey:"__instanceKey", equalsAny:["bedroom","bedroom_2"]} shows a field on those two rooms only. The mobile app
  // does the same for its instance tabs.
  const withKey = (scope: AnswerTree, key: string): AnswerTree => ({ ...scope, [INSTANCE_KEY]: key });
  const out = fixed.map((f) => ({ key: f.key, label: named(record[f.key] ?? {}, f.label), scope: withKey(record[f.key] ?? {}, f.key) }));
  let extra = 0;
  for (const [key, scope] of Object.entries(record)) {
    if (seen.has(key)) continue;
    extra += 1;
    out.push({ key, label: named(scope, `${field.label} ${fixed.length + extra}`), scope: withKey(scope, key) });
  }
  return out;
}

/** True when this scope has an answer for `field` (or, for a select/multiselect, resolves the stored value(s) to their option label(s) for display). */
export function displayValue(field: TemplateField, value: AnswerValue): string {
  if (value === undefined || value === "") return "—";
  const optionLabel = (raw: string) => {
    if (raw.startsWith("__other__:")) return raw.slice("__other__:".length);
    return field.options?.find((o) => o.value === raw)?.label ?? raw;
  };
  if (Array.isArray(value)) {
    const strs = value.filter((v): v is string => typeof v === "string");
    if (strs.length === 0) return "—";
    return strs.map(optionLabel).join(", ");
  }
  if (typeof value === "string") return optionLabel(value) || "—";
  return String(value);
}

export interface FlattenedSection {
  fields: Record<string, unknown>;
  damages: {
    type: string;
    location: string;
    direction: string;
    widthMm: number;
    lengthMm: number;
    notes: string;
    photos: string[];
    /** Construction Stage: the checklist row a defect was recorded against (used by the report only; not saved). */
    item?: string;
    /** Construction Stage: the defect's numbered line in the report (used by the report only; not saved). */
    description?: string;
  }[];
  reportText: string;
}

/**
 * One row of the report's Condition Summary page (see ReportConditionSummary.tsx)
 * -- stored per section as `fields.conditionSummary` (a plain JSON array,
 * same "no schema change" pattern as every other derived field) so the
 * report view can read it straight off each section without re-fetching
 * that section's template. `subLabel` is only set when the section has more
 * than one instance (e.g. each Elevations side, each Internal Areas room);
 * for a single-instance section (e.g. a single Driveway) the section's own
 * name is the whole label, so there's nothing to add here.
 */
export interface ConditionSummaryRow {
  subLabel?: string;
  conditionLabel: string;
  conditionColor: string;
  defectNote?: string;
}

/**
 * A human-friendly per-instance label for the Condition Summary's `subLabel`
 * -- `resolveInstances`' own fallback label (used for e.g. the ROOMHEAD
 * markers and the "{label}: ..." generic text fallback elsewhere in this
 * function) is a fine, stable per-instance *identity* ("Items 1", "Items
 * 2"), but reads poorly as a summary-table row name when the section has no
 * `titleFieldKey` configured (true of every "strip" section at the time of
 * writing: Driveway, Paving & Paths, Fences, Retaining Walls, Garage /
 * Carport / Sheds, Pool / Spa). Those sections identify an instance to the
 * *reader* via one of two fields instead -- a `location` pill-select
 * (Front/Left/Right/Rear, used by Fences/Retaining Walls/Driveway) or a
 * free-text `name` the inspector typed (used by Paving & Paths/Garage &
 * Carport/Pool & Spa) -- so this prefers whichever of those actually has an
 * answer, falling back to the generic label only when neither does.
 */
function niceInstanceLabel(itemFields: TemplateField[], inst: AnswerTree, fallbackLabel: string): string {
  const locationField = itemFields.find((f) => f.key === "location");
  if (locationField) {
    const resolved = locationField.options?.find((o) => o.value === asString(inst.location))?.label;
    if (resolved) return resolved;
  }
  const name = asString(inst.name).trim();
  if (name) return name;
  // The inspector's own name for a fixed slot ("Garden shed" in the Carport slot, "Upstairs study" in Other internal area).
  const typed = (asString(inst.structureName) || asString(inst.roomName)).trim();
  if (typed) return typed.charAt(0).toUpperCase() + typed.slice(1);
  return fallbackLabel;
}

/**
 * One line per damage/defect recorded against this instance (e.g. "Crack at
 * ceiling cornice, northeast corner"), joined for the Condition Summary's
 * one-line notes column. Mirrors the report type's wording (src/web/wording/) damageSentences()
 * "no damageType field -> default to Crack" fallback for the sections
 * (Paving & Paths, Fences, Retaining Walls) that only ever track cracks;
 * a defect saved with no type chosen is a "Defect", as its sentence says.
 */
export function buildDefectNote(damageField: TemplateField, inst: AnswerTree): string | undefined {
  const list = resolveInstances(damageField, inst[damageField.key]);
  if (list.length === 0) return undefined;
  const damageTypeField = (damageField.itemFields ?? []).find((f) => f.key === "damageType");
  const parts = list.map(({ scope: d }) => {
    const rawType = asString(d.damageType);
    const typedType = otherAnswerText(rawType);
    const typeLabel =
      typedType !== undefined
        ? typedType.charAt(0).toUpperCase() + typedType.slice(1) || "Defect"
        : damageTypeField && rawType
          ? damageTypeField.options?.find((o) => o.value === rawType)?.label ?? rawType
          : isUntypedDefect(d, damageTypeField)
            ? "Defect"
            : "Crack";
    const location = asString(d.location);
    return location ? `${typeLabel} ${atLocation(location)}` : typeLabel;
  });
  // Brief: the first couple of defects, then how many more there are -- the full list is in the section itself.
  return parts.length > MAX_NOTE_DEFECTS ? `${parts.slice(0, MAX_NOTE_DEFECTS).join("; ")}; and ${parts.length - MAX_NOTE_DEFECTS} more` : parts.join("; ");
}

/** How many defects the Condition Summary's Notes column names before saying "and N more". */
const MAX_NOTE_DEFECTS = 2;

/** One Executive Summary row for an instance, or undefined when it has nothing to summarise (no grade answered yet, or marked as not present). */
function conditionSummaryRow(
  itemFields: TemplateField[],
  inst: AnswerTree,
  subLabel: string | undefined,
): ConditionSummaryRow | undefined {
  if (isNotPresent(inst)) return undefined;
  // Every composer in the wording reads its grade from a field keyed
  // "condition" (most sections), "generalCondition" (Roof, Internal Areas) or
  // "wallsCondition" (Garage) -- checking those exact names first, rather than
  // just "the first color-select field", matters because Pool/Spa also has an
  // unrelated "fenceSafety" colour pill that sorts earlier. The generic
  // color-select fallback stays as a safety net for any future section.
  const conditionField =
    itemFields.find((f) => f.key === "condition" && f.type === "color-select") ??
    itemFields.find((f) => f.key === "generalCondition" && f.type === "color-select") ??
    itemFields.find((f) => f.key === "wallsCondition" && f.type === "color-select") ??
    itemFields.find((f) => f.type === "color-select");
  if (!conditionField) return undefined;
  const rawCond = asString(inst[conditionField.key]);
  const grade = gradeOf(conditionField.options?.find((o) => o.value === rawCond));
  // Skip instances with no condition answered yet -- a fixed slot (e.g. an
  // Internal Areas room never visited) shouldn't claim a row on an executive
  // summary with nothing to summarise.
  if (!grade) return undefined;
  const shown = withoutClosedLists(inst, itemFields);
  const [damageField, ...moreLists] = itemFields.filter((f) => f.type === "damage-list");
  // A Pre-Purchase Apartment / Commercial room has two defect lists ("Damages", "Damage Records"): the defects of both are named.
  const more = moreLists.flatMap((f) => (Array.isArray(shown[f.key]) ? (shown[f.key] as AnswerTree[]) : []));
  const recorded = damageField && more.length ? { ...shown, [damageField.key]: [...(Array.isArray(shown[damageField.key]) ? (shown[damageField.key] as AnswerTree[]) : []), ...more] } : shown;
  return {
    subLabel,
    conditionLabel: grade.label,
    conditionColor: grade.color,
    defectNote: damageField ? buildDefectNote(damageField, recorded) : undefined,
  };
}

function scrubMarks(v: unknown): unknown {
  if (typeof v === "string") return stripKeepMarks(v);
  if (Array.isArray(v)) return v.map(scrubMarks);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrubMarks(x)]));
  return v;
}

/**
 * An item marked not present ("Is there a driveway? No") is reported as not present, whatever else is still stored on it: answers
 * and defects entered before it was changed to "No" stay saved but hidden on the form, and must not reach the report.
 */
function liveScope(inst: AnswerTree, itemFields: TemplateField[]): AnswerTree {
  const gateKey = asString(inst.present) === "no" ? "present" : asString(inst.available) === "no" ? "available" : "";
  if (!gateKey) return withoutNoDefectItems(withoutClosedLists(inst, itemFields), itemFields);
  const hidden = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const f of itemFields) {
      if (f.gate && (f.gate.fieldKey === gateKey || hidden.has(f.gate.fieldKey)) && !hidden.has(f.key)) {
        hidden.add(f.key);
        grew = true;
      }
    }
  }
  return Object.fromEntries(Object.entries(inst).filter(([k]) => !hidden.has(k)));
}

/**
 * The defects of a list whose own question was answered otherwise ("Damage present? No"): added before the answer was changed, they stay
 * saved but hidden on the form. They are not among the section's defects either, so their sentence would print with another defect's photos.
 */
function withoutClosedLists(inst: AnswerTree, itemFields: TemplateField[]): AnswerTree {
  const closed = itemFields.filter((f) => f.type === "damage-list" && f.gate && isAnswered(inst[f.gate.fieldKey]) && isAnswered(inst[f.key]) && !isGateSatisfied(f, inst));
  return closed.length ? Object.fromEntries(Object.entries(inst).filter(([k]) => !closed.some((f) => f.key === k))) : inst;
}

/**
 * What is left of an item answered "Was this elevation inspected? No": that answer, and the questions that stay on the form after it (the
 * inspector's own name for the elevation). Whatever was filled in before the answer was changed to No stays saved but hidden.
 */
function notInspectedScope(inst: AnswerTree, itemFields: TemplateField[]): AnswerTree {
  const open = new Set([INSTANCE_KEY, "inScope", ...itemFields.filter((f) => !f.gate).map((f) => f.key)]);
  return Object.fromEntries(Object.entries(inst).filter(([k]) => open.has(k)));
}

/**
 * An elevation or garage answered "Any damage / defects? No": its Cladding, Windows / Doors, Eaves and Downpipes / gutters questions are
 * asked on Yes only (align-dilap-elevation-items-dec2026.ts), so answers entered before switching to No stay saved but hidden on the form
 * and must not reach the report. Only where the inspection's own form asks them on Yes: older forms print as they did.
 */
function withoutNoDefectItems(inst: AnswerTree, itemFields: TemplateField[]): AnswerTree {
  if (asString(inst.hasDefects) !== "no") return inst;
  const hidden = itemFields.filter((f) => f.type !== "damage-list" && f.gate?.fieldKey === "hasDefects" && f.gate.equals === "yes" && /^(cladding|windowsDoors|eaves|downpipesGutters)(Photos)?$/.test(f.key) && f.key in inst);
  if (!hidden.length) return inst;
  const out = { ...inst };
  for (const f of hidden) delete out[f.key];
  return out;
}

/**
 * Derives the flattened report `fields`, the flat `damages[]` array, and a
 * summary `reportText` from a raw answer tree -- the same walk
 * acespect-mobile's flattenSectionToDraft does, except that when `sectionKey`
 * matches one of the report type's composers, each top-level instance's
 * paragraph is built with that exact Houspect-Victoria wording instead of
 * the generic "Label: value." fallback below. Run on save (web inspector
 * editor only -- mobile has its own copy of this function, untouched) so
 * editing answers here never leaves the report/damages view stale.
 */
export function flattenSectionToDraft(
  templateFields: TemplateField[],
  answers: AnswerTree,
  sectionKey: string | undefined,
  profile: ReportProfile,
): FlattenedSection {
  // The report type is resolved first; the sentences come from that report type's own wording, never from the section name alone.
  const wording = wordingFor(profile);
  // Questions since removed from the form still print for an inspection that answered them (retiredFields.ts).
  templateFields = withRetiredFields(profile, sectionKey, templateFields);
  // An inspection from before "Is the property under construction?" still prints the stage it recorded (constructionAge.ts).
  templateFields = withConstructionAge(templateFields, answers);
  // The report reads the questions in their old form order, so moving a question on the form never moves report text (reportFieldOrder.ts).
  templateFields = inReportOrder(profile, sectionKey, templateFields);
  // "Any damage / defects?" locked to Yes by the condition or another answer reads Yes, whatever an older app saved (defectQuestion.ts).
  answers = withLockedAnswers(templateFields, answers);
  // "Any damage / defects? No": whatever was recorded before stays saved, and none of it is reported (defectQuestion.ts).
  answers = withoutDeniedDefects(templateFields, answers);
  const draft = walk(templateFields, answers, [], sectionKey, wording);
  // A whole section answered "Not applicable (N/A)" (e.g. "Is there a pool or spa?") prints nothing of its own: the report lists it in the
  // Scope of Inspection instead (notApplicable.ts).
  if (isNotApplicable(answers)) return { ...draft, damages: [], reportText: "", fields: scrubMarks(draft.fields) as Record<string, unknown> };
  // A report type that writes the whole section itself (Pre-Purchase / Commercial) replaces only the text.
  const own = sectionKey && wording.sectionText ? wording.sectionText(sectionKey, withoutOutOfScope(answers), templateFields, draft.damages) : undefined;
  // The wording marks the capitals of typed names and places so `lower` keeps them (wording/shared.ts); the finished text has no marks.
  const reportText = stripKeepMarks(own ?? draft.reportText);
  return { ...draft, reportText: wording.finish ? wording.finish(sectionKey ?? "", reportText) : reportText, fields: scrubMarks(draft.fields) as Record<string, unknown> };
}

function walk(
  templateFields: TemplateField[],
  scope: AnswerTree,
  ancestorLabels: string[],
  sectionKey: string | undefined,
  wording: ReportWording,
): FlattenedSection {
  // An item from before "Any damage / defects?" is read by the form it was filled in with (defectQuestion.ts).
  templateFields = asLevel(templateFields, scope, true);
  const fields: Record<string, unknown> = {};
  const damages: FlattenedSection["damages"] = [];
  const textParts: string[] = [];
  // Description & Overview's fields are flat (no repeating-group), so they
  // never reach the composer call below (that one only fires per-instance
  // inside a repeating-group) -- the generic per-field fallback used to give
  // every field its own "Label: value." line, rendering as a bullet-style
  // list instead of the reference report's flowing prose paragraph. Route
  // this section's flat fields through its own composer instead, same as
  // every other section already does via the report type's wording.
  // Driveway and Pool / Spa are flat too in the published templates (a single
  // "is there one?" yes/no with its fields beneath it, no repeating-group),
  // while the original seed wrapped them in a one-item list -- so they only
  // take this path when the template has no top-level repeating-group.
  const isFlatComposedSection = ancestorLabels.length === 0 && !!sectionKey && wording.isFlatComposed(sectionKey, templateFields);
  const leadInSpec = ancestorLabels.length === 0 && sectionKey ? [wording.leadIn, wording.notesLeadIn].find((l) => l?.sectionKey === sectionKey) : undefined;
  if (leadInSpec) {
    const leadIn = leadInSpec.compose(scope, templateFields);
    if (leadIn) textParts.push(leadIn);
  }

  for (const field of templateFields) {
    if (!isGateSatisfied(field, scope)) continue;
    const value = scope[field.key];

    if (field.type === "damage-list") {
      const itemFields = field.itemFields ?? [];
      const damageTypeField = itemFields.find((f) => f.key === "damageType");
      const firstIndex = damages.length;
      for (const { scope: inst } of resolveInstances(field, value)) {
        const typeRaw = asString(inst.damageType);
        const typeLabel = otherAnswerText(typeRaw) ?? (damageTypeField?.options?.find((o) => o.value === typeRaw)?.label || typeRaw);
        const subField = itemFields.find((f) => f.gate?.fieldKey === "damageType" && f.gate.equals === typeRaw);
        const subRaw = subField ? asString(inst[subField.key]) : "";
        const subLabel = otherAnswerText(subRaw) ?? (subField?.options?.find((o) => o.value === subRaw)?.label || subRaw);

        const locationParts = [asString(inst.location), asString(inst.element), asString(inst.crackStartLocation)];
        damages.push({
          type: [typeLabel, subLabel].filter(Boolean).join(" — ") || "Damage",
          location: [...ancestorLabels, ...locationParts.filter(Boolean)].join(" — "),
          direction: otherAnswerText(asString(inst.direction)) ?? asString(inst.direction),
          widthMm: Number(inst.widthMm) || 0,
          lengthMm: Number(inst.lengthMm) || 0,
          notes: asString(inst.notes),
          photos: asStringArray(inst.photos),
        });
      }
      // A defect list that sits at the top of a section the wording writes item by item (Notes' "Additional damage
      // records") is not narrated by any item -- write its sentences here, so they are printed, not just saved.
      if (ancestorLabels.length === 0 && sectionKey && composerFor(wording, sectionKey) && !isFlatComposedSection) {
        let text = (wording.damageSentences ?? damageSentences)(scope, templateFields, { key: field.key, indexOffset: firstIndex });
        // The Notes section prints as a plain numbered list (ReportView), which has no place for a defect's photos: plain sentences there.
        if (sectionKey.startsWith("notes")) text = text.replace(/DEFECT::\d+::/g, "");
        if (text) textParts.push(text);
      }
      continue;
    }

    if (field.type === "repeating-group") {
      const labels: string[] = [];
      // Only the section's own top-level repeating field (not one nested
      // inside another repeating-group) stands for "this whole section is
      // one instance-per-paragraph list" -- that's what every composer in
      // the composers assume.
      const composed = ancestorLabels.length === 0 ? sectionKey : undefined;
      // A tab or item answered N/A is left out of the text and the defect list (the report lists it in its Scope of Inspection). So is
      // whatever is still stored on a tab the inspector marked not inspected: only that answer is kept, for the sentence that says so.
      const every = resolveInstances(field, value);
      const someNotApplicable = every.some((item) => isNotApplicable(item.scope));
      let instances = every
        .filter((item) => !isNotApplicable(item.scope))
        .map((item) => (isOutOfScope(item.scope) ? { ...item, scope: notInspectedScope(item.scope, field.itemFields ?? []) } : item));
      // Houspect Victoria's template groups Internal Areas rooms under a
      // floor heading (Ground Floor / First Floor / ...) rather than
      // mentioning the floor in each room's own sentence -- inject a
      // heading line whenever the floor changes as instances are walked.
      const floorLevelField = (field.itemFields ?? []).find((f) => f.key === "floorLevel");
      const floorGrouped = composed && wording.floorGrouped?.sectionKey === composed ? wording.floorGrouped : undefined;
      // The section's defect list is built in the FORM's instance order -- the order the phone saves its defects in. The server pairs a
      // re-composed list with the saved one by position (and merges each pair's photos), so the list must not follow the floor-sorted
      // order the rooms are printed in below, or a first-floor Bedroom 1's defects would be paired with another room's and their photos mixed.
      const walked = new Map<(typeof instances)[number], { sub: ReturnType<typeof walk>; damageBase: number }>();
      for (const item of instances) {
        const damageBase = damages.length; // where this instance's defects start in the section-wide list
        const sub = walk(field.itemFields ?? [], item.scope, [...ancestorLabels, item.label], undefined, wording);
        // Stale damage records on an instance the inspector later marked as not present shouldn't reach the report.
        if (!(composed && isNotPresent(item.scope))) damages.push(...sub.damages);
        walked.set(item, { sub, damageBase });
      }
      if (floorGrouped && floorLevelField) {
        // Room order is fixed by the template (Front Entry, Living Room,
        // Dining, Kitchen, Bedroom, Bathroom, Laundry, Toilet, Stairwell,
        // Other) -- it has nothing to do with which physical floor each
        // room is actually on, that's a separate answer per room. Relying
        // on rooms happening to be answered in floor-consecutive order
        // (the previous behaviour) meant a real property whose rooms don't
        // line up with that fixed order -- e.g. a ground-floor Stairwell
        // coming after a first-floor Toilet in the list -- would print
        // repeated/interleaved "GROUND FLOOR" / "FIRST FLOOR" bands instead
        // of one clean group per floor. Sorting by the floor field's own
        // defined option order first (stable, so rooms on the same floor
        // keep their original relative order) guarantees each floor's rooms
        // are grouped together exactly once, regardless of answer order.
        const floorOrder = new Map((floorLevelField.options ?? []).map((o, i) => [o.value, i]));
        // A floor typed under "Other" ("Basement") comes after the listed floors, the rooms on the same typed floor together.
        instances = instances
          .map((item, i) => ({
            item,
            i,
            floorIdx: floorOrder.get(asString(item.scope.floorLevel)) ?? Number.MAX_SAFE_INTEGER,
            typed: floorKey(asString(item.scope.floorLevel)),
          }))
          .sort((a, b) => a.floorIdx - b.floorIdx || a.typed.localeCompare(b.typed) || a.i - b.i)
          .map(({ item }) => item);
      }
      // Condition Summary rows (see ConditionSummaryRow / conditionSummaryRow above).
      const conditionSummaryRows: ConditionSummaryRow[] = [];
      let composedCount = 0;
      // "There is no front fence." lines for sides marked not present -- kept only if some other side does have a fence.
      const absentLines: { at: number; text: string }[] = [];
      let lastFloorLevel: string | undefined;
      const inspectedCount = instances.filter((item) => !isOutOfScope(item.scope)).length;
      for (const item of instances) {
        const { label, scope: inst } = item;
        const { sub, damageBase } = walked.get(item)!;
        const itemFields = asLevel(field.itemFields ?? [], inst, true);
        const notPresent = !!composed && isNotPresent(inst);
        const notInspected = isOutOfScope(inst);
        if (!notInspected) labels.push(label);
        // "Was this elevation inspected? No" is an answer: the report says it was not inspected, where its report type has a sentence for it.
        const unseenSentence = composed && (notInspected || notPresent) ? wording.notInspected?.(composed, inst, itemFields, label) : undefined;
        if (unseenSentence) {
          textParts.push(unseenSentence);
          composedCount += 1;
        }
        if (unseenSentence || notInspected) continue;
        // An instance marked not present (Is there a garage? No), or a fixed
        // slot the inspector never touched, contributes nothing -- no
        // sentence, no floor banner, no summary row.
        if (composed && wording.absentSlotSections.includes(composed) && notPresent && isAnswered(inst.present)) {
          const absent = composeSection(wording, composed, inst, itemFields, label);
          if (absent) absentLines.push({ at: textParts.length, text: absent });
        }
        if (composed && (notPresent || !Object.entries(inst).some(([k, v]) => k !== INSTANCE_KEY && isAnswered(v)))) continue;
        if (composed) {
          // A report type whose items carry several graded categories (Public Assets) writes its own summary rows.
          const ownRows = wording.summaryRows?.(composed, inst, itemFields, label);
          if (ownRows) conditionSummaryRows.push(...ownRows);
          else {
            const row = conditionSummaryRow(
              itemFields,
              inst,
              inspectedCount > 1 ? niceInstanceLabel(itemFields, inst, wording.instanceLabel?.(composed, label) ?? label) : undefined,
            );
            if (row) conditionSummaryRows.push(row);
          }
        }
        const composedSentence = composed ? composeSection(wording, composed, liveScope(inst, itemFields), itemFields, label) : undefined;
        // `undefined` means "no composer registered for this section" (fall
        // back to the generic label/value text); an empty string means "a
        // composer ran and deliberately has nothing to say" (e.g. the
        // `notes` composer suppressing a checklist item answered "No") --
        // these must NOT be treated the same, or a composer's silence gets
        // overwritten by the exact boilerplate line it was trying to avoid.
        if (composedSentence !== undefined) {
          if (composedSentence) {
            // The floor banner goes in only once this room is known to print something.
            if (floorGrouped && floorLevelField) {
              const floorRaw = asString(inst.floorLevel);
              if (floorRaw && floorKey(floorRaw) !== lastFloorLevel) {
                const listed = floorLevelField.options?.find((o) => o.value === floorRaw)?.label;
                textParts.push(floorGrouped.heading(listed ?? (otherAnswerText(floorRaw) || "Other")));
                lastFloorLevel = floorKey(floorRaw);
              }
            }
            // Defect paragraphs are tagged with their position in this instance's list; make that the section-wide position.
            // A report type that prints each item's photos under the item marks them here, before the defects are renumbered section-wide.
            const placed = wording.itemPhotos ? withItemPhotoMarks(composedSentence, itemFields, inst) : composedSentence;
            textParts.push(placed.replace(/DEFECT::(\d+)::/g, (_m, n) => `DEFECT::${damageBase + Number(n)}::`));
            composedCount += 1;
          }
        } else if (sub.reportText) {
          const line = `${label}: ${sub.reportText}`.trim();
          textParts.push(wording.itemPhotos ? withItemPhotoMarks(line, itemFields, inst) : line);
        }
      }
      // Nothing to say for a composed section that can legitimately not exist
      // (no driveway, no pool, every garage slot marked "no", ...) used to
      // leave this section's reportText empty -- ReportSection.tsx would then
      // fall back to its generic "No content recorded for this category"
      // placeholder, which reads like the inspection was left incomplete
      // rather than reporting the fact that the feature doesn't exist. State
      // it properly instead, matching the reference report's own "There is no
      // driveway." convention.
      // An item the inspector could not see ("Is there a fence to this side? Not inspected") is neither there nor not there: the
      // section's "there are none" sentence is said only when every item was answered.
      const unseen = instances.some(({ scope: inst }) => isAnswered(inst.present) && !['yes', 'no'].includes(asString(inst.present)));
      if (composed && composedCount === 0 && !unseen) {
        const absence = wording.absence[composed];
        // "Are there any retaining walls? Yes" with none entered yet is not "there are no retaining walls": it says there are some.
        if (asString(scope.present) === "yes") {
          const presence = wording.presence?.[composed];
          if (presence) textParts.push(presence);
        } else if (absence && !someNotApplicable) textParts.push(absence);
        // N/A is not "No": with an item answered N/A, only the items answered No are said not to be there -- each by its own line where
        // the section has one ("There is no front fence."), else in the sentence that names them ("There is no carport or shed to the
        // property."). With every item N/A nothing is said here: the Scope of Inspection lists them (notApplicable.ts).
        else if (absence && absentLines.length > 0) textParts.push(...absentLines.map(({ text }) => text));
        else if (absence) {
          const none = instances.filter(({ scope: inst }) => isNotPresent(inst)).map(({ scope: inst }) => asString(inst[INSTANCE_KEY])).filter(Boolean);
          const said = none.length > 0 ? wording.absenceOf?.(composed, none) : undefined;
          if (said) textParts.push(said);
        }
      } else if (absentLines.length > 0) {
        // Back to front, so each insertion point is still where it was recorded.
        for (const { at, text } of [...absentLines].reverse()) textParts.splice(at, 0, text);
      }
      fields[field.key] = labels.join(", ");
      // Written even when empty for a graded section: the backend merges `fields`
      // on save, so omitting it would leave an earlier save's rows behind after
      // every instance was later marked not present.
      if (conditionSummaryRows.length > 0 || (composed && (field.itemFields ?? []).some((f) => f.type === "color-select"))) {
        fields.conditionSummary = conditionSummaryRows;
      }
      continue;
    }

    if (field.type === "photos") continue;

    if (value === undefined || value === "") continue;
    // Select-type fields (pill-select, select-tiles, color-select,
    // chip-multiselect) store the option's raw `value` (e.g.
    // "single_storey_house"), not its display text -- every other path in
    // this file resolves that through `field.options` before it reaches the
    // report; this generic fallback used to skip that step, so an unfilled-
    // in field with no sentence composer printed the raw snake_case key
    // straight into the report text instead of its label.
    // An inline "Other" prints what was typed; a bare "Other" with nothing typed says nothing (the word "other" alone is not an answer).
    // So does one whose question has its own "If Other" box (Dec 16 2026: that box replaced the built-in one), which says it instead.
    const hasOtherOption = field.options?.some((o) => o.value === "other") ?? false;
    const ownOtherBox = templateFields.some((g) => g.gate?.fieldKey === field.key && g.key === `${field.key}Other`);
    const toLabel = (raw: string) => {
      const typed = otherAnswerText(raw);
      if (typed !== undefined) return typed;
      if (raw === "other" && (!hasOtherOption || ownOtherBox)) return "";
      const own = wording.answerLabel?.(sectionKey ?? "", field.key, raw);
      if (own !== undefined) return own;
      return field.options?.find((o) => o.value === raw)?.label ?? raw;
    };
    // "Any damage / defects?" never prints as its own line, and its No says nothing ("No defects were observed." is no longer printed:
    // Dec 2026 client feedback).
    if (field.type === "yesno" && hasDefectQuestion([field])) {
      fields[field.key] = toLabel(String(value));
      continue;
    }
    const strValue = Array.isArray(value)
      ? value.filter((v) => typeof v === "string").map(toLabel).filter(Boolean).join(", ")
      : toLabel(String(value));
    if (!strValue) continue;
    fields[field.key] = strValue;
    // Notes & Post Project's own classification fields (not a finding, just
    // metadata) -- printing "Additional Damage Present?: No." etc. as a
    // bullet line would defeat the point of hiding the whole section when
    // there's nothing notable (see the `notes` composer and ReportView.tsx).
    // Still recorded in `fields` above for the reviewer's editing view.
    const isNotesMetadata = !!sectionKey && (wording.metadataFields[sectionKey]?.includes(field.key) ?? false);
    // Still recorded in `fields` above (so the reviewer's Field Data view
    // keeps every answer editable) -- just not echoed as its own bullet line
    // when a whole-section composer is about to produce real prose instead.
    // The "Is there a ...?" yes/no of a section that has an absence sentence is
    // folded into the prose (or the absence sentence) instead of a bullet line,
    // and Internal Areas' section-level answers are composed by its lead-in.
    const isPresenceFlag = field.key === "present" && !!sectionKey && wording.absence[sectionKey] !== undefined;
    const isLeadInField = !!leadInSpec && leadInSpec.keys.has(field.key);
    if (!isFlatComposedSection && !isNotesMetadata && !isPresenceFlag && !isLeadInField) {
      // A free-text comment (the Notes' own) is said as typed, not as "Additional notes: ...".
      const isPlain = !!sectionKey && (wording.plainFields?.[sectionKey]?.includes(field.key) ?? false);
      // A report type may word a list answer its own way (a list of sentences as bullets); otherwise the standard line.
      const listLine = Array.isArray(value) && wording.listLine
        ? wording.listLine(sectionKey ?? "", field, value.filter((v): v is string => typeof v === "string").map(toLabel).filter(Boolean))
        : undefined;
      textParts.push(listLine ?? (isPlain ? withPeriod(strValue) : `${field.label}: ${withPeriod(strValue)}`));
    }
  }

  // A whole section answered "No" at its top level (Are there any retaining
  // walls? No) -- everything beneath it is gated away, so state the fact.
  if (!isFlatComposedSection && ancestorLabels.length === 0 && sectionKey && asString(scope.present) === "no") {
    const absence = wording.absence[sectionKey];
    if (absence) textParts.push(absence);
  }

  if (ancestorLabels.length === 0 && sectionKey && wording.derivedFields) Object.assign(fields, wording.derivedFields(sectionKey, scope, templateFields));

  if (isFlatComposedSection) {
    const composed = composeSection(wording, sectionKey!, liveScope(scope, templateFields), templateFields, "");
    // A flat section is a single instance, so the whole section is one summary row (no sub-label) -- unless this report type gives that section no summary row at all.
    const noSummary = wording.noSummarySections.includes(sectionKey!);
    // A flat section can hold several graded areas (Warehouse & Production); that report type then writes its own rows.
    const ownRows = noSummary ? undefined : wording.summaryRows?.(sectionKey!, scope, templateFields, "");
    const row = noSummary || ownRows ? undefined : conditionSummaryRow(templateFields, scope, undefined);
    if (ownRows) fields.conditionSummary = ownRows;
    else if (row) fields.conditionSummary = [row];
    else if (!noSummary && templateFields.some((f) => f.type === "color-select")) fields.conditionSummary = [];
    return { fields, damages: wording.derivedDamages?.(sectionKey!, scope, templateFields) ?? damages, reportText: composed ?? textParts.join("\n\n") };
  }

  // "\n\n" so multiple instances (several driveways, each elevation, each
  // room) render as their own paragraphs in ReportSection.tsx rather than
  // one run-on block -- safe for the generic per-field fallback too, since
  // nothing downstream depends on reportText staying single-line.
  return { fields, damages, reportText: textParts.join("\n\n") };
}
