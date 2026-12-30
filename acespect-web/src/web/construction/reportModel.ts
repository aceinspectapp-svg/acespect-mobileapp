/**
 * The Construction Report, laid out the way the Houspect Lock-up Report design sample does: cover details, General
 * Description, Photographs, the Inspection Checklist (a summary of six status colours, then one table per section), Identified
 * Defects Requiring Attention (numbered, grouped by topic, with photos), Notes, Previous Defects, Client Concerns, then
 * Scope and Conditions.
 *
 * It does not write any sentences itself. Every section's text comes from the section's report text -- the same text the
 * reviewer portal shows (written by the Construction Stage wording, src/web/wording/construction_stage.ts, or typed over by
 * the reviewer) -- and the defects from the section's defect records. This file only arranges them.
 *
 * Pure functions (no React), so the web page, the PDF and the tests share one model.
 */
import type { AnswerTree, TemplateField } from "../templateFields";
import { asString, isGateSatisfied } from "../templateFields";
import { cap, defectItemName, headingMap, headingOf, photosIn, sentence } from "./words";
import { GENERAL, PURPOSE, SECTION_ORDER, STAGES, coverTitleOf, kindOfKey, stageOfSectionKeys, type StageId } from "./stages";
import { ITEM_STATUSES, SECTION_PHOTOS, TAGS, type ItemStatus } from "./compose";
import library from "./codeLibrary.json";
import { printedClient, printedPrevious, type PrintedItem, type PrintedPrevious } from "../previousStage/logic";

export { stageOfSectionKeys, stageMeta } from "./stages";
export type { StageId } from "./stages";
export type { ItemStatus } from "./compose";
export { ITEM_STATUSES } from "./compose";

// ───────────────────────── Model ─────────────────────────

export interface ChecklistItem {
  /** Anchor id, so a defect or note can be jumped to from the summary. */
  id: string;
  heading: string;
  status: ItemStatus;
  text: string;
  /** The defect number this row refers to, when it is a defect (its first, when it raised more than one). */
  defectNo?: number;
  /** How many of the report's numbered defects this row raised (a defect row only): printed as "REFER DEFECTS (2)". */
  defectCount?: number;
  /** The template's sentence printed under the row (the roof OH&S sentences). */
  after?: string;
}
export interface ChecklistGroup {
  heading?: string;
  items: ChecklistItem[];
  /** The template's sentence printed after the group's rows (the services disclaimer under SERVICES). */
  closing?: string;
}
export interface ChecklistTable {
  /** The section this table was built from (the reviewer portal shows one section at a time). */
  sectionKey: string;
  title: string;
  groups: ChecklistGroup[];
  counts: Record<ItemStatus, number>;
  /** Photographs the inspector took against rows of this section (measurements, levels), with the row they belong to. */
  photos: { heading: string; photos: string[] }[];
  /** The template's fixed sentence printed above the table (Pre-pour: "These items were checked for construction and workmanship."). */
  intro?: string;
  /** Print `intro` under the table's title bar instead of above it (Slab Down & Frame: the sentence sits under its SLAB heading). */
  introUnderTitle?: boolean;
  /** The template's fixed note printed after the table's rows, in italics (Pre-pour: the land surveying note after the setbacks). */
  footnote?: string;
  /** The template's own sentences printed after the table's rows, as plain text (PCI Apartment: the Owners Corporation roof note). */
  closing?: string[];
  /** What the inspector typed in the section's own "Notes" box, printed under the table's title bar. */
  sectionNotes?: string;
}

/** Lock-up and PCI templates, under the SERVICES rows. */
export const SERVICES_DISCLAIMER = "As the Houspect building inspector is not a licensed plumber, gas fitter technician nor licensed electrician the comments are observations by the inspector only.";
/** The stages whose templates print SERVICES_DISCLAIMER (Lock-up, Lock-up and Fixing, PCI/Handover House and Apartment). */
const SERVICES_DISCLAIMER_STAGES: StageId[] = ["lock_up", "lock_fix", "pci"];

