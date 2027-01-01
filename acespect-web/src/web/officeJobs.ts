import type { Inspection } from "./mockData";
import { INSPECTION_TYPES } from "./constants/inspectionData";
import { CONSTRUCTION_STAGE_BY_ID } from "./constants/sectionLayout";
import { fetchActiveTemplate } from "./templateFields";

/**
 * "New inspection" on the admin's Inspections page (components/NewInspectionDialog.tsx): the office makes an inspection and sends it to its
 * inspector with the job details filled in. Until they open it, the office can change it, also into another type, or cancel it. The server makes it and has the last word
 * (backend modules/web/officeInspection.service.ts); what both sides work out is compared in tests/office-inspection.test.mjs.
 */

/** What kind of inspection it is: the ids of constants/inspectionData.ts and constants/sectionLayout.ts (`stageId`: a Construction Stage only). */
export interface OfficeKind { typeId: string; propertyId: string; stageId: string }
/** The job details as typed. `date` is YYYY-MM-DD, or empty: the phone then fills in the day the inspector starts. */
export interface OfficeDetails { jobNo: string; client: string; address: string; date: string; inspectorId: string }

/** The start of a job number while the published Job Information form is not known. */
export const defaultJobPrefix = (typeId: string): string => (typeId === "construction_stage" ? "V" : "VIC-");

/** The start of a job number in the published Job Information form of this type ("VIC-"). */
export async function jobPrefixFor(typeId: string, propertyId: string): Promise<string> {
  const form = await fetchActiveTemplate(typeId, propertyId, "job-info");
  const field = form?.fields.find((f) => f.key === "jobNumber");
  return field ? field.prefix ?? "" : defaultJobPrefix(typeId);
}

/**
 * A job number as the phone's form writes it: the form's own start, then the rest. A "VIC" or "V" typed as well is not written twice. Empty
 * when nothing was typed after it.
 */
export function writtenJobNo(typed: string, prefix: string): string {
  const text = typed.trim();
  if (!prefix) return text;
  let rest = text.replace(/^(?:VIC|V)[\s\-_.]*(?=\d)/i, "");
  if (rest === text && text.toLowerCase().startsWith(prefix.toLowerCase())) rest = text.slice(prefix.length).trim();
  return rest ? `${prefix}${rest}` : "";
}

/** Whether the photos' folder can be found by this number (backend lib/egnyteJobFolders.ts): V or VIC, then 5 to 7 digits. */
export const isUsualJobNo = (jobNo: string): boolean => /^(?:VIC|V)[\s\-_.]*\d{5,7}$/i.test(jobNo.trim());

/** The ways one job number is written, without spaces and marks: with the form's start and without it ("VIC-261204", "V261204", "261204"). */
function jobKeys(jobNo: string): string[] {
  const all = jobNo.toLowerCase().replace(/[^a-z0-9]/g, "");
  return [all, all.replace(/^vic/, ""), all.replace(/^v/, "")].filter(Boolean);
}

/** What is already in the app under this job number, in the list's order. No mistake by itself: the stages of one building job share a number. */
export function withSameNumber(list: readonly Inspection[], jobNo: string, except?: string): Inspection[] {
  const keys = new Set(jobKeys(jobNo));
  return keys.size ? list.filter((i) => i.id !== except && jobKeys(i.jobNo).some((k) => keys.has(k))) : [];
}

/** What is still missing before the job can be sent, one thing at a time; null when nothing is. */
export function officeJobProblem(kind: OfficeKind, d: OfficeDetails, prefix: string): string | null {
  if (!kind.propertyId) return "Choose the property type.";
  if (kind.typeId === "construction_stage" && !kind.stageId) return "Choose the construction stage.";
  if (!writtenJobNo(d.jobNo, prefix)) return "Enter the job number.";
  if (!d.client.trim()) return "Enter the client.";
  if (!d.address.trim()) return "Enter the property address.";
  if (!d.inspectorId) return "Choose the inspector.";
  // "26" typed for the year is the year 26 to the browser.
  if (d.date && !/^20\d\d-/.test(d.date)) return "Check the year of the inspection date.";
  return null;
}

/** A date typed only in part: the browser hands it over as no date at all, so its field is asked. */
export const halfDateProblem = (field: HTMLInputElement | null): string | null => (field?.validity.badInput ? "The inspection date is not complete. Finish it, or clear it." : null);

/** A previous stage's report goes with every construction stage but the first. */
export const takesPreviousReport = (kind: OfficeKind): boolean => kind.typeId === "construction_stage" && !!kind.stageId && kind.stageId !== "pre_pour";

/** The server's limit for a previous stage's report. */
const MAX_STAGE_REPORT_MB = 120;
/** Why this file cannot be the previous stage's report; null when it can. */
export function stageReportProblem(file: { name: string; size: number }): string | null {
  if (!/\.(?:docx|pdf)$/i.test(file.name)) return `"${file.name}" is not a Word (.docx) or PDF file.`;
  return file.size > MAX_STAGE_REPORT_MB * 1024 * 1024 ? `That file is larger than ${MAX_STAGE_REPORT_MB} MB. A previous stage's report can be at most ${MAX_STAGE_REPORT_MB} MB.` : null;
}

/** Its address on one line, as it is typed in the window. */
export const oneLineAddress = (i: Pick<Inspection, "address" | "suburb">): string => [i.address, i.suburb].filter(Boolean).join(", ");

/** "Construction Stage, Residential House, Slab Down" */
export const officeKindText = (i: Pick<Inspection, "type" | "propertyType" | "officeJob">): string =>
  [i.type, i.propertyType, i.officeJob?.stageId ? CONSTRUCTION_STAGE_BY_ID[i.officeJob.stageId]?.title : null].filter(Boolean).join(", ");

export const typeIdOf = (i: Pick<Inspection, "type">): string => INSPECTION_TYPES.find((t) => t.title === i.type)?.id ?? "";

/** Made by the office and not opened by its inspector yet: the office can still change or cancel it. */
export const canChangeOfficeJob = (i: Pick<Inspection, "officeJob">): boolean => !!i.officeJob?.notStarted;

/** The office gave it no date, and its inspector has not started: `date` is only the day it was made. */
export const hasNoDateYet = (i: Pick<Inspection, "officeJob">): boolean => !!i.officeJob && !i.officeJob.dateSet;
