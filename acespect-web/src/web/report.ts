import type { FormSection, Inspection, User } from "./mockData";
import { getReportSigner } from "./mockData";
import { reportProfileOf } from "./wording/profile";
import { propertyTitle } from "./constants/inspectionData";
import { removedPhotoKeys } from "./removedPhotos";

/** The front-matter of a Dilapidation Report, derived from Job Information. */
export interface ReportHeader {
  reportTitle: string;
  /** Which kind of report it is, under the title: "Residential House", "Apartment", "Public Assets", "Commercial Properties". */
  reportType?: string;
  /** The small line above the cover title; the report title when unset ("" prints none: the post-dilapidation cover, whose title says it all). */
  reportKicker?: string;
  /** The day this report document was generated/issued, in Melbourne (reportDateToday) -- distinct from
   *  `inspectionDate` (the site-visit date), matching the reference
   *  report's own cover, which shows both. (The PDF footer's "Date:" line is
   *  the inspection date, not this one: see reportPdf.ts buildFooterTemplate.) */
  reportDate: string;
  /** Said before the date at the top of the first page: "Report Date" (manager feedback 24 Dec 2026, part 3, point 15), on every report the generic cover draws. */
  reportDateLabel?: string;
  clientName: string;
  clientEmail?: string;
  /** The people at the client the report is for ("Attn: ..."), each with the email it goes to; entered in Job Information (Dec 2026). */
  attention?: AttentionContact[];
  yourReference: string;
  ourReference: string;
  property: string;
  propertyOwner?: string;
  propertyOwnerEmail?: string;
  inspectionDate: string; // already formatted
  weather: string;
  inspector: string;
  inspectorRegistration?: string;
  purpose: string;
  signatureUrl?: string;
  signatureName?: string;
  signatureTitle?: string;
}

/** Standard boilerplate used when the Job Information section has no custom purpose. */
export const DEFAULT_PURPOSE =
  "The purpose of the inspection is to identify cracking, gaps and dilapidation in the main " +
  "structures on the property, so as to establish the current condition of the site in relation " +
  "to project works nearby, insofar as a licensed builder can reasonably identify the defects and " +
  "current state of the property. This report documents existing visible cracks and gaps to areas " +
  "in scope and may include internal walls, ceilings and floors, external walls, garage, driveway, " +
  "paths and fencing and is the result of a visual survey only.";

/**
 * The office templates' choices that follow the inspector's registration: "Con Efremidis (Builder Registration No DBU 42135)",
 * "Trevor Scott (Architect Registration No ARBV 13238)", "Peter Shearer (Inspection Registration No. INL 41888)", and in the purpose
 * "a licensed builder / building consultant / building practitioner". The kind of registration is read from the number's prefix.
 */
export type RegistrationKind = "builder" | "architect" | "inspection";
export function registrationKind(registration = ""): RegistrationKind | undefined {
  const r = registration.trim().toUpperCase();
  if (!r) return undefined;
  if (r.startsWith("ARBV") || r.startsWith("ARB")) return "architect";
  if (r.startsWith("INL")) return "inspection";
  return "builder"; // DBU and any other builder registration
}

/** "(Builder Registration No DBU 42135)" -- the bracket after the inspector's name on the cover. */
export function registrationLabel(registration = ""): string {
  const r = registration.trim();
  if (!r) return "";
  const kind = registrationKind(r);
  return kind === "architect" ? `(Architect Registration No ${r})` : kind === "inspection" ? `(Inspection Registration No. ${r})` : `(Builder Registration No ${r})`;
}

/** The inspectors who are shown as a "building consultant" rather than a "builder" in the purpose paragraph. */
const BUILDING_CONSULTANTS = /trevor scott|peter farries/i;

/**
 * The purpose paragraph on the cover. A Public Assets report has its own ("to identify any defects or cracking to public assets
 * and environs ... insofar as a licensed builder can reasonably identify ..."); every other report type uses the standard one.
 * The Public Assets template says "builder" for every inspector except Trevor Scott and Peter Farries, who are "building consultant".
 */
