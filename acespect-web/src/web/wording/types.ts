import type { AnswerTree, ConditionSummaryRow, TemplateField } from "../templateFields";
import type { Composer } from "./shared";
import type { ReportProfile } from "./profile";

/** Section-level answers written ahead of the section's items; `keys` are the questions it uses up. */
export interface SectionLeadIn {
  sectionKey: string;
  keys: ReadonlySet<string>;
  compose(scope: AnswerTree, templateFields: TemplateField[]): string;
}

/**
 * Everything the report generator needs to know that depends on WHICH report is being written.
 * Each report type has exactly one of these (see registry.ts); nothing in the generator picks
 * wording from a section name alone.
 */
export interface ReportWording {
  /** The report type this wording belongs to (null only for NO_WORDING). */
  profile: ReportProfile | null;
  /**
   * "final": the wording supplied for this report type.
   * "provisional": no wording supplied yet -- stands in until it is (see provisional.ts).
   * "none": no wording at all; sections fall back to plain "Label: value." lines.
   */
  status: "final" | "provisional" | "none";
  /** Section key -> that section's sentences, for THIS report type. */
  composers: Record<string, Composer>;
  /** Section key -> what to say when a section that can legitimately not exist has nothing recorded. */
  absence: Record<string, string>;
  /** Section key -> what to say when the inspector answered "Yes, there is one" but has recorded nothing about it yet ("There is a driveway to the property."). */
  presence?: Record<string, string>;
  /** True for a section whose fields are flat (no repeating group) and which its composer writes in one go. */
  isFlatComposed(sectionKey: string, templateFields: TemplateField[]): boolean;
  /** Section-level answers composed into prose ahead of the section's items (Internal Areas). */
  leadIn?: SectionLeadIn;
  /** The same for the Notes, in a report type whose Internal Areas open with their own. */
  notesLeadIn?: SectionLeadIn;
  /** A section whose items are grouped under a heading each time the floor changes. */
  floorGrouped?: { sectionKey: string; heading(label: string): string };
  /** Classification-only answers per section, never printed as "Label: value." lines. */
  metadataFields: Record<string, string[]>;
  /** Free-text answers (per section) said as they were typed, with no "Label:" in front -- e.g. the Notes' own comments. */
  plainFields?: Record<string, string[]>;
  /** Sections that have no Condition Summary row. */
  noSummarySections: string[];
  /** Sections where a fixed slot marked "not present" gets its own sentence ("There is no front fence."). */
  absentSlotSections: string[];
  /**
   * What a section says of an item the inspector answered was not inspected ("Was this elevation inspected? No", "Available for
   * Inspection? No"), its heading included: "The left elevation was not inspected." Undefined or "": the item is left out.
   */
  notInspected?(sectionKey: string, inst: AnswerTree, itemFields: TemplateField[], label: string): string | undefined;
  /**
   * The section's "there is none" sentence (`absence`) when some of its items were answered N/A, which is not "No": it names only the
   * items answered No ("There is no carport or shed to the property."), given by their keys. Undefined or "": nothing is said, and the
   * N/A items are listed in the Scope of Inspection (notApplicable.ts).
   */
  absenceOf?(sectionKey: string, itemKeys: string[]): string | undefined;
  /** How this report type writes a recorded defect, where it differs from the shared wording (used for a defect list that no item narrates, e.g. Notes). */
  damageSentences?(inst: AnswerTree, itemFields: TemplateField[], options?: { key?: string; indexOffset?: number }): string;
  /** Condition Summary rows for one item of a section, when a report type grades several categories per item. Undefined: the standard single row. */
  summaryRows?(sectionKey: string, inst: AnswerTree, itemFields: TemplateField[], label: string): ConditionSummaryRow[] | undefined;
  /** What an item is called in the Condition Summary when the inspector gave it no name of its own (e.g. the template's room names). */
  instanceLabel?(sectionKey: string, label: string): string;
  /** Extra values worked out from a section's answers and stored with its fields (e.g. the list of labels a sentence needs). */
  derivedFields?(sectionKey: string, scope: AnswerTree, templateFields: TemplateField[]): Record<string, unknown>;
  /** The defect records a flat-composed section raises from its answers (Construction Stage: each checklist row answered "Defect", the Defects table, the ticked typical defects), with their photos. */
  derivedDamages?(sectionKey: string, scope: AnswerTree, templateFields: TemplateField[]): { type: string; location: string; direction: string; widthMm: number; lengthMm: number; notes: string; photos: string[]; item?: string; description?: string }[];
  /**
   * The two Description-page sentences this report type words itself -- where the project works are and what the scope is.
   * A report type that leaves this out keeps the standard sentences.
   */
  descriptionBlocks?(input: { fields: Record<string, unknown>; areaCount: number; areaNames?: string[] }): { works?: string; scope?: string; areas?: string[] };
  /** The heading a section prints under, where this report type's template names it differently from the form ("External" -> "Main structure"). Undefined: the form's name. */
  sectionTitle?(sectionKey: string, answers?: AnswerTree): string | undefined;
  /**
   * What the paragraphs of a section's SAVED report text print as today, one for one ("" = no longer printed), for wording that was
   * dropped or corrected after they were saved: the saved text itself is not changed (see savedText.ts). `description`: the
   * Description section's answers. Undefined: they print as saved.
   */
  savedLines?(sectionKey: string, lines: string[], description?: AnswerTree): string[];
  /** The Description's first paragraph with what Job Information adds to it (Commercial: "The property is a warehouse signed as ..."). */
  descriptionLead?(paragraph: string, jobInfo: Record<string, unknown>): string;
  /** A sentence of its own under the description, from what Job Information says of the property ("The property is currently being used as a business."). "": none. */
  propertyNote?(jobInfo: Record<string, unknown>): string;
  /**
   * True for a report type whose form asks only for photos in its Description (Investigations). Its Description page prints without a
   * written description -- the front photo, the property's note, the photographs notice, the N/A items -- and without the template's
   * fill-in placeholders for what the form never asks.
   */
  descriptionPhotosOnly?: boolean;
  /**
   * False for a report type whose template has no Pool and Spa Safety Disclaimer (Apartment). Default: printed after the pool section
   * when it records a pool or spa (poolSpaPresence.ts).
   */
  poolSpaDisclaimer?: boolean;
  /** The template's own placeholder for the front-of-property photo when none was taken, and how wide that photo prints ("page": to fit the page, centred). */
  frontPhoto?: { placeholder: string; fit: "page" };
  /**
   * The template's headings, in the order the report prints them, for a report type whose composers mark where each heading starts in
   * a section's text ("PART::Driveway"; see reportParts.ts). The report then prints every part under its heading in this order -- even
   * when the form asks about it in another section -- with its EXTERNAL / INTERNAL band. `structures`: inspector-added structures print
   * after this heading.
   */
  reportParts?: { title: string; band: "EXTERNAL" | "INTERNAL"; structures?: boolean; heading?: false }[];
  /**
   * True for a report type whose template ends each defect's and each part's sentence with its photo reference ("... 500 millimetres
   * long. Please refer to Photographs 9 to 12."), the photos under it, instead of a separate "Please refer to Photographs" line.
   */
  photoRefsInline?: boolean;
  /**
   * True: each repeated item's photos (a side, a fence, a room, a paving area, a retaining wall, a roof section, a garage structure, ...)
   * print straight under that item's text -- its own photos, then its elements' photos (cladding, windows, eaves, downpipes), then its
   * defects, each with its own photos -- instead of all together at the end of the section (PHOTOS marks; reportParts.ts
   * withItemPhotoMarks). A composer that places its own photos is left as it is. Undefined: the photos print at the end of the section.
   */
  itemPhotos?: boolean;
  /** False for a report type whose template has no Condition Summary page. */
  conditionSummary?: boolean;
  /**
   * How a list answer with no sentence of its own is written, where this report type words it differently from "Label: a, b."
   * (Pre-Purchase / Apartment: a list of sentences prints as one bullet per sentence). Undefined, or returning undefined: the standard line.
   */
  listLine?(sectionKey: string, field: TemplateField, labels: string[]): string | undefined;
  /**
   * How one stored answer is written in a "Label: answer." line with no sentence of its own, where this report type words it
   * differently from the option's label (PPI House: its yes/no checks that gained No access / Not in scope / Other still print
   * "yes" / "no" as before). Undefined, or returning undefined: the option's label.
   */
  answerLabel?(sectionKey: string, fieldKey: string, raw: string): string | undefined;
  /**
   * A section's whole report text, for a report type that writes each section from its template element by element (Pre-Purchase /
   * Commercial) instead of item by item. Given the section's answers, its fields and the defect records the walk made from them (in
   * their order, so a sentence can name its defect's photos as DEFECT::<n>::). Undefined, or returning undefined: the walk's own text.
   * Everything else the walk works out (the defects, the Condition Summary rows, the fields) is kept.
   */
  sectionText?(sectionKey: string, answers: AnswerTree, templateFields: TemplateField[], damages: { notes: string; photos: string[] }[]): string | undefined;
  /** A last pass over a section's finished report text, for a report type that tidies it (Pre-Purchase / Apartment). Undefined: as written. */
  finish?(sectionKey: string, reportText: string): string;
}

