import type { BaselineParagraph, BaselinePhoto, BaselineSection, NewObservation, ParagraphAnswer, ParagraphStatus, PostDilapAnswers, PreExisting } from "../postDilapTypes";

/**
 * Post-dilapidation report wording, as Houspect's office templates set it out (ACESPECT Post Dilapidation Office Template Nov 2026, and
 * its Public Assets version):
 *
 *   "The initial observations in Houspect Report dated …, are provided followed by the latest inspection updates in bold. All new
 *    photographs have been provided. New observations are included at the relevant sections in the report."
 *   Admin: "Copy defects from previous report(s), delete the photographs and their numbers and include the inspector's updates in bold
 *    with new photo numbers and photos." Wording for updates: "No visible significant change", "No visible significant change except for
 *    one item", "… except for two items" (digits from 10).
 *
 * So each original paragraph prints word for word with its photo numbers taken out ("Please refer to Photographs."), followed by the
 * update in bold and the new photo numbers. The 3rd-inspection template ("…for 3RD inspection_Nov 2026") puts the 2nd inspection's
 * update in italics between the two: "The initial observations in Houspect Report …, then the second inspection updates in Houspect
 * Report … in italics followed by the latest inspection updates in bold". The inspector only picked answers on the phone; this module writes the sentences, and the
 * reviewer can reword any of them. Kept free of React so the review page, the report and the tests use the same sentences.
 */

/** The original section the answers belong to: `pd_<id>` → id. */
export const POST_DILAP_PREFIX = "pd_";
export const isPostDilapKey = (key: string | undefined) => !!key && key.startsWith(POST_DILAP_PREFIX);
export const baselineIdOf = (key: string) => key.slice(POST_DILAP_PREFIX.length);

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

/**
 * The original wording with its photographs' numbers taken out, as the template asks ("delete the photographs and their numbers"):
 * "… Please refer to Photographs 0353, 0355 and 0356." → "… Please refer to Photographs."
 */
export function withoutPhotoNumbers(text: string): string {
  return text
    .replace(/(Please refer to Photo(?:graph)?s?)[\s.:]*(?:\d[\d\s,&-]*(?:(?:to|and)\s+\d[\d\s,&-]*)*)+\.?/gi, "$1.")
    .replace(/\s+\./g, ".")
    .trim();
}