export function defaultPurposeFor(inspection: { type?: string; propertyType?: string }, inspectorName = "", registration = ""): string {
  const profile = reportProfileOf(inspection.type ?? "", inspection.propertyType ?? "");
  // Every other report: the standard paragraph, with the Industrial-Commercial template's rule -- "builder" except Trevor Scott, a "building consultant".
  if (profile.inspectionType !== "dilapidation" || profile.propertyType !== "public_assets") {
    // The Nov 2026 Multi Level Office Building (Apartment) and Industrial-Commercial templates: "... in relation to the project works nearby ...".
    const base = profile.inspectionType === "dilapidation" && ["apartment", "commercial_properties"].includes(profile.propertyType) ? DEFAULT_PURPOSE.replace("in relation to project works", "in relation to the project works") : DEFAULT_PURPOSE;
    // "builder / building consultant / building practitioner": from the inspector's registration (an architect is a building consultant,
    // an inspection registration a building practitioner); with no registration on file, Trevor Scott is still a building consultant.
    const kind = registrationKind(registration);
    const who = kind === "architect" ? "building consultant" : kind === "inspection" ? "building practitioner" : kind === "builder" ? "builder" : /trevor scott/i.test(inspectorName) ? "building consultant" : "builder";
    return base.replace("a licensed builder", `a licensed ${who}`);
  }
  const who = BUILDING_CONSULTANTS.test(inspectorName) ? "building consultant" : "builder";
  return (
    "The purpose of the inspection is to identify any defects or cracking to public assets and environs, so as to establish " +
    "the current condition of the assets in relation to the project works and/or excavation, insofar as a licensed " +
    `${who} can reasonably identify the defects and current state of the assets. This report documents defects or cracking ` +
    "to public assets as specified in the Scope, and may include concrete kerbing, footpaths, crossings, nature strip, trees, " +
    "posts, signage, etc and is the result of a visual survey only."
  );
}

/* ── Description & Overview section boilerplate / template placeholders ── */

export const DESCRIPTION_PHOTO_PLACEHOLDER =
  "Insert photograph of front of property (from street view). Size 9.3cm";

export const PHOTOGRAPHS_NOTE =
  "You may view/save individual photographs by clicking on a file in the list. To save a copy of all " +
  "photographs, click the Download All button above the list of files and follow the prompts. The " +
  "security settings on your computer may display a bar at the top of the window, indicating that you " +
  "need to allow your browser to download from the site. If this message appears, please allow " +
  "downloads temporarily from this site. If a window does not then appear asking where you would like " +
  "the download saved, simply click on the Download All button again to commence the download.";


/* ── Scope page: Condition Definitions + Dilapidation Report Information ── */

export interface ConditionDefinition {
  term: string;
  description: string;
}

/** The 5-tier condition scale used across every color-select field in every template. */
export const CONDITION_DEFINITIONS: ConditionDefinition[] = [
  { term: "New", description: "Self explanatory." },
  { term: "Satisfactory", description: "Generally good condition." },
  { term: "Fair", description: "Starting to look like it needs maintenance." },
  { term: "Average", description: "Functioning but needs maintenance and/or repairs within 6 months." },
  { term: "Poor", description: "Needs repair or replacement now." },
];

export const DILAPIDATION_REPORT_INFORMATION: string[] = [
  "This dilapidation report is the result of a visual inspection on the date noted on the report and is compiled by the Inspector noted on the report. The Inspector is a qualified Licensed Builder with extensive experience in the building industry.",
  "The dilapidation report methodology involves a systematic visual review of each accessible room and area of the building, including internal walls, ceilings and floor surfaces.",
  "The report highlights inspection findings such as damaged areas, cracks, popped nails, binding doors and windows, and any other matters which the Inspector feels are noteworthy or material. Where appropriate the crack categorisation table is used to categorise notable or significant cracks identified in this report.",
  "The report findings are by exception — that is, only items which are noteworthy or significant are reported on and, where appropriate, photographed and compiled. The majority of findings reported are generally minor and cosmetic in nature, and are generally consistent with normal minor settling or movement in any building. Unless specifically noted otherwise, the findings reported on are not material or structural in nature.",
  "In conducting the inspection, the Inspector may also take additional archive photos of the building, but only those photos of notable findings are contained in this report.",
];

