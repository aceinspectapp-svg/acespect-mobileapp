import type { TemplateField } from '../services/templateApi';
import type { AnswerTree, AnswerValue } from '../components/inspection/fieldRenderers/types';
import { isGateSatisfied, isNothingValid, isRepeatRequirementMet, withAutoAnswers, withGroupLeads, withoutHiddenAnswers } from '../components/inspection/fieldRenderers/types';
import { DEFECT_DETAIL_FIELDS, defectKey, defectScope, isDefectOpen } from '../components/inspection/fieldRenderers/defectDetail';

/**
 * What a section still needs. This is the ONE place that decides it: whether the section is complete (meetsAllRequiredFields /
 * meetsAllRequireWhen), the red marks on fields, tabs, rooms and groups, the list in the "Section incomplete" alert and the place that
 * alert jumps to are all read from this list, so they cannot disagree.
 */
export interface MissingAnswer {
  /** Where the answer belongs in the section's answers: field key, side / list position, field key ... */
  steps: string[];
  /** The other questions of an either/or group: answering any one of them is enough. */
  also: string[][];
  /** The tabs / rooms / items to open to reach it, named as on screen. */
  where: string[];
  label: string;
  /** 'defect': a defect is required and none is recorded (an Average / Poor condition, or "Any damage / defects?" Yes), which may not be left as a draft. */
  kind: 'answer' | 'defect';
}

const asTree = (v: AnswerValue): AnswerTree => (v && typeof v === 'object' && !Array.isArray(v) ? (v as AnswerTree) : {});
const isFilled = (v: AnswerValue): boolean => (Array.isArray(v) ? v.length > 0 : !!v);
const typed = (v: AnswerValue): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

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
 * A repeating group's item fields for the completeness check. The instance's name box (`repeat.titleFieldKey`, e.g. "Room name (leave
 * blank to keep the standard name)") is never required where it has a standard name (hasStandardName): blank means the standard name,
 * so a template that marks it required must not hold the section open over it.
 */
export function instanceItemFields(field: TemplateField): TemplateField[] {
  const titleKey = hasStandardName(field) ? field.repeat?.titleFieldKey : undefined;
  return (field.itemFields ?? []).map((f) => (titleKey && f.key === titleKey && f.required ? { ...f, required: false } : f));
}

/** "Part A", "Wall B" ...: the standard name of an item of a list that has a name box. */
export function defaultInstanceLabel(field: TemplateField, idx: number): string {
  const noun = field.repeat?.itemNoun ?? field.repeat?.addButtonLabel?.replace(/^Add\s+/i, '') ?? field.label;
  return `${noun} ${String.fromCharCode(65 + idx)}`;
}

export interface Instance {
  key: string;
  /** Its name on its tab, row or card. */
  label: string;
  scope: AnswerTree;
  /** Added by the inspector, so it can be removed again. */
  added: boolean;
}

/** The tabs / rooms / items of a repeating group or damage list, named as the screen names them. */
export function instancesOf(field: TemplateField, value: AnswerValue): Instance[] {
  const repeat = field.repeat;
  const titleKey = repeat?.titleFieldKey;
  if (field.type === 'damage-list' || (repeat?.presentation ?? 'strip') === 'strip') {
    const list = Array.isArray(value) ? (value as AnswerTree[]) : [];
    return list.map((scope, i) => {
      const standard = field.type === 'damage-list' ? `Item ${i + 1}` : titleKey ? defaultInstanceLabel(field, i) : `${field.label} ${i + 1}`;
      return { key: String(i), label: (titleKey && typed(scope[titleKey])) || standard, scope, added: true };
    });
  }
  const record = asTree(value) as Record<string, AnswerTree>;
  const fixed = repeat?.fixedInstances ?? [];
  const fixedKeys = new Set(fixed.map((f) => f.key));
  const extra = Object.keys(record).filter((k) => !fixedKeys.has(k));
  const noun = repeat?.itemNoun ?? 'item';
  const base = repeat?.collapsible ? noun.charAt(0).toUpperCase() + noun.slice(1) : fixed[0]?.label ?? field.label;
  return [...fixed, ...extra.map((key, i) => ({ key, label: `${base} ${fixed.length + i + 1}` }))].map(({ key, label }) => {
    const scope = record[key] ?? {};
    // Only the rows that open in their own window show the inspector's own name.
    const own = repeat?.collapsible && titleKey ? typed(scope[titleKey]) : undefined;
    return { key, label: own ?? label, scope, added: !fixedKeys.has(key) };
  });
}