/** PCI Apartment template, under ROOF. */
export const APARTMENT_ROOF_NOTE = "Roof coverings in an apartment complex are common property and need to be maintained through the Owners Corporation.";
/** PCI Apartment template, after the COMMON AREAS checks. */
export const APARTMENT_COMMON_AREAS_NOTE =
  "Any comments regarding Common Areas are general only. The Inspector is not providing a pool safety barrier certification nor verifying the condition nor operation of any equipment to any of the Common Area facilities. Refer to the strata manager and owners corporation regarding the maintenance and safety of any common areas and facilities such as pools, gyms, BBQ’s, fire and security systems, basements and foyers.";
/** PCI Apartment template, COMMON AREAS notes (the two that apply to every apartment, in the template's order). */
export const APARTMENT_COMMON_AREA_NOTES = [
  "Regular maintenance or repair work to the common areas of the apartment complex, such as roofing, driveways and fencing, should be coordinated and funded through the Owners Corporation.",
  "Houspect’s inspection is focussed on the specific Apartment in scope, and whilst Common areas are observed we do not provide an assessment of the entire building during a Pre-settlement/Handover inspection.  The inspector may provide comments on common area concerns and incomplete works to assist owners with understanding the status of the construction and any general facilities.",
];

/** Pre-pour template: the sentence under the PRE POUR heading, before the first of its checks. */
export const PRE_POUR_INTRO = "These items were checked for construction and workmanship.";
/** Slab Down & Frame template: the sentence under the SLAB heading (the same as Pre-pour's). */
export const SLAB_INTRO = PRE_POUR_INTRO;
/** Slab Down & Frame template: the disclaimer after Services (the template's wording, kept exactly). */
export const SF_SERVICES_DISCLAIMER = "As the Houspect building inspector is not licensed plumber, licensed gas fitter technician or licensed electrician, the comments are observations by the inspector only. It is recommended that all electrical circuits include RCD protection, with hard-wired smoke detectors.";
/** Pre-pour template: the italic note after the four setback items (the template's wording, kept exactly). */
export const SETBACK_NOTE =
  "Houspect Building Inspector is not a providing a land surveying service therefore the comments are observations by the inspector only. Note; pegs on site may sometimes be knocked over or inadvertently moved during base/slab preparation and concrete pour and the inspector is providing estimates only from site markers available on the day of inspection.";

/**
 * Each note once. The same template note can be asked for from two places -- the security fence from the Site & Facilities answer and
 * from the Statements & Notes tick, the ground falls from General Other and from the tick -- so notes are kept by what they are about:
 * one security-fence note (the first, which is the one with the inspector's detail when given), and no sentence twice -- not even as the
 * opening of a longer note (the checklist's "Retaining walls are advised." beside the Summary's "Retaining walls are advised. <detail>").
 */
