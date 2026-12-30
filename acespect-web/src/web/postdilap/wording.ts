import type { FormSection } from "../mockData";
import type { InspectionOriginal } from "../postDilapApi";
import type { BaselineMeta, BaselineParagraph, BaselinePhoto, BaselineSection, NewObservation, ParagraphAnswer, ParagraphStatus, PostDilapAnswers, PreExisting } from "../postDilapTypes";
import { article, capitalize, LOCATION_STARTS_WITH_PREPOSITION_RE, lower, stripKeepMarks, typedCase, typedPhrase, withThe } from "../wording/shared";

/**
 * Post-dilapidation report wording, as Houspect's three office templates set it out (ACESPECT Post Dilapidation Office Template Nov 2026,
 * its Public Assets version and its version for the 3RD inspection), and as the office fills them in:
 *
 *   "The initial observations in Houspect Report dated …, are provided followed by the latest inspection updates in bold. All new
 *    photographs have been provided. New observations are included at the relevant sections in the report."
 *   Admin: "Copy defects from previous report(s), delete the photographs and their numbers and include the inspector's updates in bold
 *    with new photo numbers and photos." Wording for updates: "No visible significant change", "No visible significant change except for
 *    one item", "… except for two items" (digits from 10).
 *
 * So each original paragraph prints word for word, without its photo numbers, followed by the update in bold and the new photo numbers. A
 * new item is a bold sentence of its own ("At the south end there are dents to the cladding."). What was in the way is part of the
 * section's first update ("No visible significant change. Sections were obscured by stored goods."). At the 3rd inspection the 2nd one's
 * update stands in italics between the two, and each update starts with the date of its inspection.
 *
 * The inspector only picked answers on the phone; this module writes the sentences, and the reviewer can reword any of them. Kept free of
 * React so the review page, the report and the tests use the same sentences.
 */

/** The original section the answers belong to: `pd_<id>` → id. */
export const POST_DILAP_PREFIX = "pd_";
export const isPostDilapKey = (key: string | undefined) => !!key && key.startsWith(POST_DILAP_PREFIX);
export const baselineIdOf = (key: string) => key.slice(POST_DILAP_PREFIX.length);
/** The original's Description and Overview, answered like a section with one paragraph. */
export const DESCRIPTION_ID = "description";

export const STATUS_LABEL: Record<ParagraphStatus, string> = {
  no_change: "No visible significant change",
  changed: "Changed",
  repaired: "Repaired",
  removed: "Removed",
  not_accessible: "Not accessible",
  inspected_now: "Inspected now",
};

export const PRE_EXISTING_LABEL: Record<PreExisting, string> = { no: "No", yes: "Yes", unsure: "Unsure" };

const sentence = (s: string | undefined) => {
  const t = (s ?? "").trim().replace(/\s+/g, " ");
  if (!t) return "";
  const first = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
};
const join = (...parts: (string | undefined)[]) => parts.map((p) => (p ?? "").trim()).filter(Boolean).join(" ");
/** Typed words put inside a sentence: lower case but for names and places, without the full stop they were ended with. */
const inside = (typed: string | undefined) => stripKeepMarks(lower(typedCase(typedPhrase(typed ?? ""))));

/**
 * The original wording with its photographs' numbers taken out, as the template asks ("delete the photographs and their numbers"):
 * "… Please refer to Photographs 0353, 0355 and 0356." → "… Please refer to Photographs."
 */
export function withoutPhotoNumbers(text: string): string {
  return text
    .replace(/((?:Please )?refer to Photo(?:graph)?s?)[\s.:]*(?:\d[\d\s,&\u2013-]*(?:(?:to|and)\s+\d[\d\s,&\u2013-]*)*)+\.?/gi, "$1.")
    .replace(/\s+\./g, ".")
    .trim();
}

/** ... and without the whole reference, which says nothing once its numbers are gone. The office's own second reports leave it out. */
export function withoutPhotoReferences(text: string): string {
  return withoutPhotoNumbers(text)
    .replace(/\s*\(\s*(?:please )?refer to Photo(?:graph)?s?[\s.]*\)/gi, "")
    .replace(/([,;]?)\s*\bPlease refer to Photo(?:graph)?s?\s*(?:\.|$)/gi, (_all, comma: string) => (comma ? "." : ""))
    // The Public Assets template writes it without "Please": then only a sentence of its own is one.
    .replace(/(^|[.!?:])\s*Refer to Photo(?:graph)?s?\s*(?:\.|$)/g, "$1")
    .trim();
}

