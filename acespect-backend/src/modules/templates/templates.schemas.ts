import { z } from 'zod';

// Mirrors acespect-mobile/src/constants/inspectionData.ts and
// acespect-web/src/web/constants/inspectionData.ts — kept in sync by hand,
// same convention as this codebase's other shared shapes (TemplateField
// itself is duplicated per-repo the same way).
export const INSPECTION_TYPE_IDS = [
  'dilapidation',
  'pre_purchase',
  'construction_stage',
  'investigations',
] as const;
export const PROPERTY_TYPE_IDS = [
  'residential_house',
  'apartment',
  'commercial_properties',
  'public_assets',
] as const;

const FIELD_TYPES = [
  'text',
  'textarea',
  'numeric',
  'date',
  'yesno',
  'pill-select',
  'select-tiles',
  'color-select',
  'chip-multiselect',
  'tile-multiselect',
  'photos',
  'repeating-group',
  'damage-list',
] as const;

const templateFieldOptionSchema = z.object({
  value: z.string().min(1).max(120),
  label: z.string().min(1).max(200),
  icon: z.string().max(60).optional(),
  color: z.string().max(20).optional(),
  // Chip-multiselect only: selecting this option clears every other
  // selection on the same field (e.g. "No chimney present" alongside a list
  // of chimney defects that can't apply if there's no chimney), and
  // selecting any other option clears this one.
  exclusive: z.boolean().optional(),
});

const fieldGateSchema = z.object({
  fieldKey: z.string().min(1).max(120),
  equals: z.string().max(200).optional(),
  // OR-of-many alternative to `equals`, for a gate that should fire on more
  // than one of the sibling's possible values (e.g. reveal/require a comment
  // when scope is "Internal only" OR "External only", but not the other two
  // options) -- one of `equals`/`equalsAny` must be set.
  equalsAny: z.array(z.string().max(200)).min(1).optional(),
  // A second condition that must hold too: a question shown only on some tabs (gated on the tab) that also hides when the tab is
  // answered N/A. Apps that predate it ignore it.
  also: z.object({ fieldKey: z.string().min(1).max(120), equals: z.string().max(200).optional(), equalsAny: z.array(z.string().max(200)).min(1).optional() }).optional(),
}).refine((g) => g.equals !== undefined || g.equalsAny !== undefined, {
  message: 'gate needs either equals or equalsAny',
});

const answerMatchSchema = z.object({ fieldKey: z.string().min(1).max(120), equals: z.array(z.string().max(200)).min(1).max(200) });
/** One answer that means an item has a defect (`autoYesWhenAny`). */
const autoYesRuleSchema = z
  .object({
    fieldKey: z.string().min(1).max(120),
    equals: z.array(z.string().max(200)).min(1).max(200).optional(),
    rows: z.object({ when: answerMatchSchema.optional(), anyOf: z.array(answerMatchSchema).min(1).max(20) }).optional(),
    reason: z.string().max(200).optional(),
  })
  .refine((r) => !!r.equals !== !!r.rows, { message: 'an autoYesWhenAny rule has either equals or rows' });
export type AutoYesRule = z.infer<typeof autoYesRuleSchema>;

const repeatConfigSchema = z.object({
  presentation: z.enum(['strip', 'fixed-tabs', 'nested', 'checklist']),
  fixedInstances: z
    .array(z.object({ key: z.string().min(1).max(120), label: z.string().min(1).max(200) }))
    .max(30)
    .optional(),
  addable: z.boolean().optional(),
  addButtonLabel: z.string().max(60).optional(),
  minInstances: z.number().int().min(0).optional(),
  maxInstances: z.number().int().min(1).optional(),
  // When set, an addable instance's card title uses that instance's answer
  // for this itemField key (e.g. an inspector-typed "partName") instead of
  // the generic "<Label> 1, 2, 3..." numbering.
  titleFieldKey: z.string().min(1).max(120).optional(),
  // When set, each instance card starts collapsed to just its title (new
  // instances start expanded) -- for repeating groups with many conditional
  // itemFields (e.g. a checklist-gated Part), keeping every instance fully
  // expanded at once doesn't scale.
  collapsible: z.boolean().optional(),
  // When set, itemFields carrying a `sectionLetter` are grouped by it and
  // rendered as a tap-to-open list (one full-screen form per group) instead
  // of inline, once the named chip-multiselect field has a selection. Lets
  // e.g. a "what's present here?" checklist fan out into one form per
  // selected item without dumping every selected category's fields into one
  // long scroll.
  categoryNav: z.object({ selectorFieldKey: z.string().min(1).max(120) }).optional(),
  // Singular noun for one instance ("room", "part"), used only for progress
  // copy above a collapsible list -- "3 of 11 rooms recorded".
  itemNoun: z.string().max(40).optional(),
  // When set, this repeating-group/damage-list must have at least one
  // instance once the named sibling field's value is one of `equals` (e.g.
  // Condition = Average/Poor makes at least one recorded defect mandatory).
  // Enforced as a soft validation, same as `required` fields elsewhere in
  // this app: surfaced inline and marks the section "partial" rather than
  // hard-blocking -- an inspector on a site with no signal shouldn't be
  // locked out of moving on.
  requireWhen: z.object({ fieldKey: z.string().min(1).max(120), equals: z.array(z.string().max(200)).min(1) }).optional(),
  // damage-list only: the itemFields every recorded defect must have answered before the section is complete (its description and a
  // photo). Without it a defect's own blanks do not hold the section open. Apps that predate it ignore it.
  requiredInEach: z.array(z.string().min(1).max(120)).min(1).max(10).optional(),
});