export function uniqueNotes(notes: string[]): string[] {
  // The security-fence note in either of its two wordings (the template's sentence, or the tick's with the inspector's detail).
  const FENCE_NOTE = /^(sections of the security fence\b|security fencing is .+ needs to be reinstated)/i;
  const topic = (t: string) => (FENCE_NOTE.test(t) ? "security-fence" : t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim());
  const seen = new Set<string>();
  const once = notes.filter((t) => {
    const k = topic(t);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // A short note that another note already opens with ("Retaining walls are advised." and "Retaining walls are advised. Timber sleeper …"): the longer one only.
  return once.filter((t) => !once.some((o) => o !== t && o.startsWith(`${t.trim()} `)));
}

export interface DefectEntry {
  no: number;
  /** The sentence: the checklist row, where it is and the inspector's comments. */
  text: string;
  /** The template's bold line above the defect: where it is (the room / area), or its checklist item when no location was recorded. */
  heading: string;
  /** The template's numbered line: the defect's description (followed in print by "Please refer to Photographs X to Y."). */
  description: string;
  /** The checklist item's name from the template when the defect was recorded against one ("Slab formwork dimensions"), else "" (a typed
   *  "Other" name, a defects table row). The report prints that name in the template's capitals (printCase.ts). */
  item: string;
  severity: string;
  category: string;
  /** What the inspector typed as the construction code ("2.04") and the library's name for it. */
  code: string;
  codeTitle: string;
  photos: string[];
  /** Where it came from: the checklist row's anchor, so the defect can link back. */
  fromId?: string;
  /** The section that recorded it. */
  sectionKey: string;
}
export interface DefectGroup {
  heading: string;
  defects: DefectEntry[];
  /** Lock-up & Fixing: the template's EXTERNAL / INTERNAL heading the topic sits under (printed once, above its first topic). */
  area?: "EXTERNAL" | "INTERNAL";
}

export interface AttachedList { attached: boolean; text: string; photos: string[] }

export interface ConstructionReportModel {
  stage: StageId;
  /** "Lock-up" -- the Stage row on the cover. */
  stageLabel: string;
  /** "Lock-up Stage" -- the cover title. */
  coverTitle: string;
  purpose: string;
  general: string;
  description: string[];
  streetPhotos: string[];
  otherPhotos: string[];
  tables: ChecklistTable[];
  totals: Record<ItemStatus, number>;
  defectGroups: DefectGroup[];
  defectCount: number;
  notes: string[];
  /** PCI Apartment: the template's COMMON AREAS notes, printed under their own sub-heading after the Notes. */
  commonAreaNotes: string[];
  /** The same notes by the section that wrote them (Summary, Site & Facilities), for the reviewer portal's one-section view. */
  notesBySection: Record<string, string[]>;
  previous: AttachedList;
  clientConcerns: AttachedList;
  /** Sections that were submitted but not yet approved, so they are not printed. */
  waitingSections: string[];
  /** The section keys of the Previous Defects / Client Concerns lists, when present. */
  attachedKeys: { previous?: string; client?: string };
  /** Previous stage details loaded into Previous Defects: printed as "Items identified at previous inspection" (previousStage/logic.ts). */
  previousItems?: PrintedPrevious;
  /** The client's points loaded into Client List of Issues: printed as "Client Queries", each with its bold status. */
  clientItems?: PrintedItem[];
}

export interface SectionInput {
  key: string;
  name: string;
  approved: boolean;
  /** The section's report text (what the reviewer portal shows). */
  reportText: string;
  /** The section's defect records, in the order its DEFECT lines number them. */
  damages: { type: string; location: string; direction: string; photos: string[]; item?: string; description?: string }[];
  /** Used only for photos: the photograph fields sit beside the text. */
  answers: AnswerTree | null;
  fields: TemplateField[];
  excludedPhotos?: string[];
}

// ───────────────────────── Reading a section's text ─────────────────────────

type Line =
  | { kind: "room"; text: string }
  | { kind: "item"; heading: string; status: ItemStatus; text: string }
  | { kind: "after"; text: string }
  | { kind: "note"; text: string }
  | { kind: "defect"; index: number; text: string }
  | { kind: "sectionNotes"; text: string }
  | { kind: "para"; text: string };

const ITEM = /^ITEM::(.+?)::(?:(ok|progress|defect|note|notcomplete|na)::)?([\s\S]*)$/;

export function parseLines(reportText: string): Line[] {
  return reportText.split(/\n{2,}|\n/).map((l) => l.trim()).filter(Boolean).map((l): Line => {
    if (l.startsWith(TAGS.room)) return { kind: "room", text: l.slice(TAGS.room.length) };
    const item = ITEM.exec(l);
    if (item) return { kind: "item", heading: item[1]!, status: (item[2] as ItemStatus | undefined) ?? "ok", text: item[3]!.trim() };
    if (l.startsWith(TAGS.note)) return { kind: "note", text: l.slice(TAGS.note.length) };
    if (l.startsWith(TAGS.after)) return { kind: "after", text: l.slice(TAGS.after.length).trim() };
    if (l.startsWith(TAGS.sectionNotes)) return { kind: "sectionNotes", text: l.slice(TAGS.sectionNotes.length).trim() };
    const d = /^DEFECT::(\d+)::([\s\S]*)$/.exec(l);
    if (d) return { kind: "defect", index: Number(d[1]), text: d[2]!.trim() };
    return { kind: "para", text: l };
  });
}

const paragraphs = (lines: Line[]) => lines.filter((l): l is Extract<Line, { kind: "para" }> => l.kind === "para").map((l) => l.text);
const emptyCounts = (): Record<ItemStatus, number> => ({ ok: 0, progress: 0, defect: 0, note: 0, notcomplete: 0, na: 0 });

// ───────────────────────── Defects ─────────────────────────

type CodeLibrary = { codes: Record<string, { section: string; title: string; text: string[] }> };
const LIB = library as unknown as CodeLibrary;

/** "2.04, 3.01 and 12.2" -> the numbered references the library knows about. */
export function referencedCodes(text: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/\b(\d{1,2})\.(\d{1,2})\b/g)) {
    const code = `${m[1]}.${m[2]!.padStart(2, "0")}`;
    if (LIB.codes[code]) found.add(code);
  }
  return [...found];
}