/* ── Crack Categorisation Table (AS4349.1-2007 Table E1) ── */

export interface CrackCategoryRow {
  description: string;
  widthLimit: string;
  category: string;
}

export const CRACK_CATEGORISATION_TABLE_TITLE =
  'Crack Categorisation Table (based on AS4349.1-2007 Table E1 — "Categorisation of Cracking in Masonry Structures")';

export const CRACK_CATEGORISATION_TABLE: CrackCategoryRow[] = [
  { description: "Hairline cracks", widthLimit: "<= 0.1 mm", category: "0" },
  { description: "Fine cracks", widthLimit: "<= 1.0 mm", category: "1" },
  { description: "Moderate cracks that are clearly noticeable", widthLimit: "<= 5.0 mm", category: "2" },
  {
    description: "Significant cracks that are of a notable concern",
    widthLimit: "> 5.0 mm, <= 15.0 mm (or a number of cracks 3.0 mm or more in one group)",
    category: "3",
  },
  {
    description: "Significant cracks requiring extensive repair work",
    widthLimit: "<=> 15.0 mm, <= 25 mm but also depends on number of cracks",
    category: "4",
  },
];

export const CRACK_CATEGORISATION_TABLE_FOOTNOTE =
  '*Based on AS4349.1-2007 Table E1 — "Categorisation of Cracking in Masonry Structures"';

/* ── Pool & Spa boilerplate, appended after the Pool / Spa section ── */

export const POOL_SPA_DISCLAIMER_TITLE = "Pool and Spa Safety Disclaimer";

// Verbatim from Houspect Victoria's own master report template -- "Houspect"
// here is this business's own real trading name (Acespect Pty Ltd trades as
// Houspect Victoria), not a third party's, so it belongs in this content.
export const POOL_SPA_DISCLAIMER: string[] = [
  "The Houspect building inspector's comments are observations only, and any comments offered about the pool area are of a general nature and should not be relied upon.",
  "All pools and spas in Victoria must be registered with local council and certified for a pool safety barrier by a building surveyor or registered pool inspector (licensed by the VBA).",
  "Houspect does not inspect pool pumps, filters, solar panels, pool cleaning equipment, play equipment, etc.",
  "It is recommended that all electrical circuits and equipment to the pool area be checked by a licensed electrician or pool specialist for function and performance.",
];

export const POOL_SAFETY_NOTE =
  "Pool safety is important and requirements vary. Please seek advice from your local council.";

/** "2024-06-15" → "Thursday, 18 June 2026" (en-AU style, no comma before the year). */
/**
 * Today's date in Melbourne, worded as formatLongDate words a date ("Friday, 25 December 2026"): the report date on every first page.
 * Worked out in Australia/Melbourne whatever computer draws the report -- the PDF and the Word file are made on a server that keeps
 * UTC, where until about 11 am Melbourne time it is still the day before.
 */
export function reportDateToday(now: Date = new Date()): string {
  const part = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Australia/Melbourne", weekday: "long", day: "numeric", month: "long", year: "numeric" })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${part.weekday}, ${part.day} ${part.month} ${part.year}`;
}

export function formatLongDate(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const weekday = d.toLocaleDateString("en-GB", { weekday: "long" });
  const month = d.toLocaleDateString("en-GB", { month: "long" });
  // No comma before the year -- matches the reference report's own date
  // style ("Wednesday, 5 August 2026"), which this previously had wrong
  // ("Wednesday, 5 August, 2026").
  return `${weekday}, ${d.getDate()} ${month} ${d.getFullYear()}`;
}

function str(v: unknown, fallback = ""): string {
  if (v === null || v === undefined) return fallback;
  if (Array.isArray(v)) return v.join(", ");
  return String(v);
}

/** A person at the client the report is for, and the email it is sent to: "Attn: Jane Smith" / "Via email: jane@example.com". */
export interface AttentionContact {
  name: string;
  email: string;
}