/** No wording: every section falls back to the generic "Label: value." lines. */
export const NO_WORDING: ReportWording = {
  profile: null,
  status: "none",
  composers: {},
  absence: {},
  isFlatComposed: () => false,
  metadataFields: {},
  noSummarySections: [],
  absentSlotSections: [],
};

/** The heading a section prints under in the report ("" = none): the report type's own, or the form's name. */
export function printedHeading(wording: ReportWording, section: { id: string; key?: string; name: string; answers?: unknown }): string {
  // A section laid out as the template (reportParts) already carries its headings.
  if (wording.reportParts) return section.name;
  return wording.sectionTitle?.(section.key ?? section.id, section.answers as AnswerTree | undefined) ?? section.name;
}

/** The composer for a section; an inspector-added extra structure (`custom_<name>`) is worded by the `custom_structure` composer. */
export function composerFor(wording: ReportWording, sectionKey: string): Composer | undefined {
  return wording.composers[sectionKey] ?? (sectionKey.startsWith("custom_") ? wording.composers.custom_structure : undefined);
}

/** The sentence a report type has for one section, or undefined when it has none for it. */
export function composeSection(
  wording: ReportWording,
  sectionKey: string,
  inst: AnswerTree,
  itemFields: TemplateField[],
  label: string,
): string | undefined {
  const composer = composerFor(wording, sectionKey);
  return composer ? composer(inst, itemFields, label) : undefined;
}