/** The defect's sentence, and the Severity / Category / Construction code the wording appended to it. */
export function splitDefect(text: string): { sentence: string; severity: string; category: string; code: string } {
  let rest = text;
  const grab = (label: string): string => {
    const i = rest.lastIndexOf(` ${label}: `);
    if (i === -1) return "";
    const value = rest.slice(i + label.length + 3).trim().replace(/\.$/, "");
    rest = rest.slice(0, i);
    return value;
  };
  const code = grab("Construction code");
  const category = grab("Category");
  const severity = grab("Severity");
  return { sentence: rest.trim(), severity, category, code };
}

function codeTitle(code: string): string {
  const known = referencedCodes(code);
  return known.length ? known.map((c) => `${c} ${LIB.codes[c]!.title}`).join("; ") : code;
}

// ───────────────────────── Stage / Status on Job Information (PCI) ─────────────────────────

function pciStatus(jobInfo: AnswerTree | null): string {
  const raw = jobInfo ? asString(jobInfo.stageOptionPci) : "";
  if (/^practical_completion/.test(raw)) return "Practical Completion — appliances not yet installed";
  if (/^handover/.test(raw)) return "Handover — appliances installed or some installed";
  if (/^off_the_plan/.test(raw)) return "Off the Plan Handover — appliances are installed";
  if (/^defects_liability/.test(raw)) return "Defects Liability — after handover and now occupied";
  return raw.startsWith("__other__:") ? raw.slice(10) : raw.replace(/_/g, " ");
}

/**
 * The PCI template's progress line, "Progress of the works to date is approaching practical completion / handover / defects liability.",
 * with the phrase for the Stage chosen on Job Information; after handover (Defects Liability) the works are within that period. Any other
 * answer keeps the template's line as it is.
 */
export function pciProgress(status: string): string {
  if (/^defects liability/i.test(status)) return "The works are within the defects liability period.";
  const phrase = /^practical completion/i.test(status) ? "practical completion" : /^(off the plan )?handover/i.test(status) ? "handover" : "";
  return phrase ? `Progress of the works to date is approaching ${phrase}.` : STAGES.pci.progress;
}

/**
 * The order of the PCI report's defect headings: the checklist's order, with the template's places that have no checklist heading of
 * their own where they belong in it (Porch after Windows and Doors, Driveway & Paving after Garage, the rooms after Internal in the order
 * of the Rooms checklist, Manhole … after Other). General is always last. A heading not listed stays after the one printed before it.
 */
const PCI_TOPIC_ORDER = [
  "site and facilities", "roof", "walls", "windows and doors", "flyscreens and car bay", "basement", "porch", "garage", "driveway and paving", "balconies", "site", "common areas",
  "internal", "front door", "hallway and entry", "kitchen and pantry", "living family", "lounge", "theatre room", "bedroom 1 and ensuite", "bedroom 2", "bedroom 3",
  "bedroom 4", "study", "stairs and stairwell", "bathroom", "powder room", "laundry", "finishes", "utilities services", "other", "manhole roof cavity insulation",
];
export function pciTopicOrder(topics: string[]): string[] {
  let last = -1;
  const ranked = topics.map((t, i) => {
    const k = placeKey(t);
    if (k === "general") return { t, i, rank: Infinity };
    const at = PCI_TOPIC_ORDER.indexOf(k);
    last = at === -1 ? last + 0.001 : at;
    return { t, i, rank: last };
  });
  return ranked.sort((x, y) => x.rank - y.rank || x.i - y.i).map((x) => x.t);
}

/**
 * The defect topics that are one place on the report: the checklist's own heading and the PCI template's name for the same place
 * ("Garage" and "Garage / Carport", "Balconies" and "Alfresco / Balcony"). Defects of one place print under one heading -- the first
 * one used, which is the checklist's.
 */