/** Public Assets: where a survey starts and which way it goes. Printed as it is, above the first heading of its part. */
export const SURVEY_WALK = /^(?:The following observations (?:commenced|proceeded)|The road \/ lane runs)\b/i;

/** "The most significant items are:": a sentence that only introduces the items under it. */
const INTRODUCTION = /(^|[.!?]["”)]?\s+)([A-Z][^.!?]*\b(?:items?|defects?|cracks?|damages?|observations?|following|follows)\b[^.!?]*:)$/;
/** A paragraph's own words, and the introduction it ends with: an update is about the words, and the introduction belongs right above its items. */
export function introductionOf(text: string): { words: string; introduces: string } {
  const m = INTRODUCTION.exec(text);
  return m ? { words: text.slice(0, m.index + m[1]!.length).trim(), introduces: m[2]! } : { words: text, introduces: "" };
}

/** "one", "two" … "nine", then digits (the template: "If more than 9 items, use digits ie. 10, 11, 12"). */
export const countWord = (n: number) => (n >= 1 && n <= 9 ? ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][n - 1]! : String(n));

/** The template's update wording: "No visible significant change except for two items." */
export const exceptForItems = (n: number) => `No visible significant change except for ${countWord(n)} item${n === 1 ? "" : "s"}.`;

/** What prints for a paragraph the inspector gave no answer for: the reviewer sees it before the report goes out. */
const NOT_RECORDED = "Not recorded at this inspection.";

// A note that already says what the answer says is not introduced with the answer a second time ("Removed. The shed has been removed.").
const SAYS_REPAIRED = /\brepair/i;
const SAYS_REMOVED = /\b(?:removed|demolished|dismantled|taken (?:down|away|out)|no longer|gone)\b/i;
const SAYS_NOT_INSPECTED = /\bnot (?:be )?(?:inspected|accessed|accessible|viewed|seen)\b|\bno access\b|\binaccessible\b|\bprevented access\b/i;

/** The update for one original paragraph, before any reviewer rewording. `exceptFor`: the changed items its "no change" leaves out. */
export function generatedNow(a: ParagraphAnswer | undefined, exceptFor = 0): string {
  const note = sentence(a?.note);
  switch (a?.status) {
    case "no_change":
      return join(exceptFor ? exceptForItems(exceptFor) : "No visible significant change.", note);
    case "changed":
      return note || "Changed since the previous inspection.";
    case "repaired":
      return SAYS_REPAIRED.test(note) ? note : join("Repaired.", note);
    case "removed":
      return SAYS_REMOVED.test(note) ? note : join("Removed.", note);
    case "not_accessible":
      return SAYS_NOT_INSPECTED.test(note) ? note : join("Not accessible at the time of this inspection.", note);
    case "inspected_now":
      return note || "Inspected at this inspection.";
    default:
      return NOT_RECORDED;
  }
}

export const nowText = (a: ParagraphAnswer | undefined, exceptFor = 0) => (a?.wording?.trim() ? a.wording.trim() : generatedNow(a, exceptFor));

// ---------------------------------------------------------------- New items ----------------------------------------

/** What the answer to "Visible in the original photos?" adds. "No" adds nothing: a new item is what the report takes it for. */
const PRE_EXISTING_SENTENCE: Record<PreExisting, string> = {
  no: "",
  yes: "This appears to be visible in the photographs of the previous report.",
  unsure: "It could not be determined from the photographs of the previous report whether this was present at the previous inspection.",
};

const amount = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
const size = (n: number | undefined) => (n === undefined || !Number.isFinite(n) || n <= 0 ? "" : n >= 1000 ? amount(+(n / 1000).toFixed(2), "metre") : amount(+n.toFixed(1), "millimetre"));

/** The phone's list of new items, as a sentence says them. */
const ITEM_PHRASE: Record<string, string> = {
  "crack": "a crack",
  "chip / spall": "a chip or spall",
  "damage": "damage",
  "stain / water mark": "a stain or water mark",
  "movement / gap": "movement or a gap",
};
const SAYS_IS = /\b(?:is|are|was|were|has|have)\b/i;
const HAS_ARTICLE = /^(?:an?|the|some|several|many|numerous|multiple|various|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/i;
/** Things that are not counted: "there is cracking", "there is water damage". */
const NOT_COUNTED = /(?:damage|corrosion|mou?ld|moisture|damp|dampness|efflorescence|movement|displacement|subsidence|settlement|deterioration|erosion|condensation|leakage|litter|debris|rubbish|rust|rot|decay|wear|tear|moss|vegetation|water|gas|paint|render|mortar|grout)$/i;
const COUNTED_ING = /(?:opening|railing|ceiling|awning|fitting|building|covering)$/i;
/** The thing itself in a typed phrase: "loose bricks" of "loose bricks to the parapet", "new paving" of "new paving constructed of concrete". */
const headOf = (phrase: string) =>
  phrase.split(/,|\s(?:to|in|into|on|at|of|between|near|along|with|without|from|around|under|over|above|below|behind|inside|outside|across|through|due|where|that|which|and|or)\s/i)[0]!.trim()
    .replace(/\s+(?:[a-z]+ed|broken|built|made|bent|torn|worn)$/i, "")
    .replace(/(\w*[^\Wsui]s)\s+[a-z]+ing$/i, "$1");
const isPlural = (phrase: string) => /s$/i.test(headOf(phrase)) && !/(?:ss|us|is|\bgas)$/i.test(headOf(phrase));

/** "there are dents", "there is cracking", "there is a broken vent cover". */
function thereIs(phrase: string): string {
  const head = headOf(phrase);
  const bare = HAS_ARTICLE.test(phrase) || isPlural(phrase) || NOT_COUNTED.test(head) || (/ing$/i.test(head) && !COUNTED_ING.test(head));
  return `there ${isPlural(phrase) ? "are" : "is"} ${bare ? "" : `${article(phrase)} `}${phrase}`;
}

/** "At the south end" / "Above the front window" / "" when no place was given. */
function atPlace(location: string | undefined): string {
  const where = inside(location);
  if (!where) return "";
  return LOCATION_STARTS_WITH_PREPOSITION_RE.test(where) ? capitalize(where) : `At ${withThe(where)}`;
}

/** A new item as the office words it: "At the south end there are dents to the cladding." */
export function generatedObservation(o: NewObservation): string {
  const place = atPlace(o.location);
  const element = inside(o.element);
  const typed = inside((o.defectType ?? "").replace(/^__other__:/, ""));
  const dims = [size(o.widthMm) && `${size(o.widthMm)} wide`, size(o.lengthMm) && `${size(o.lengthMm)} long`].filter(Boolean).join(" and ");
  let said: string;
  let measured = "";
  if (typed === "missing" || SAYS_IS.test(typed)) {
    // "the vent cover is broken", "the downpipe is missing": the measurements stand on their own.
    const what = element ? withThe(element) : "an item";
    said = typed === "missing" ? `${what} ${isPlural(what) ? "are" : "is"} missing`
      : /^(?:is|are|was|were|has|have)\b/i.test(typed) ? `${what} ${typed}`
      : HAS_ARTICLE.test(typed) || /^there\b/i.test(typed) ? typed : `the ${typed}`;
    measured = dims ? `It is approximately ${dims}.` : "";
  } else {
    const phrase = ITEM_PHRASE[typed];
    // The element, unless the place or the typed words name it already ("at the southwest corner downpipe there are dents").
    const named = `${place} ${typed}`.toLowerCase();
    const to = element && !named.includes(element.toLowerCase()) ? ` to ${withThe(element)}` : "";
    said = `${phrase ? `there is ${phrase}` : typed ? thereIs(typed) : "there is a new item"}${to}${dims ? ` approximately ${dims}` : ""}`;
  }
  return join(sentence(join(place, said)), measured, sentence(o.notes), o.preExisting ? PRE_EXISTING_SENTENCE[o.preExisting] : "");
}

export const observationText = (o: NewObservation) => (o.wording?.trim() ? o.wording.trim() : generatedObservation(o));

/** "Sections were obscured by stored goods." -- the original reports' own phrase. */
export function generatedObscured(a: PostDilapAnswers | undefined): string {
  const by = inside((a?.obscuredBy ?? "").replace(/^\s*sections?\s+(?:were\s+|was\s+|are\s+)?obscured\s+by\s+/i, ""));
  return by ? sentence(`Sections were obscured by ${by}`) : "";
}
export const obscuredText = (a: PostDilapAnswers | undefined) => (a?.introWording?.trim() ? a.introWording.trim() : generatedObscured(a));

// ---------------------------------------------------------------- One section ----------------------------------------

/** One printed paragraph: the original (without photo numbers), the 2nd inspection's update (3rd inspection only) and the bold update. */
export interface ParagraphBlock {
  paragraph: BaselineParagraph;
  original: string;
  /** The end of the original that introduces the items under it ("The most significant items are:"): it prints after the updates. */
  introduces: string;
  /** The 2nd inspection's update, printed in italics ("" unless the original is itself a post-dilapidation report). */
  prior: string;
  answer: ParagraphAnswer | undefined;
  /** The sentence the report uses when the reviewer has not reworded it. */
  generated: string;
  /** What this inspection says about it; "" when there is nothing to say (no answer yet, or a line that is only printed). */
  update: string;
  /** The bold text that prints: the update, or a note that there is no answer. */
  now: string;
  newPhotos: string[];
  /** The original photos printed for comparison (only with the "show the original photo" switch on). */
  originalPhotos: BaselinePhoto[];
}

export interface SectionModel {
  section: BaselineSection;
  /** What was in the way, as the inspector left it ("" = nothing now); undefined without answers. */
  obscuredBy: string | undefined;
  /** "Sections were obscured by …", when there is no update it can be part of. */
  obscured: string;
  sectionPhotos: string[];
  paragraphs: ParagraphBlock[];
  /** `originalPhotos`: the original section's photos printed for comparison (the switch is on by default for a new observation). */
  observations: { observation: NewObservation; text: string; photos: string[]; originalPhotos: BaselinePhoto[] }[];
  /** Every new photo of the section, in print order: the section's "Please refer to Photographs X to Y." covers them all. */
  allPhotos: string[];
}

/**
 * The items a section's one general "No visible significant change" has to leave out: the new observations, and what the original
 * described and is no longer so (changed, removed). A repaired item is not counted, and neither is one the previous photos already show.
 */
const changedItems = (section: BaselineSection, a: PostDilapAnswers | undefined): number =>
  section.paragraphs.filter((p) => p.kind === "item" && /^(?:changed|removed)$/.test(a?.paragraphs?.[p.id]?.status ?? "")).length +
  (a?.newObservations ?? []).filter((o) => o.preExisting !== "yes").length;

/** `third`: the original is itself a post-dilapidation report (that template's example keeps "Please refer to Photographs."). */
export function sectionModel(section: BaselineSection, answers: PostDilapAnswers | undefined, opts: { excluded?: Set<string>; third?: boolean } = {}): SectionModel {
  const keep = (urls: string[] | undefined) => (urls ?? []).filter((u) => !opts.excluded?.has(u.split("?")[0]!));
  const parts = (p: BaselineParagraph) => {
    const text = opts.third ? withoutPhotoNumbers(p.text) : withoutPhotoReferences(p.text);
    return p.kind === "info" || section.id === DESCRIPTION_ID ? { words: text, introduces: "" } : introductionOf(text);
  };
  // Only where one paragraph speaks for all the items: the section's one general paragraph, or the one that introduces them. With several,
  // "except for one item" would not say which of them it is about.
  const general = section.paragraphs.filter((p) => p.kind === "overview");
  const introducing = general.filter((p) => parts(p).introduces);
  const speaks = general.length === 1 ? general[0] : introducing.length === 1 ? introducing[0] : undefined;
  const exceptFor = speaks ? changedItems(section, answers) : 0;
  const asked = section.paragraphs.filter((p) => p.kind !== "info");
  const obscured = obscuredText(answers);
  const paragraphs = section.paragraphs.map((p): ParagraphBlock => {
    const a = answers?.paragraphs?.[p.id];
    const reworded = a?.wording?.trim();
    const { words, introduces } = parts(p);
    const generated = p.kind === "info" ? "" : generatedNow(a, p === speaks ? exceptFor : 0);
    // The description of the property says nothing when nothing changed.
    const said = reworded || (section.id === DESCRIPTION_ID && a?.status === "no_change" ? sentence(a.note) : generated);
    const answered = p.kind !== "info" && !!(a?.status || reworded);
    const inTheWay = p === asked[0] && !said.includes(obscured) ? obscured : "";
    const update = join(answered ? said : "", inTheWay);
    return {
      paragraph: p, original: words, introduces, prior: withoutPhotoReferences(p.priorUpdate ?? ""), answer: a, generated, update,
      now: answered || p.kind === "info" ? update : join(NOT_RECORDED, inTheWay),
      newPhotos: keep(a?.photos), originalPhotos: a?.showOriginal ? p.photos : [],
    };
  });
  const observations = (answers?.newObservations ?? []).map((o) => ({
    observation: o,
    text: observationText(o),
    photos: keep(o.photos),
    originalPhotos: o.showOriginal !== false ? section.photos.slice(0, 4) : [],
  }));
  const sectionPhotos = keep(answers?.sectionPhotos);
  return {
    section,
    obscuredBy: answers?.obscuredBy?.trim(),
    obscured: asked.length ? "" : obscured,
    sectionPhotos,
    paragraphs,
    observations,
    allPhotos: [...sectionPhotos, ...paragraphs.flatMap((b) => b.newPhotos), ...observations.flatMap((o) => o.photos)],
  };
}

/** Nothing to answer and no photos: only lines the office set to "Only printed". The phone does not list such a section. */
export const onlyPrinted = (s: BaselineSection): boolean =>
  s.paragraphs.length > 0 && s.photos.length === 0 && s.paragraphs.every((p) => p.kind === "info" && p.photos.length === 0);

/** The previous report's NOTES: an opinion is given on them like on every other section; they print under the one NOTES heading at the end. */
export const isNotes = (s: Pick<BaselineSection, "group">): boolean => /^NOTES?$/i.test(s.group ?? "");

/** An original section in a list of sections: "Kitchen (Ground Floor)". */
export const originalSectionName = (s: Pick<BaselineSection, "group" | "title" | "level">): string =>
  isNotes(s) ? "Notes of the previous report" : s.level ? `${s.title} (${s.level})` : s.title;

/** A section with nothing in it prints nothing, not even its heading. */
export const saysSomething = (m: SectionModel): boolean => m.paragraphs.length + m.observations.length + m.allPhotos.length > 0 || !!m.obscured;

/** The section's report text as plain lines (saved as the section's reportText, so search and "has text" checks work). */
export function sectionReportText(m: SectionModel): string {
  const lines: string[] = [];
  if (m.obscured) lines.push(m.obscured);
  for (const b of m.paragraphs) lines.push(join(b.original, b.prior, b.now, b.introduces));
  for (const o of m.observations) lines.push(o.text);
  return lines.filter(Boolean).join("\n\n");
}

/** The original section a `pd_` key answers (the Description is shaped as a one-paragraph section). */
export function originalSectionFor(original: InspectionOriginal, key: string): BaselineSection | undefined {
  const id = baselineIdOf(key);
  if (id === DESCRIPTION_ID) {
    const text = original.meta.descriptionOverview?.trim();
    const prior = original.meta.descriptionPriorUpdate?.trim();
    return { id, group: "DESCRIPTION", title: "Description and Overview", notInspected: false, photos: [], pages: [], paragraphs: text || prior ? [{ id, text: text ?? "", ...(prior ? { priorUpdate: prior } : {}), kind: "overview", photoRefs: [], photos: [] }] : [] };
  }
  return original.sections.find((s) => s.id === id);
}

/** What one section of a post-dilapidation inspection prints, with `answers` in place of its saved ones (the reviewer's edits). */
export function modelFor(original: InspectionOriginal, s: Pick<FormSection, "id" | "key" | "answers" | "excludedPhotoUrls">, answers = (s.answers ?? undefined) as PostDilapAnswers | undefined): SectionModel | null {
  const section = originalSectionFor(original, s.key ?? s.id);
  if (!section) return null;
  return sectionModel(section, answers, { excluded: new Set((s.excludedPhotoUrls ?? []).map((u) => u.split("?")[0]!)), third: !!original.meta.firstReport });
}

/** An area the inspector added that the original did not have (a custom section): inside or outside? */
export const isInternalArea = (s: Pick<FormSection, "key" | "name">): boolean => /internal|room|kitchen|bath|bed|laundry|living|toilet|ensuite|hall|office|gym|stair|lounge|dining|study/i.test(`${s.key ?? ""} ${s.name ?? ""}`);

/** Everything the inspector has not answered, for the reviewer's "still to complete" note. */
export function unanswered(section: BaselineSection, a: PostDilapAnswers | undefined): string[] {
  const out: string[] = [];
  section.paragraphs.forEach((p, i) => {
    if (p.kind !== "info" && !a?.paragraphs?.[p.id]?.status) out.push(`Paragraph ${i + 1} has no answer`);
  });
  (a?.newObservations ?? []).forEach((o, i) => {
    if (!o.preExisting) out.push(`New observation ${i + 1}: "visible in the original photos?" not answered`);
  });
  return out;
}

// ---------------------------------------------------------------- Dates ----------------------------------------

/** "Friday, 14 June 2024" → "14 June 2024". */
export const shortDate = (text: string | null | undefined): string => (text ?? "").replace(/^[A-Za-z]+day,?\s+/, "").trim();

const STARTS_WITH_DATE = /^\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]+,?\s+\d{4}\b|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/;
/** "14 June 2024. No visible significant change." -- the 3rd-inspection template starts each update with the date of its inspection. */
export function dated(date: string | null | undefined, update: string): string {
  const day = shortDate(date);
  return !day || !update || STARTS_WITH_DATE.test(update) ? update : `${day}. ${update}`;
}

// ---------------------------------------------------------------- Front matter ----------------------------------------

type Original = Pick<InspectionOriginal, "originalJobNo" | "originalDateText"> & { meta: Pick<BaselineMeta, "scope" | "reportDateText" | "firstReport" | "siteImages"> };

/** Which of the three office templates the report follows. */
export interface TemplateVariant {
  /** "ACESPECT Post Dilapidation Public Assets_Office Template Nov 2026". */
  publicAssets: boolean;
  /** "ACESPECT Post Dilapidation_Office Template for 3RD inspection_Nov 2026": the original is itself a post-dilapidation report. */
  third: boolean;
}

export const templateVariant = (o: { meta: { firstReport?: unknown } }, propertyType: string | undefined): TemplateVariant => ({
  publicAssets: propertyType === "public_assets",
  third: !!o.meta.firstReport,
});

/** "Post Dilapidation Report" / "Post Dilapidation Report - Public Assets" -- the cover title. */
export const reportTitleFor = (v: TemplateVariant) => (v.publicAssets ? "Post Dilapidation Report - Public Assets" : "Post Dilapidation Report");

const reportName = (jobNo: string | null | undefined) => `Houspect Report${jobNo ? ` ${jobNo}` : ""}`;

/** "Houspect Report V250001 dated 6 August 2024", or "…, inspection date 30 July 2024": which of the two dates it is, is always said. */
function reportAndDate(jobNo: string | null | undefined, of: { report?: string | null; inspection?: string | null }, wanted: "report" | "inspection"): string {
  const report = shortDate(of.report);
  const inspection = shortDate(of.inspection);
  if (report && (wanted === "report" || !inspection)) return `${reportName(jobNo)} dated ${report}`;
  return `${reportName(jobNo)}${inspection ? `, inspection date ${inspection}` : ""}`;
}

/** The report this one is compared with: the template names it by the date of the report. Where only the inspection's is known, it says so. */
export const originalReportPhrase = (o: Original): string => reportAndDate(o.originalJobNo, { report: o.meta.reportDateText, inspection: o.originalDateText }, "report");

/** "(May 2024)", as the Public Assets template dates the earlier report. */
function monthOf(o: Original): string {
  const m = /([A-Za-z]{3,})\s+(\d{4})/.exec(shortDate(o.meta.reportDateText) || shortDate(o.originalDateText));
  return m ? ` (${m[1]} ${m[2]})` : "";
}

/** Where each of the template's scope sentences starts. An address in them holds full stops of its own ("12 Smith Rd."), so the text is not cut at every one. */
const SCOPE_SENTENCE = /([.!?:]["”)]?)\s+(?=(?:The project works|The scope (?:for|of|is)|This is a (?:post|pre)-?|The initial observations|All new photographs|New observations are|This dilapidation report|The dilapidation report methodology|The report highlights|The report findings|Selected photographs|For a full download|Image of|Site (?:Image|image|Map|map)|Inspector mark|Mark up by|North is)\b)/g;
const scopeSentences = (line: string) => line.replace(SCOPE_SENTENCE, "$1\n").split("\n").map((s) => s.trim()).filter(Boolean);
/** The original's scope sentences that only say how THAT report is made: the new report words them afresh. */
const OWN_REPORT = /^(?:Selected photographs|For a full download|All new photographs|New observations are|This dilapidation report is the result|The dilapidation report methodology|The report highlights|The report findings|This is a (?:post|pre)-?|Image of|Site (?:image|map)|(?:Inspector )?mark[\s-]?up|North is)\b|initial observations in Houspect Report|inspection updates in bold/i;

/** A paragraph of the scope: plain, then bold. */
export interface ScopeParagraph {
  text: string;
  bold?: string;
}

/**
 * SCOPE OF INSPECTION AND COMMENTS, as the template words it. The original's own scope supplies the project works and the scope
 * ("The project works are …", "The scope for inspection is …"); the template's post-dilapidation sentences follow, the updates' part of
 * them in bold.
 */
export function scopeParagraphs(o: Original, photoCount: number, v: TemplateVariant): ScopeParagraph[] {
  const lines = (o.meta.scope ?? "").split(/\n+/).map((line) => scopeSentences(line).filter((s) => !OWN_REPORT.test(s)));
  const works = join(...lines.flat().filter((s) => /^The project works/i.test(s)));
  // Line by line: the areas of a public assets survey ("1. Part A: ...") stay a list.
  const rest = lines.map((line) => join(...line.filter((s) => !/^The project works/i.test(s)))).filter(Boolean);
  const latest = `the latest inspection updates in bold. All new photographs have been provided. New observations are included at the relevant ${v.publicAssets || v.third ? "locations" : "sections"} in the report.`;
  const initial: ScopeParagraph = v.third
    ? {
        // The 3rd-inspection template names both reports by the day of their inspection.
        text: `The initial observations in ${reportAndDate(o.meta.firstReport?.jobNo, { report: o.meta.firstReport?.reportDateText, inspection: o.meta.firstReport?.dateText }, "inspection")}, are provided, then the second inspection updates in ${reportAndDate(o.originalJobNo, { report: o.meta.reportDateText, inspection: o.originalDateText }, "inspection")}, in italics`,
        bold: `followed by ${latest}`,
      }
    : v.publicAssets
      ? { text: `The initial observations in ${reportName(o.originalJobNo)}${monthOf(o)} are provided followed by`, bold: latest }
      : { text: `The initial observations in ${originalReportPhrase(o)}, are provided followed by`, bold: latest };
  return [
    { text: works },
    ...(v.publicAssets
      ? [{ text: join(`This is a post-project inspection (refer pre-project Houspect report${o.originalJobNo ? ` ${o.originalJobNo}` : ""}).`, rest[0]) }, ...rest.slice(1).map((text) => ({ text })), initial]
      : [{ ...initial, text: join(...rest, initial.text) }]),
    { text: "This dilapidation report is the result of a visual inspection on the date noted on the report and is compiled by the Inspector noted on the report. The dilapidation report methodology involves a systematic visual review in line with the scope and terms and conditions of the report. The report highlights inspection findings such as damaged areas, cracks, popped nails, and any other matters which the Inspector feels are noteworthy or material to the context of the report. The report findings within body are by exception– that is only items which are noteworthy or significant are reported on and where appropriate photographed and compiled in this report." },
    { text: `Selected photographs are displayed in this report. For a full download of ${photoCount} photographs provided by the Houspect survey please go to the link in the Photographs heading on page 2 of the report.` },
  ].filter((p) => p.text.trim());
}

/** The Public Assets template's lines above the picture of the site with the inspector's mark-up. */
export const siteImageLines = (address: string): string[] => [
  `Image of ${address}`,
  "Inspector mark up of public assets inspection with indications of start-finish and directions of surveys.",
  "North is approximately to the top of the image.",
];