export interface CategoryGroup {
  letter: string;
  label: string;
  equalsValue: string;
  fields: TemplateField[];
}

/** Buckets itemFields by `sectionLetter` (in first-seen order) and resolves each group's checklist option value from whichever of its fields gates directly on the selector. */
export function computeCategoryGroups(itemFields: TemplateField[], selectorField: TemplateField | undefined): CategoryGroup[] {
  if (!selectorField) return [];
  const byLetter = new Map<string, TemplateField[]>();
  for (const f of itemFields) {
    if (f.sectionLetter) byLetter.set(f.sectionLetter, [...(byLetter.get(f.sectionLetter) ?? []), f]);
  }
  return [...byLetter].map(([letter, fields]) => {
    const equalsValue = fields.find((f) => f.gate?.fieldKey === selectorField.key)?.gate?.equals ?? '';
    const label = selectorField.options?.find((o) => o.value === equalsValue)?.label ?? letter;
    return { letter, label, equalsValue, fields };
  });
}

/** The heading of a letter group: "Section A", or its name when the template gives one. */
const letterName = (letter: string) => (letter.length <= 2 ? `Section ${letter}` : letter);

/**
 * How one level of fields is put on screen: in order, and under which group heading.
 * 'nav': every group is a row that opens (SectionNavRenderer). Category tabs (CategoryNavForm): ungrouped questions first, then the tabs.
 */
function onScreen(fields: TemplateField[], visible: (f: TemplateField) => boolean, nav: boolean, selectorKey: string | undefined): { field: TemplateField; group?: string }[] {
  const ordered = [...fields].sort((a, b) => a.order - b.order);
  const categories = selectorKey ? computeCategoryGroups(fields, fields.find((f) => f.key === selectorKey)) : [];
  if (nav || categories.length) {
    const groupOf = (f: TemplateField) => (nav ? f.sectionLetter ?? 'General' : f.sectionLetter);
    const rank = nav ? [...new Set(ordered.map(groupOf))] : [undefined, ...categories.map((c) => c.letter)];
    return ordered
      .sort((a, b) => rank.indexOf(groupOf(a)) - rank.indexOf(groupOf(b)))
      .map((field) => ({ field, group: categories.find((c) => c.letter === field.sectionLetter)?.label ?? groupOf(field) }));
  }
  const several = new Set(ordered.filter(visible).map((f) => f.sectionLetter).filter(Boolean)).size > 1;
  // A room or side is found by its own name; only questions and damage lists, whose wording repeats between groups, need the heading.
  return ordered.map((field) => ({ field, group: several && field.sectionLetter && field.type !== 'repeating-group' ? letterName(field.sectionLetter) : undefined }));
}

/** `nav`: the section is laid out as a list of groups that open (the template's `layout.mode === 'section-nav'`). */
export function missingAnswers(fields: TemplateField[], answers: AnswerTree, { nav = false } = {}): MissingAnswer[] {
  return walk(fields, withAutoAnswers(fields, answers), [], [], nav, undefined);
}