const PLACE_ALIASES: Record<string, string> = {
  "garage carport": "garage", "alfresco balcony": "balconies", "balconies private terrace": "balconies", "windows and doors": "windows and doors",
};
const placeKey = (topic: string) => { const k = norm(topic); return PLACE_ALIASES[k] ?? k; };

function pciAppliances(status: string): string {
  if (/^practical completion/i.test(status)) return "Appliances such as the oven, cook top, rangehood, dishwasher and hot water service are not yet installed due to concerns about theft of appliances.";
  if (/^handover/i.test(status)) return "Appliances are installed, except for oven, cook top, rangehood, dishwasher and hot water service.";
  if (/^off the plan/i.test(status)) return "Appliances are installed.";
  return "";
}

/**
 * How many defects a checklist row answered "Defect" raised. A row made from two checks (the Roof covering and Roof gutters rows) says
 * "… is defective." once for each check found defective, and raised a defect for each; every other defect row raised one.
 */
export function rowDefects(text: string): number {
  return Math.max(1, (text.match(/\bis defective\b/gi) ?? []).length);
}

const tableTitle = (name: string) => (name.split(":").pop() ?? name).trim().toUpperCase();

/** A sub-heading as the report prints it: without the form's instructions to the inspector ("— use a digital level …", "— check with the office …?"). */
function cleanGroup(heading: string): string {
  const at = heading.indexOf(" — ");
  return at !== -1 && /\?|use a digital level|check/i.test(heading.slice(at)) ? heading.slice(0, at) : heading;
}
const norm = (s: string) => s.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]+/g, " ").trim();

// ───────────────────────── The whole report ─────────────────────────

/**
 * Job Information's "Comments" ("Anything to flag about this job", asked up to the Frame stage): printed with the report's Notes. `saved` is
 * the section's own values: the inspector's, until a reviewer types over them (blank included). The inspector's comments do not print when
 * the form no longer asks for them (the stage was changed after they were typed).
 */
export function jobInfoComments(answers: AnswerTree | null | undefined, saved: Record<string, unknown> | null | undefined, form?: TemplateField[]): string {
  const inspectors = asString(answers?.comments).trim();
  const kept = typeof saved?.comments === "string" ? saved.comments.trim() : inspectors;
  const asked = form?.find((f) => f.key === "comments");
  return kept === inspectors && answers && asked && !isGateSatisfied(asked, answers) ? "" : kept;
}

