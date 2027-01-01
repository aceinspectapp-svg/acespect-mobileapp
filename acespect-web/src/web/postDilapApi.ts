import { req, reqForm } from "./api";
import type { BaselineMeta, BaselinePhoto, BaselineSection, JobExtras } from "./postDilapTypes";

/**
 * Preparing a post-dilapidation (admins only): its prior report -- the "original" here: an uploaded PDF, split up, or an inspection done in
 * the app -- and sending it to an inspector.
 */

export type OriginalStatus = "processing" | "failed" | "draft" | "checked";

export interface OriginalSummary {
  id: string;
  source: "pdf" | "app";
  status: OriginalStatus;
  message: string | null;
  /** The new inspection it is being prepared for; null for a report uploaded before "New inspection" asked for them. */
  jobNo: string | null;
  propertyType: string | null;
  originalJobNo: string | null;
  originalDateText: string | null;
  originalInspector: string | null;
  client: string | null;
  address: string | null;
  pdfName: string | null;
  pageCount: number;
  photoCount: number;
  createdAt: string;
  updatedAt: string;
  checkedAt: string | null;
  jobCount: number;
  /** Of an uploaded report in the list of those brought in before: it is of public assets itself, whatever `propertyType` it was used for. */
  street?: boolean;
}

export interface OriginalJob {
  id: string;
  jobNo: string | null;
  propertyType: string | null;
  status: string;
  /** Its inspector has saved something in it: its property type can no longer be changed. */
  started: boolean;
  submittedAt: string | null;
  createdAt: string;
  inspector: { name: string | null } | null;
}

export interface Original extends OriginalSummary {
  owner: string | null;
  pdfUrl: string | null;
  sourceInspectionId: string | null;
  /** What the prior inspection was, when it was done in the app; null for a PDF. */
  originalPropertyType: string | null;
  meta: BaselineMeta;
  sections: BaselineSection[];
  jobs: OriginalJob[];
}

export interface OriginalUpdate {
  /** Of the new inspection, until it is sent. Another property type matches the parts to the app's sections again. */
  jobNo?: string;
  propertyType?: string;
  originalJobNo?: string | null;
  originalDateText?: string | null;
  originalInspector?: string | null;
  client?: string | null;
  address?: string | null;
  owner?: string | null;
  meta?: BaselineMeta;
  sections?: BaselineSection[];
  checked?: boolean;
}

/** The new inspection a prior report is brought in for. */
export interface NewJob {
  jobNo: string;
  propertyType: string;
}

export const postDilapApi = {
  /** Not sent to an inspector yet. */
  preparing: () => req<{ preparing: OriginalSummary[] }>("/post-dilapidation/preparing").then((d) => d.preparing),
  list: () => req<{ originals: OriginalSummary[] }>("/post-dilapidation/originals").then((d) => d.originals),
  upload: (file: File, job: NewJob) => {
    const form = new FormData();
    form.append("jobNo", job.jobNo);
    form.append("propertyType", job.propertyType);
    form.append("file", file);
    return reqForm<{ original: OriginalSummary }>("/post-dilapidation/originals", form).then((d) => d.original);
  },
  /** Reads the prior report again, from another PDF. */
  replaceFile: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return reqForm<{ original: OriginalSummary }>(`/post-dilapidation/originals/${id}/file`, form).then((d) => d.original);
  },
  /** `report`: what the inspection's report says (postdilap/fromApp.ts), as its page prints it. */
  fromInspection: (inspectionId: string, report: OriginalUpdate, job: NewJob) =>
    req<{ original: OriginalSummary }>("/post-dilapidation/originals/from-inspection", { method: "POST", body: JSON.stringify({ inspectionId, report, ...job }) }).then((d) => d.original),
  /** A copy of a report uploaded before, with the corrections made to it. */
  fromReport: (reportId: string, job: NewJob) =>
    req<{ original: OriginalSummary }>("/post-dilapidation/originals/from-report", { method: "POST", body: JSON.stringify({ reportId, ...job }) }).then((d) => d.original),
  get: (id: string) => req<{ original: Original }>(`/post-dilapidation/originals/${id}`).then((d) => d.original),
  update: (id: string, body: OriginalUpdate) =>
    req<{ original: Original }>(`/post-dilapidation/originals/${id}`, { method: "PATCH", body: JSON.stringify(body) }).then((d) => d.original),
  /** Stores a picture of the site (Public Assets); it is part of the report once the page is saved with it. */
  sitePicture: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return reqForm<{ picture: BaselinePhoto }>(`/post-dilapidation/originals/${id}/site-picture`, form).then((d) => d.picture);
  },
  remove: (id: string) => req<{ deleted: boolean }>(`/post-dilapidation/originals/${id}`, { method: "DELETE" }),
  /** `extras`: for another job compared with the same report. The first one's are on the page, and saved with it. */
  createJob: (id: string, body: { inspectorId: string; jobNo: string; propertyType?: string; extras?: JobExtras }) =>
    req<{ job: { id: string; jobNo: string; status: string } }>(`/post-dilapidation/originals/${id}/jobs`, { method: "POST", body: JSON.stringify(body) }).then((d) => d.job),
  /** One that was sent with the wrong property type, until its inspector has saved something in it. */
  changeJobType: (inspectionId: string, propertyType: string) =>
    req<{ changed: boolean }>(`/post-dilapidation/jobs/${inspectionId}`, { method: "PATCH", body: JSON.stringify({ propertyType }) }),
  inspectors: () => req<{ inspectors: { id: string; name: string | null; email: string }[] }>("/review/inspectors").then((d) => d.inspectors),
};

export const PROPERTY_TYPES = ["Residential House", "Apartment", "Commercial Properties", "Public Assets"];

/** The original a post-dilapidation inspection is compared against, as the review page and the report read it (links signed). */
export interface InspectionOriginal {
  id: string;
  originalJobNo: string | null;
  originalDateText: string | null;
  originalInspector: string | null;
  client: string | null;
  address: string | null;
  owner: string | null;
  meta: BaselineMeta;
  sections: BaselineSection[];
  /** The uploaded PDF itself; null when the prior inspection was done in the app. */
  pdfUrl?: string | null;
}

export const getInspectionOriginal = (inspectionId: string) =>
  req<{ original: InspectionOriginal }>(`/web/inspections/${inspectionId}/original-report`).then((d) => d.original);