/**
 * Job Information's "Attention Name" / "Attention Email" people (Dec 2026): `fields.attention`, a list a reviewer can add to. Entries
 * with neither a name nor an email are dropped. An older single `clientAttn` (a name only) still reads while there is no list.
 */
export function attentionContacts(fields: Record<string, unknown> | null | undefined): AttentionContact[] {
  const f = fields ?? {};
  if (!Array.isArray(f.attention)) {
    const legacy = typeof f.clientAttn === "string" ? f.clientAttn.trim() : "";
    return legacy ? [{ name: legacy, email: "" }] : [];
  }
  return f.attention
    .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
    .map((x) => ({ name: typeof x.name === "string" ? x.name.trim() : "", email: typeof x.email === "string" ? x.email.trim() : "" }))
    .filter((x) => x.name || x.email);
}

/**
 * The lines under the client's name on a cover, as the office template has them ("Client : <name> / Attn: / Via email:"): the client's own
 * "Via email:" first, then for each attention person their "Attn:" and the "Via email:" it goes to.
 */
export function clientNoteLines(clientEmail: string | undefined, attention: AttentionContact[] = []): string[] {
  return [
    ...(clientEmail ? [`Via email: ${clientEmail}`] : []),
    ...attention.flatMap((a) => [...(a.name ? [`Attn: ${a.name}`] : []), ...(a.email ? [`Via email: ${a.email}`] : [])]),
  ];
}

/**
 * Build the report front-matter from an inspection's Job Information section,
 * falling back to top-level inspection data when a field isn't recorded.
 *
 * `inspector` is the live, API-backed user record for `inspection.inspectorId`
 * (from `useAppData().getUser`) -- callers must pass it in since this is a
 * plain function with no access to that context. Previously this looked the
 * inspector up in `mockData.USERS`, a hardcoded demo list whose ids ("u1",
 * "u2", …) never match a real database UUID, so the inspector name/license
 * fallback silently never worked for any real inspection.
 */
/**
 * The weather as the templates write it ("Weather Conditions: Dry / Sunny / Intermittent showers / Rain / Overcast"). The phone saves
 * its choices by their stored names ("overcast, intermittent_showers"): each is said as its word ("Overcast, Intermittent showers"); a
 * typed "Other" is said as typed, and anything already in words (typed on the website) is left as it is.
 */