export function buildConstructionReport(sections: SectionInput[], jobInfo: AnswerTree | null, opts: { apartment?: boolean; /** Job Information's comments (jobInfoComments). */ comments?: string } = {}): ConstructionReportModel | null {
  const stage = stageOfSectionKeys(sections.map((s) => s.key));
  if (!stage) return null;
  const meta = STAGES[stage];
  const rank = (k: string) => { const i = SECTION_ORDER.indexOf(k); return i === -1 ? 9999 : i; };
  const approved = sections.filter((s) => s.approved).map((s, i) => ({ s, i })).sort((x, y) => rank(x.s.key) - rank(y.s.key) || x.i - y.i).map((x) => x.s);
  const waitingSections = sections.filter((s) => !s.approved && (s.answers || s.reportText)).map((s) => s.name);

  const status = stage === "pci" ? pciStatus(jobInfo) : "";
  const stageLabel = stage === "pci" && status ? status.split(" — ")[0]! : meta.label;

  let description: string[] = [];
  let streetPhotos: string[] = [];
  let otherPhotos: string[] = [];
  const tables: ChecklistTable[] = [];
  let summaryLines: string[] = [];
  const siteNotes: string[] = [];
  const notesBySection: Record<string, string[]> = {};
  const attachedKeys: ConstructionReportModel["attachedKeys"] = {};
  const noList = (): AttachedList => ({ attached: false, text: "", photos: [] });
  let previous = noList();
  let clientConcerns = noList();
  let previousItems: PrintedPrevious | undefined;
  let clientItems: PrintedItem[] | undefined;

  interface Raised { key: string; sub: string; text: string; photos: string[]; fromId?: string; heading: string; description: string; item: string; area: "EXTERNAL" | "INTERNAL" }
  const raised: Raised[] = [];
  /** Checklist rows that say "refer defects", per section, to be tied to their defects once those are numbered. */
  const pending: { item: ChecklistItem; raisedIndexes: number[] }[] = [];
  let itemSeq = 0;

  for (const s of approved) {
    const lines = parseLines(s.reportText);
    const kind = kindOfKey(s.key);
    const excluded = s.excludedPhotos ?? [];
    const a = s.answers;

    // The defects this section records, each paired with its own photos.
    const firstRaised = raised.length;
    // The names of this section's checklist items, as the template's rows give them (not what an inspector typed for an "Other" row).
    const rowNames = new Set<string>([...lines.flatMap((l) => (l.kind === "item" ? [l.heading] : [])), ...headingMap(s.fields).values(), ...s.fields.map((f) => headingOf(f.label)), ...s.fields.map((f) => defectItemName(headingOf(f.label)))]);
    for (const l of lines) {
      if (l.kind !== "defect") continue;
      const dmg = s.damages[l.index];
      const where = (dmg?.location ?? "").trim();
      const item = (dmg?.item ?? "").trim();
      raised.push({
        key: s.key, sub: dmg?.type || "General", area: dmg?.direction === "EXTERNAL" ? "EXTERNAL" : "INTERNAL", text: l.text, photos: (dmg?.photos ?? []).filter((u) => !excluded.includes(u)),
        heading: where || item, description: (dmg?.description ?? "").trim() || splitDefect(l.text).sentence, item: rowNames.has(item) ? item : "",
      });
    }

    if (kind === "description") {
      description = paragraphs(lines);
      if (stage === "pci" && status) description = description.map((p) => (p === meta.progress ? pciProgress(status) : p));
      streetPhotos = a ? photosIn(a.streetPhotos, excluded) : [];
      otherPhotos = a ? [...photosIn(a.elevationPhotos, excluded), ...photosIn(a.neighbourPhotos, excluded)] : [];
    } else if (kind === "site" || kind === "stage") {
      const groups: ChecklistGroup[] = [];
      let current: ChecklistGroup | null = null;
      let inDefects = false;
      let defectsTaken = 0;
      const sectionRaised = raised.length - firstRaised;
      // Defect rows still to come, so a row never takes a defect that belongs to a row after it.
      let defectRowsLeft = 0;
      const sectionNotes = lines.filter((l) => l.kind === "sectionNotes").map((l) => l.text).join(" ");
      { let inD = false; for (const l of lines) { if (l.kind === "room") inD = l.text === "Defects"; else if (!inD && l.kind === "item" && l.status === "defect") defectRowsLeft++; } }
      for (const l of lines) {
        if (l.kind === "room") {
          inDefects = l.text === "Defects";
          if (!inDefects) { current = { heading: l.text, items: [] }; groups.push(current); }
          continue;
        }
        if (l.kind === "note") { siteNotes.push(l.text); (notesBySection[s.key] ??= []).push(l.text); continue; }
        if (l.kind === "after") { const last = current?.items[current.items.length - 1]; if (!inDefects && last && l.text) last.after = l.text; continue; }
        if (inDefects || l.kind !== "item") continue;
        if (!current) { current = { items: [] }; groups.push(current); }
        const item: ChecklistItem = { id: `item-${++itemSeq}`, heading: l.heading, status: l.status, text: l.text };
        current.items.push(item);
        if (l.status === "defect") {
          // The section's defects are recorded in the order of its rows: each defect row raised one, except a row made from two checks
          // (Roof covering, Roof gutters), which raised one for each check it found defective.
          const want = rowDefects(l.text);
          defectRowsLeft--;
          const take = Math.max(0, Math.min(want, sectionRaised - defectsTaken - defectRowsLeft));
          pending.push({ item, raisedIndexes: Array.from({ length: take }, (_, k) => firstRaised + defectsTaken + k) });
          defectsTaken += take;
        }
      }
      const title = tableTitle(s.name);
      const kept = groups.filter((g) => g.items.length > 0).map((g) => {
        const heading = g.heading ? cleanGroup(g.heading) : undefined;
        // A sub-heading that only repeats the table's own title says nothing.
        const shown = heading && norm(heading) !== norm(title) ? heading : undefined;
        // The template's disclaimer under the SERVICES rows (the services group, or a SERVICES table of its own).
        const services = SERVICES_DISCLAIMER_STAGES.includes(stage) && /\bservices\b/.test(norm(heading ?? title));
        return { ...g, heading: shown, ...(services ? { closing: SERVICES_DISCLAIMER } : {}) };
      });
      // Photographs the inspector took against a row ("Photos with measurements", "Photo showing the digital level").
      const photos: ChecklistTable["photos"] = [];
      if (a) {
        const headings = headingMap(s.fields);
        for (const f of s.fields) {
          if (f.type !== "photos") continue;
          const got = photosIn(a[f.key], excluded);
          if (!got.length) continue;
          // The section's own Photos: first, under the section's name.
          if (f.key === SECTION_PHOTOS) { photos.unshift({ heading: title, photos: got }); continue; }
          const rowHeading = headings.get(f.key.replace(/Photos$/, ""));
          photos.push({ heading: rowHeading ?? f.label.replace(/^Photos? (of|showing) /i, ""), photos: got });
        }
      }
      if (kept.length || photos.length || sectionNotes) {
        const counts = emptyCounts();
        for (const g of kept) for (const it of g.items) counts[it.status] += 1;
        const table: ChecklistTable = { sectionKey: s.key, title, groups: kept, counts, photos, ...(sectionNotes ? { sectionNotes } : {}) };
        if (stage === "pre_pour" && kind === "stage") {
          // The template's PRE POUR heading opens with this sentence: printed above the first of the Pre-pour checks.
          if (!tables.some((t) => t.intro === PRE_POUR_INTRO)) table.intro = PRE_POUR_INTRO;
          // ... and closes its four setbacks with the land surveying note (not when the setbacks are not there or not applicable).
          if (kept.some((g) => g.items.some((it) => /setback/i.test(it.heading) && it.status !== "na"))) table.footnote = SETBACK_NOTE;
        }
        if (stage === "slab_frame") {
          // The Slab Down & Frame template: the sentence under the SLAB heading, above the first slab checks; the land surveying note
          // after the setbacks; the services disclaimer after Services.
          if (s.key === "sf_measurements" || (s.key === "sf_quality" && !tables.some((t) => t.intro === SLAB_INTRO))) { table.intro = SLAB_INTRO; table.introUnderTitle = true; }
          const setbacks = kept.map((g, i) => (g.items.some((it) => /setback/i.test(it.heading) && it.status !== "na") ? i : -1)).filter((i) => i >= 0);
          if (s.key === "sf_measurements" && setbacks.length) kept[setbacks[setbacks.length - 1]!]!.closing = SETBACK_NOTE;
          if (s.key === "sf_services") table.closing = [SF_SERVICES_DISCLAIMER];
        }
        if (stage === "slab" && s.key === "sd_measurements") {
          // Slab Down: its template (the Slab Down part of "Slab Down & Frame") closes the setbacks with the land surveying note.
          const setbacks = kept.map((g, i) => (g.items.some((it) => /setback/i.test(it.heading) && it.status !== "na") ? i : -1)).filter((i) => i >= 0);
          if (setbacks.length) kept[setbacks[setbacks.length - 1]!]!.closing = SETBACK_NOTE;
        }
        if (stage === "pci" && opts.apartment) {
          // The PCI Apartment template's own sentences: the Owners Corporation note under ROOF, the disclaimer after the COMMON AREAS checks.
          if (s.key === "pci_roof" && kept.length) table.closing = [APARTMENT_ROOF_NOTE];
          if (kept.some((g) => g.heading && norm(g.heading) === "common areas")) table.closing = [...(table.closing ?? []), APARTMENT_COMMON_AREAS_NOTE];
        }
        tables.push(table);
      }
    } else if (kind === "summary") {
      summaryLines = paragraphs(lines);
      notesBySection[s.key] = [...summaryLines];
    } else if (kind === "previous" && printedPrevious(a)) {
      // Previous stage details were loaded: they replace the old list (an inspection without them prints as before).
      previousItems = printedPrevious(a)!;
      attachedKeys.previous = s.key;
    } else if (kind === "client" && printedClient(a)) {
      clientItems = printedClient(a)!;
      attachedKeys.client = s.key;
    } else if (kind === "client" || kind === "previous") {
      const text = paragraphs(lines);
      const entry: AttachedList = text.length
        ? { attached: true, text: text.slice(1).join(" "), photos: a ? photosIn(a[`${kind === "client" ? "clientList" : "previousDefects"}Photos`], excluded) : [] }
        : noList();
      if (kind === "client") { clientConcerns = entry; attachedKeys.client = s.key; } else { previous = entry; attachedKeys.previous = s.key; }
    }
  }

  // Defects: numbered in the order of the checklist, grouped under the topic they came from.
  const topicOrder: string[] = [];
  const shownAs = new Map<string, string>();
  for (const d of raised) {
    const sub = cleanGroup(d.sub);
    const k = placeKey(sub);
    if (!shownAs.has(k)) shownAs.set(k, sub);
    d.sub = shownAs.get(k)!;
    if (!topicOrder.includes(d.sub)) topicOrder.push(d.sub);
  }
  if (stage === "pci") topicOrder.splice(0, topicOrder.length, ...pciTopicOrder(topicOrder));
  // Lock-up & Fixing: the template sorts the defects under EXTERNAL, then INTERNAL; under each, the checklist's sub-headings in order,
  // and the general Defects list last. A heading with no defects is not printed.
  const lockFix = stage === "lock_fix";
  const placed: { topic: string; area?: "EXTERNAL" | "INTERNAL" }[] = lockFix
    ? (["EXTERNAL", "INTERNAL"] as const).flatMap((area) => {
      const here = topicOrder.filter((t) => raised.some((d) => d.sub === t && d.area === area));
      return [...here.filter((t) => t !== "General"), ...here.filter((t) => t === "General")].map((topic) => ({ topic, area }));
    })
    : topicOrder.map((topic) => ({ topic }));
  const defectGroups: DefectGroup[] = [];
  const numberOf = new Map<number, number>();
  let n = 0;
  for (const { topic, area } of placed) {
    const group: DefectGroup = { heading: topic, defects: [], ...(area ? { area } : {}) };
    raised.forEach((d, i) => {
      if (d.sub !== topic || (area && d.area !== area)) return;
      n += 1;
      numberOf.set(i, n);
      const parts = splitDefect(d.text);
      group.defects.push({ no: n, text: parts.sentence, heading: d.heading, description: d.description, item: d.item, severity: parts.severity, category: parts.category, code: parts.code, codeTitle: parts.code ? codeTitle(parts.code) : "", photos: d.photos, sectionKey: d.key });
    });
    defectGroups.push(group);
  }
  for (const p of pending) {
    const nos = p.raisedIndexes.map((i) => numberOf.get(i)).filter((x): x is number => x !== undefined);
    p.item.defectNo = nos.length ? Math.min(...nos) : undefined;
    p.item.defectCount = nos.length;
  }

  const totals = emptyCounts();
  for (const t of tables) for (const k of ITEM_STATUSES) totals[k] += t.counts[k];

  // Notes: the section's own notes, the PCI appliances note for the chosen Stage / Status, then what Site & Facilities added.
  const notes = [...summaryLines];
  const appliances = stage === "pci" ? pciAppliances(status) : "";
  if (appliances) notes.splice(Math.min(1, notes.length), 0, appliances);
  notes.push(...siteNotes);
  // Each line typed is its own sentence, unless a comma or colon leads into the next.
  const comments = (opts.comments ?? "").split(/\s*\n\s*/).filter((l) => l.trim()).reduce((said, line) => (!said ? cap(line.trim()) : /[,;:]$/.test(said) ? `${said} ${line.trim()}` : `${sentence(said)} ${cap(line.trim())}`), "");
  if (comments) notes.push(sentence(comments));
  const printedNotes = uniqueNotes(notes);

  return {
    stage, stageLabel, coverTitle: coverTitleOf(stage), purpose: PURPOSE, general: GENERAL, description, streetPhotos, otherPhotos, tables, totals,
    defectGroups, defectCount: n, notes: printedNotes, commonAreaNotes: stage === "pci" && opts.apartment ? [...APARTMENT_COMMON_AREA_NOTES] : [], notesBySection, previous, clientConcerns, waitingSections, attachedKeys,
    ...(previousItems ? { previousItems } : {}), ...(clientItems ? { clientItems } : {}),
  };
}