/** "one", "two" … "nine", then digits (the template: "If more than 9 items, use digits ie. 10, 11, 12"). */
export const countWord = (n: number) => (n >= 1 && n <= 9 ? ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"][n - 1]! : String(n));

/** The template's update wording: "No visible significant change except for two items." */
export const exceptForItems = (n: number) => `No visible significant change except for ${countWord(n)} item${n === 1 ? "" : "s"}.`;

/** The bold update for one original paragraph, before any reviewer rewording. */
export function generatedNow(a: ParagraphAnswer | undefined): string {
  const note = sentence(a?.note);
  switch (a?.status) {
    case "no_change":
      return join("No visible significant change.", note);
    case "changed":
      return note || "Changed since the previous inspection.";
    case "repaired":
      return join("This has been repaired.", note);
    case "removed":
      return join("This has been removed.", note);
    case "not_accessible":
      return join("Not accessible at the time of this inspection.", note);
    case "inspected_now":
      return note || "Inspected at this inspection.";
    default:
      return "Not recorded at this inspection.";
  }
}

export const nowText = (a: ParagraphAnswer | undefined) => (a?.wording?.trim() ? a.wording.trim() : generatedNow(a));

const PRE_EXISTING_SENTENCE: Record<PreExisting, string> = {
  no: "This was not visible in the photographs of the previous report.",
  yes: "This appears to be visible in the photographs of the previous report.",
  unsure: "It could not be determined from the photographs of the previous report whether this was present at the previous inspection.",
};

const size = (n: number | undefined) => (n === undefined || !Number.isFinite(n) ? "" : n >= 1000 ? `${+(n / 1000).toFixed(2)} metres` : `${+n.toFixed(1)} millimetres`);

export function generatedObservation(o: NewObservation): string {
  const where = [o.location?.trim(), o.element?.trim()].filter(Boolean).join(", ");
  const what = (o.defectType ?? "").replace(/^__other__:/, "").trim().toLowerCase() || "new item";
  const dims = [o.widthMm !== undefined ? `${size(o.widthMm)} wide` : "", o.lengthMm !== undefined ? `${size(o.lengthMm)} long` : ""].filter(Boolean).join(" and ");
  const lead = sentence(`New observation${where ? `: at ${where.charAt(0).toLowerCase()}${where.slice(1)},` : ":"} there is ${/^[aeiou]/.test(what) ? "an" : "a"} ${what}${dims ? ` approximately ${dims}` : ""}`);
  return join(lead, sentence(o.notes), o.preExisting ? PRE_EXISTING_SENTENCE[o.preExisting] : "");
}

export const observationText = (o: NewObservation) => (o.wording?.trim() ? o.wording.trim() : generatedObservation(o));

/** "Sections were obscured by stored goods." -- the original reports' own phrase. */
export function generatedIntro(a: PostDilapAnswers | undefined): string {
  return a?.obscuredBy?.trim() ? sentence(`Sections were obscured by ${a.obscuredBy.trim().replace(/^sections were obscured by\s+/i, "").replace(/[.]$/, "")}`) : "";
}
export const introText = (a: PostDilapAnswers | undefined) => (a?.introWording?.trim() ? a.introWording.trim() : generatedIntro(a));

/** One printed paragraph: the original (photo numbers removed), the 2nd inspection's update (3rd inspection only) and the bold update. */
export interface ParagraphBlock {
  paragraph: BaselineParagraph;
  original: string;
  /** The 2nd inspection's update, printed in italics ("" unless the original is itself a post-dilapidation report). */
  prior: string;
  answer: ParagraphAnswer | undefined;
  now: string;
  newPhotos: string[];
  /** The original photos printed for comparison (only with the "show the original photo" switch on). */
  originalPhotos: BaselinePhoto[];
}

export interface SectionModel {
  section: BaselineSection;
  /** Bold, after the section's photo line: "Sections were obscured by …" (or the reviewer's wording). */
  intro: string;
  sectionPhotos: string[];
  paragraphs: ParagraphBlock[];
  /** `originalPhotos`: the original section's photos printed for comparison (the switch is on by default for a new observation). */
  observations: { observation: NewObservation; text: string; photos: string[]; originalPhotos: BaselinePhoto[] }[];
  /** Every new photo of the section, in print order: the section's "Please refer to Photographs X to Y." covers them all. */
  allPhotos: string[];
}

export function sectionModel(section: BaselineSection, answers: PostDilapAnswers | undefined, opts: { excluded?: Set<string> } = {}): SectionModel {
  const keep = (urls: string[] | undefined) => (urls ?? []).filter((u) => !opts.excluded?.has(u.split("?")[0]!));
  const paragraphs = section.paragraphs.map((p) => {
    const a = answers?.paragraphs?.[p.id];
    return { paragraph: p, original: withoutPhotoNumbers(p.text), prior: withoutPhotoNumbers(p.priorUpdate ?? ""), answer: a, now: nowText(a), newPhotos: keep(a?.photos), originalPhotos: a?.showOriginal ? p.photos : [] };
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
    intro: introText(answers),
    sectionPhotos,
    paragraphs,
    observations,
    allPhotos: [...sectionPhotos, ...paragraphs.flatMap((b) => b.newPhotos), ...observations.flatMap((o) => o.photos)],
  };
}

/** The section's report text as plain lines (saved as the section's reportText, so search and "has text" checks work). */
export function sectionReportText(m: SectionModel): string {
  const lines: string[] = [];
  if (m.intro) lines.push(m.intro);
  for (const b of m.paragraphs) lines.push(join(b.original, b.prior, b.now));
  for (const o of m.observations) lines.push(o.text);
  return lines.join("\n\n");
}

/** "Houspect Report V240848, dated 30 July 2024" */
export function originalReportPhrase(o: { originalJobNo: string | null; originalDateText: string | null }): string {
  const date = (o.originalDateText ?? "").replace(/^[A-Za-z]+day,?\s+/, "");
  return `Houspect Report${o.originalJobNo ? ` ${o.originalJobNo}` : ""}${date ? `, dated ${date}` : ""}`;
}

/** Everything the inspector has not answered, for the reviewer's "still to complete" note. */
export function unanswered(section: BaselineSection, a: PostDilapAnswers | undefined): string[] {
  const out: string[] = [];
  section.paragraphs.forEach((p, i) => {
    if (!a?.paragraphs?.[p.id]?.status) out.push(`Paragraph ${i + 1} has no answer`);
  });
  (a?.newObservations ?? []).forEach((o, i) => {
    if (!o.preExisting) out.push(`New observation ${i + 1}: "visible in the original photos?" not answered`);
  });
  return out;
}

// ---------------------------------------------------------------- Front matter ----------------------------------------

const sentencesOf = (text: string | undefined) => (text ?? "").match(/[^.!?]+[.!?]+(\s+|$)/g)?.map((s) => s.trim()) ?? [];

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

/** "Houspect Report V240848, inspection date 30 July 2024" (the 3rd-inspection template's form). */
function reportWithInspectionDate(jobNo: string | null | undefined, dateText: string | null | undefined): string {
  const date = (dateText ?? "").replace(/^[A-Za-z]+day,?\s+/, "");
  return `Houspect Report${jobNo ? ` ${jobNo}` : ""}${date ? `, inspection date ${date}` : ""}`;
}

/** The original's own scope sentences that only describe how ITS updates were printed: the new report words that afresh. */
const UPDATE_BOILERPLATE = /initial observations in Houspect Report|inspection updates in bold|All new photographs have been provided|New observations are included|^This dilapidation report is the result|^The dilapidation report methodology|^The report highlights|^The report findings|^This is a post-project inspection/i;

/**
 * SCOPE OF INSPECTION AND COMMENTS, as the template words it. The original's own scope supplies the project works and the scope
 * ("The project works are …", "The scope for inspection is …"); the template's post-dilapidation sentences follow.
 */
export function scopeParagraphs(
  o: { originalJobNo: string | null; originalDateText: string | null; meta: { scope?: string; firstReport?: { jobNo?: string; dateText?: string } } },
  photoCount: number,
  v: TemplateVariant,
): string[] {
  const scope = sentencesOf(o.meta.scope).filter((s) => !/^Selected photographs|^For a full download/i.test(s) && !UPDATE_BOILERPLATE.test(s));
  const project = scope.filter((s) => /^The project works/i.test(s));
  const rest = scope.filter((s) => !/^The project works/i.test(s));
  const report = originalReportPhrase(o);
  const where = v.publicAssets || v.third ? "locations" : "sections";
  const updates = v.third
    ? `The initial observations in ${reportWithInspectionDate(o.meta.firstReport?.jobNo, o.meta.firstReport?.dateText)}, are provided, followed by the second inspection updates in ${reportWithInspectionDate(o.originalJobNo, o.originalDateText)}, in italics, followed by the latest inspection updates in bold. All new photographs have been provided. New observations are included at the relevant ${where} in the report.`
    : `The initial observations in ${report}, are provided followed by the latest inspection updates in bold. All new photographs have been provided. New observations are included at the relevant ${where} in the report.`;
  return [
    ...(v.publicAssets ? [join(`This is a post-project inspection (refer pre-project ${report}).`, ...project, ...rest)] : [join(...project), join(...rest)]),
    updates,
    "This dilapidation report is the result of a visual inspection on the date noted on the report and is compiled by the Inspector noted on the report. The dilapidation report methodology involves a systematic visual review in line with the scope and terms and conditions of the report. The report highlights inspection findings such as damaged areas, cracks, popped nails, and any other matters which the Inspector feels are noteworthy or material to the context of the report. The report findings within body are by exception– that is only items which are noteworthy or significant are reported on and where appropriate photographed and compiled in this report.",
    `Selected photographs are displayed in this report. For a full download of ${photoCount} photographs provided by the Houspect survey please go to the link in the Photographs heading on page 2 of the report.`,
  ].filter((p) => p.trim());
}