export function weatherWords(saved: string, otherText = ""): string {
  return saved
    .split(/\s*,\s*/)
    .map((w) => {
      const typed = /^__other__:(.*)$/s.exec(w);
      if (typed) return typed[1]!.trim();
      // "Other" with its own "If Other — please specify" box (Public Assets' Job Information) says what was typed there; with nothing typed it says nothing
      if (w === "other") return otherText.trim();
      if (/[A-Z\s]/.test(w)) return w; // already in words
      const word = w.replace(/_/g, " ");
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .filter(Boolean)
    .join(", ");
}

export function buildReportHeader(inspection: Inspection, inspector?: Pick<User, "name" | "licenseNumber">): ReportHeader {
  const jobInfo = inspection.sections.find((s) => (s.key ?? s.id).startsWith("job-info"));
  const f = jobInfo?.fields ?? {};
  const signer = getReportSigner();

  // No property-type suffix ("- House") -- the reference report's own title
  // box just says "Dilapidation Report" with nothing appended for a
  // standard house. Previously this always appended one, which didn't match.
  const reportTitle = inspection.type === "Dilapidation" ? "Dilapidation Report" : `${inspection.type} Report`;
  // ...but a Dilapidation report says which kind it is under the title, so a reader of the PDF knows whether it is a house,
  // an apartment, a commercial property or public assets.
  const profile = reportProfileOf(inspection.type, inspection.propertyType);
  const reportType = profile.inspectionType === "dilapidation" && profile.propertyType ? propertyTitle(profile.propertyType) : undefined;

  return {
    reportTitle,
    reportType,
    reportDate: reportDateToday(),
    reportDateLabel: "Report Date",
    clientName: str(f.clientName, inspection.client),
    clientEmail: str(f.clientEmail) || undefined,
    attention: attentionContacts(f),
    yourReference: str(f.yourReference, inspection.jobNo),
    // the job number a reviewer corrected in Job Information, else the inspection's own (the PDF and Word footers follow the same rule)
    ourReference: str(f.ourReference) || str(f.jobNo).trim() || inspection.jobNo,
    // "Unit 706, Galle" -- no trailing comma when the job has no suburb of its own.
    property: str(f.address, [inspection.address, inspection.suburb].map((s) => (s ?? "").trim()).filter(Boolean).join(", ")),
    propertyOwner: str(f.propertyOwner) || undefined,
    propertyOwnerEmail: str(f.propertyOwnerEmail) || undefined,
    inspectionDate: formatLongDate(str(f.date, inspection.date)),
    weather: weatherWords(str(f.weather), str(f.weatherOther)) || "—",
    inspector: str(f.inspector, inspector?.name ?? "—"),
    inspectorRegistration: str(f.inspectorRegistration) || inspector?.licenseNumber || undefined,
    purpose: str(f.purpose) || defaultPurposeFor(inspection, str(f.inspector, inspector?.name ?? ""), str(f.inspectorRegistration) || inspector?.licenseNumber || ""),
    signatureUrl: signer?.signatureUrl,
    signatureName: signer?.signatureName ?? signer?.name,
    signatureTitle: signer?.signatureTitle,
  };
}

/**
 * A section with any reviewer-excluded photos already filtered out of
 * `photos` and every damage's own `photos`. Used right before handing a
 * section to `ReportSection` -- both the reviewer's live preview and the
 * final printed report call this first, so the two always agree on exactly
 * which photos are in the report. A photo the reviewer removed from the
 * inspector's answers in Field Data (removedPhotos.ts) is left out the same way.
 */
/**
 * "No defects were observed." is no longer printed in any report (Dec 2026 client feedback). The wording no longer writes it, and a section
 * whose report text was saved before that still holds it: it is taken out here, when the report page (and so the PDF and Word file made
 * from it) is printed. Only that exact sentence goes; the text around it is joined up again.
 */
export const RETIRED_NO_DEFECTS_SENTENCE = "No defects were observed.";
export function withoutNoDefectsSentence(text: string): string {
  if (!text.includes(RETIRED_NO_DEFECTS_SENTENCE)) return text;
  return text
    .split("\n")
    .map((line) => line.replace(/(^|[ \t]+)No defects were observed\.(?=[ \t]|$)/g, "").replace(/^[ \t]+/, ""))
    .join("\n")
    // a paragraph that held only the sentence leaves no gap
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\n+$/g, "");
}

/**
 * The inspection without its deleted photos (item 11; the server lists them in `deletedPhotoIds`). Every link to one is taken out of each
 * section's photos, answers, fields and defects, so the report never prints, numbers or counts it (the photos after it close up: its
 * number is free). "Exclude from report" (excludedPhotoUrls) is different: that photo is still the inspection's, still in the zip.
 * For printing and showing only -- never saved, so a Restore puts the photo back where it was.
 */
export function withoutDeletedPhotos<T extends { deletedPhotoIds?: string[]; sections: unknown[] }>(inspection: T): T {
  const deleted = new Set((inspection.deletedPhotoIds ?? []).map((id) => id.toLowerCase()));
  if (!deleted.size) return inspection;
  const isDeleted = (v: unknown) => typeof v === "string" && deleted.has(/\/media\/([0-9a-f-]{36})/i.exec(v)?.[1]?.toLowerCase() ?? "");
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.filter((x) => !isDeleted(x)).map(strip);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, strip(x)]));
    return v;
  };
  return { ...inspection, sections: inspection.sections.map(strip) as T["sections"] };
}

/** True when this photo link is one of the inspection's deleted photos (see withoutDeletedPhotos). */
export function isDeletedPhoto(inspection: { deletedPhotoIds?: string[] }, url: string): boolean {
  const id = /\/media\/([0-9a-f-]{36})/i.exec(url)?.[1]?.toLowerCase();
  return !!id && (inspection.deletedPhotoIds ?? []).some((d) => d.toLowerCase() === id);
}