function walk(allFields: TemplateField[], answers: AnswerTree, steps: string[], where: string[], nav: boolean, selectorKey: string | undefined): MissingAnswer[] {
  const scope = withoutHiddenAnswers(allFields, answers);
  const fields = withGroupLeads(allFields, scope);
  const visible = (f: TemplateField) => isGateSatisfied(f, scope);
  const out: MissingAnswer[] = [];
  const groupsSeen = new Set<string>();

  for (const { field, group } of onScreen(fields, visible, nav, selectorKey)) {
    if (!visible(field)) continue;
    const value = scope[field.key];
    const at = [...steps, field.key];
    const here = group ? [...where, group] : where;
    const add = (label: string, kind: MissingAnswer['kind'] = 'answer', also: string[][] = []) => out.push({ steps: at, also, where: here, label, kind });
    const needed = !!field.required && !isNothingValid(field);

    if (field.type === 'repeating-group' || field.type === 'damage-list') {
      if (!isRepeatRequirementMet(field, value, scope)) {
        add(`${field.label} — record at least one defect`, 'defect');
        continue;
      }
      const fixedTabs = field.repeat?.presentation === 'fixed-tabs';
      const inside: MissingAnswer[] = [];
      let opened = 0;
      // A recorded defect's own blank details do not hold the section open, so they are not listed or marked either -- except what the
      // form asks of every defect (`requiredInEach`: its description and a photo).
      const each = field.repeat?.requiredInEach;
      if (field.type === 'damage-list' && each) {
        const asked = (field.itemFields ?? []).filter((f) => each.includes(f.key)).map((f) => ({ ...f, required: true, gate: undefined }));
        for (const inst of instancesOf(field, value)) out.push(...walk(asked, inst.scope, [...at, inst.key], [...here, `Defect ${Number(inst.key) + 1}`], false, undefined));
      }
      for (const inst of field.type === 'damage-list' ? [] : instancesOf(field, value)) {
        // A fixed side (Front / Left / Rear / Right) the inspector never opened is simply not inspected -- it must not block the section.
        // A side they did start still has to be finished. Naming a room is not inspecting it.
        if (fixedTabs && Object.keys(inst.scope).every((k) => k === field.repeat?.titleFieldKey)) continue;
        opened += 1;
        // A question that depends on which tab it is asked on (`__instanceKey`, e.g. "Party wall abutting next property?") never holds the
        // section open: that key is not given here, so such a question counts as hidden.
        inside.push(...walk(instanceItemFields(field), inst.scope, [...at, inst.key], [...here, inst.label], false, field.repeat?.categoryNav?.selectorFieldKey));
      }
      out.push(...inside);
      // ...but at least one side has to be recorded, or the section is empty.
      if (needed && !inside.length && (fixedTabs ? opened === 0 : !isFilled(value))) add(`${field.label} — nothing recorded yet`);
      continue;
    }

    if (needed && field.requiredGroup) {
      const either = fields.filter((f) => f.requiredGroup === field.requiredGroup && f.required && visible(f));
      if (!groupsSeen.has(field.requiredGroup) && !either.some((f) => isFilled(scope[f.key]))) {
        add(either.map((f) => f.label).join(' or '), 'answer', either.filter((f) => f !== field).map((f) => [...steps, f.key]));
      }
      groupsSeen.add(field.requiredGroup);
    } else if (needed && !isFilled(value)) {
      add(field.label);
    }

    // A row answered "Defect" also needs its defect details (every field but the comments and the construction code).
    if (isDefectOpen(field, scope)) {
      const key = defectKey(field.key);
      out.push(...walk(DEFECT_DETAIL_FIELDS, defectScope(field, scope), [...steps, key], [...here, `${field.label} (defect details)`], false, undefined));
    }
  }
  return out;
}

/** A question's label without its instructions: "Defect severity (tick all that apply)" -> "Defect severity". */
function plain(label: string): string {
  const s = label
    .replace(/\s*\((?:tick|select)[^)]*\)/gi, '')
    .replace(/^(Location) — .*/, '$1')
    .replace(/[\s:*]+$/, '');
  return s.length > 90 ? `${s.slice(0, 88).trimEnd()}…` : s;
}

/** "Left: Could only be partly inspected to the" */
export const missingText = (m: MissingAnswer): string => [m.where.map(plain).join(' › '), plain(m.label)].filter(Boolean).join(': ');

/** The list for an alert: the first few, then "and N more". */
export function missingList(missing: MissingAnswer[], max = 6): string {
  const lines = missing.slice(0, max).map((m) => `• ${missingText(m)}`);
  return [...lines, ...(missing.length > max ? [`and ${missing.length - max} more`] : [])].join('\n');
}
