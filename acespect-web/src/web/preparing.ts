import type { Inspection } from "./mockData";
import type { OriginalSummary } from "./postDilapApi";
import { localDay } from "./tableQuery";

/**
 * A post-dilapidation is prepared by an admin before an inspector gets it: its prior report is uploaded (or found), broken into parts and
 * checked. Until it is sent it is not an inspection, but it is a line of the admin's Inspections list all the same, under "To prepare".
 */

/** A prior report's own page: to check it while its inspection is being prepared, and to look it up afterwards. Admins only. */
export const priorReportPath = (id: string): string => `/admin/inspections/prior-report/${id}`;
/** Its PDF as it was uploaded, in a tab of its own. */
export const priorPdfPath = (id: string): string => `${priorReportPath(id)}/pdf`;

/** What is being prepared, as a line of the list. Sent to an inspector it becomes an inspection, and comes with the others. */
export function preparingLine(p: OriginalSummary): Inspection {
  return {
    id: p.id,
    jobNo: p.jobNo ?? "",
    // Nothing is known of the property until the file has been read: the file is named instead.
    address: p.address ?? p.pdfName ?? "",
    suburb: "",
    client: p.client ?? "",
    inspectorId: "",
    reviewerId: null,
    date: localDay(p.createdAt) ?? p.createdAt.slice(0, 10),
    submittedAt: null,
    type: "Dilapidation",
    propertyType: p.propertyType ?? "",
    status: "draft",
    overallProgress: 0,
    sections: [],
    notes: "",
    priorReport: { id: p.id, jobNo: p.originalJobNo, dateText: p.originalDateText },
    preparing: p.status,
  };
}

/** A post-dilapidation its inspector has saved nothing in yet: a wrong property type can still be put right. (In the admin's list, which names the sections.) */
export const canChangePostType = (i: Inspection): boolean => !!i.priorReport?.id && !i.preparing && i.status === "draft" && !i.returned && i.sections.length === 0;

/** The admin's list: the inspections, and what is still being prepared among them by date (first of its day). */
export function withPreparing(preparing: readonly Inspection[], inspections: Inspection[]): Inspection[] {
  return preparing.length ? [...preparing, ...inspections].sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1)) : inspections;
}

/** The server's limit for a prior report. */
const MAX_PRIOR_MB = 120;
/** Why this file cannot be the prior report; null when it can. */
export function priorFileProblem(file: { name: string; size: number } | null): string | null {
  if (!file) return "Choose the prior report (PDF).";
  if (!/\.pdf$/i.test(file.name)) return `"${file.name}" is not a PDF. Choose the prior report as a PDF.`;
  return file.size > MAX_PRIOR_MB * 1024 * 1024 ? `That file is larger than ${MAX_PRIOR_MB} MB. A prior report can be at most ${MAX_PRIOR_MB} MB.` : null;
}

/** What "New inspection" still needs before the prior report can be brought in; null when nothing is missing. */
export function newInspectionProblem(i: { propertyId: string; jobNo: string; way: "upload" | "find"; file: { name: string; size: number } | null; picked: unknown }): string | null {
  if (!i.propertyId) return "Choose the property type.";
  if (!i.jobNo.trim()) return "Enter the job number of the new inspection.";
  if (i.way === "upload") return priorFileProblem(i.file);
  return i.picked ? null : "Find the prior inspection by its job number or address, and choose it.";
}

/** "Tuesday, 30 July 2024" (as a report prints it) without the day of the week. */
export const plainDate = (text: string | null | undefined): string => (text ?? "").replace(/^\s*(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s+/i, "").trim();

/** What "It was done in this app, or uploaded before" can be: an inspection, or a report uploaded for another one. */
export interface PriorChoice {
  kind: "inspection" | "report";
  id: string;
  jobNo: string;
  address: string;
  /** Of the inspection, or of the one a report was uploaded for. */
  propertyType: string;
  detail: string;
}

/**
 * The prior inspections found by job number, address or client (two characters at least), newest first: dilapidations done in the app and
 * sent for review, and reports uploaded before. A report prepared for several inspections is offered once, as it was last corrected.
 */
export function priorChoices(inspections: readonly Inspection[], reports: readonly OriginalSummary[], query: string): PriorChoice[] {
  const words = query.trim().toLowerCase();
  if (words.length < 2) return [];
  const has = (...texts: (string | null | undefined)[]) => texts.some((t) => (t ?? "").toLowerCase().includes(words));
  const found: (PriorChoice & { at: string })[] = [];
  for (const i of inspections) {
    if (i.type !== "Dilapidation" || !i.submittedAt || i.preparing || !has(i.jobNo, i.address, i.suburb, i.client)) continue;
    const day = new Date(i.date).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
    found.push({ kind: "inspection", id: i.id, jobNo: i.jobNo, address: [i.address, i.suburb].filter(Boolean).join(", "), propertyType: i.propertyType, detail: [`Done in the app, ${day}`, i.propertyType].filter(Boolean).join(" · "), at: i.date });
  }
  const uploaded = new Map<string, OriginalSummary>();
  for (const r of reports) {
    if (r.source !== "pdf" || (r.status !== "draft" && r.status !== "checked") || !has(r.originalJobNo, r.address, r.client, r.pdfName)) continue;
    const same = `${r.originalJobNo ?? ""}|${r.pdfName ?? ""}`;
    const other = uploaded.get(same);
    if (!other || other.updatedAt < r.updatedAt) uploaded.set(same, r);
  }
  for (const r of uploaded.values()) {
    const day = plainDate(r.originalDateText);
    found.push({ kind: "report", id: r.id, jobNo: r.originalJobNo ?? "", address: r.address ?? "", propertyType: r.propertyType ?? "", detail: [`Uploaded report${day ? `, ${day}` : ""}`, r.propertyType, r.pdfName].filter(Boolean).join(" · "), at: r.createdAt.slice(0, 10) });
  }
  return found.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).map(({ at: _at, ...choice }) => choice);
}