const baseFieldShape = {
  key: z.string().min(1).max(120),
  label: z.string().min(1).max(200),
  type: z.enum(FIELD_TYPES),
  order: z.number().int(),
  required: z.boolean().optional(),
  // Fields sharing the same requiredGroup are "either/or" required: the
  // group is satisfied once ANY one of them has an answer (e.g. "Constructed
  // year" OR "Under construction at stage" -- exactly one usually applies).
  // Ignored unless `required` is also set on the field.
  requiredGroup: z.string().max(80).optional(),
  // Either/or groups only: while this question shows, it alone must be answered and the rest of its group is optional ("Or under
  // construction at stage" once the property is under construction). Apps that predate it keep the plain either/or rule.
  requiredInGroup: z.boolean().optional(),
  // yesno only: while the named sibling's answer is one of `equals`, this answer is set to Yes and locked ("Any damage / defects?" when
  // the condition is Average or Poor). Apps that predate it ask the question as any other.
  autoYesWhen: z.object({ fieldKey: z.string().min(1).max(120), equals: z.array(z.string().max(200)).min(1) }).optional(),
  // yesno only: more answers on the same item that set it to Yes and lock it (Dec 2026: "Leaning", "Cracked tiles", a damaged street
  // asset). Each is a sibling's answer in `equals`, or a list of rows where one counting row (`rows.when`) has one of `rows.anyOf`.
  // Apps that predate it keep the `autoYesWhen` rule.
  autoYesWhenAny: z.array(autoYesRuleSchema).max(40).optional(),
  // text only: a defect's location, chosen from the inspection's sections and areas or typed (Dec 2026). Apps that predate it show a
  // text box; the answer is text either way.
  areaPicker: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  placeholder: z.string().max(200).optional(),
  maxLength: z.number().int().positive().optional(),
  unit: z.string().max(20).optional(),
  // A locked, non-editable prefix baked into a text field's value (e.g.
  // "VIC-" ahead of a job number) -- rendered as static text the inspector
  // can't select or delete, not just a placeholder. The stored value always
  // includes it (TextFieldRenderer prepends it on every change), so nothing
  // downstream (report summary, submission, dashboard) needs its own change.
  prefix: z.string().max(20).optional(),
  options: z.array(templateFieldOptionSchema).max(30).optional(),
  allowOther: z.boolean().optional(),
  // pill-select rows only: the option values (the red "Defect" choices) that open the mobile app's defect-details form
  // under the row (location, defect type, construction code, photos, severity, category).
  defectOn: z.array(z.string().max(120)).max(10).optional(),
  gate: fieldGateSchema.optional(),
  repeat: repeatConfigSchema.optional(),
  // Despite the name (kept for backward compatibility with early single-letter
  // groupings like GarageCarport's A/B/C), this holds a full group heading
  // shown above consecutive fields sharing the same value -- see FieldListRenderer.
  sectionLetter: z.string().max(100).optional(),
};

// Recursive: repeating-group / damage-list fields nest their own itemFields.
export const templateFieldSchema: z.ZodType<TemplateField> = z.lazy(() =>
  z.object({
    ...baseFieldShape,
    // Room above the largest form: Public Assets' elevations part has 87.
    itemFields: z.array(templateFieldSchema).max(120).optional(),
  }),
);

export const createTemplateSchema = z.object({
  inspectionType: z.enum(INSPECTION_TYPE_IDS),
  propertyType: z.enum(PROPERTY_TYPE_IDS),
  sectionKey: z.string().min(1).max(120),
  name: z.string().min(1).max(200),
  fields: z.array(templateFieldSchema).max(300).default([]),
});

export const updateTemplateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  fields: z.array(templateFieldSchema).max(300).optional(),
});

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
}
export interface RepeatConfig {
  presentation: 'strip' | 'fixed-tabs' | 'nested' | 'checklist';
  fixedInstances?: { key: string; label: string }[];
  addable?: boolean;
  addButtonLabel?: string;
  minInstances?: number;
  maxInstances?: number;
  titleFieldKey?: string;
  collapsible?: boolean;
  categoryNav?: { selectorFieldKey: string };
  itemNoun?: string;
  requireWhen?: { fieldKey: string; equals: string[] };
  requiredInEach?: string[];
}
export interface TemplateField {
  key: string;
  label: string;
  type: (typeof FIELD_TYPES)[number];
  order: number;
  required?: boolean;
  requiredGroup?: string;
  requiredInGroup?: boolean;
  autoYesWhen?: { fieldKey: string; equals: string[] };
  autoYesWhenAny?: AutoYesRule[];
  areaPicker?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  maxLength?: number;
  unit?: string;
  prefix?: string;
  options?: TemplateFieldOption[];
  allowOther?: boolean;
  defectOn?: string[];
  gate?: FieldGate;
  repeat?: RepeatConfig;
  itemFields?: TemplateField[];
  sectionLetter?: string;
}

export type CreateTemplateInput = z.infer<typeof createTemplateSchema>;
export type UpdateTemplateInput = z.infer<typeof updateTemplateSchema>;