/** A photo list as the reviewer's form shows and counts it: without the inspection's deleted photos (item 11). */
export function shownPhotoList(list: string[], deletedPhotoIds: string[] | undefined): string[] {
  return deletedPhotoIds?.length ? list.filter((u) => !isDeletedPhoto({ deletedPhotoIds }, u)) : list;
}

/**
 * The answer to save when the reviewer changes a shown photo list (`next`, from shownPhotoList): the deleted photos of `list` are put back
 * where they were (after the photo they followed), so they stay hidden but a Restore still finds them in place. A deleted photo whose
 * neighbour was taken out goes at the end.
 */
export function withDeletedPhotosKept(list: string[], next: string[], deletedPhotoIds: string[] | undefined): string[] {
  if (!deletedPhotoIds?.length) return next;
  const after = new Map<string | null, string[]>();
  let prev: string | null = null;
  for (const u of list) {
    if (isDeletedPhoto({ deletedPhotoIds }, u)) after.set(prev, [...(after.get(prev) ?? []), u]);
    else prev = u;
  }
  if (!after.size) return next;
  const out = [...(after.get(null) ?? [])];
  for (const u of next) {
    out.push(u);
    out.push(...(after.get(u) ?? []));
    after.delete(u);
  }
  after.delete(null);
  for (const rest of after.values()) out.push(...rest);
  return out;
}

/**
 * True when the inspection's Description says the building has one storey: Dilapidation / House "Construction is: Single storey house",
 * Commercial "Design: Single storey", Apartment "Number of storeys: 1" (typed). Every room is then on the ground floor and the report
 * prints no "Ground Floor" sub-heading (manager feedback Dec 2026, item 10): the floor question is required on every room, so a
 * single-storey inspection always answers "Ground floor", and the room text, composed one section at a time, cannot see the storeys.
 * Report types with no storey question (Investigations, Pre-Purchase) are never single-storey here, so they print as before.
 */
export function isSingleStorey(inspection: { sections: { key?: string; id: string; answers?: unknown }[] }): boolean {
  const answers = inspection.sections.find((s) => (s.key ?? s.id) === "description")?.answers as Record<string, unknown> | undefined;
  if (!answers) return false;
  if (answers.constructionIs === "single_storey_house" || answers.buildingDesign === "single_storey") return true;
  const storeys = typeof answers.storeys === "string" ? answers.storeys.trim().toLowerCase() : "";
  return /^(?:1|one|single)(?:\s*-?\s*storeys?)?$/.test(storeys);
}

/** The inspection as its report prints it: every section's saved report text without the retired sentence (above). */
export function withoutRetiredSentences<T extends { sections: { reportText: string }[] }>(inspection: T): T {
  if (!inspection.sections.some((s) => s.reportText?.includes(RETIRED_NO_DEFECTS_SENTENCE))) return inspection;
  return { ...inspection, sections: inspection.sections.map((s) => (s.reportText?.includes(RETIRED_NO_DEFECTS_SENTENCE) ? { ...s, reportText: withoutNoDefectsSentence(s.reportText) } : s)) };
}

export function withExcludedPhotosRemoved(section: FormSection): FormSection {
  // Matched by the photo's address without its signed-link query, so a re-signed link is still recognised.
  const key = (url: string) => url.split("?")[0]!;
  const sectionExcluded = new Set([...(section.excludedPhotoUrls ?? []).map(key), ...removedPhotoKeys(section)]);
  return {
    ...section,
    photos: section.photos.filter((url) => !sectionExcluded.has(key(url))),
    // A photo left out on the section (the reviewer's photo panel does this for every photo, a defect's too) is left out of its defect
    // as well; a defect's own list still applies.
    damages: section.damages.map((d) => {
      const out = new Set([...sectionExcluded, ...(d.excludedPhotoUrls ?? []).map(key)]);
      return out.size === 0 ? d : { ...d, photos: d.photos.filter((url) => !out.has(key(url))) };
    }),
  };
}
