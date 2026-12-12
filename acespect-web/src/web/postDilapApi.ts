import { req, reqForm } from "./api";
import type { BaselineMeta, BaselineSection } from "./postDilapTypes";

/** Office side of Post-Dilapidation: the original reports (uploaded PDFs, split up) and the jobs made from them. */

export type OriginalStatus = "processing" | "failed" | "draft" | "checked";

export interface OriginalSummary {
  id: string;
  source: "pdf" | "app";
  status: OriginalStatus;
  message: string | null;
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
}

export interface OriginalJob {
  id: string;
  jobNo: string | null;
  status: string;
  submittedAt: string | null;
  createdAt: string;
  inspector: { name: string | null } | null;
}

export interface Original extends OriginalSummary {
  owner: string | null;
  pdfUrl: string | null;
  sourceInspectionId: string | null;
  meta: BaselineMeta;
  sections: BaselineSection[];
  jobs: OriginalJob[];
}

export interface OriginalUpdate {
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

export const postDilapApi = {
  list: () => req<{ originals: OriginalSummary[] }>("/post-dilapidation/originals").then((d) => d.originals),
  upload: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return reqForm<{ original: OriginalSummary }>("/post-dilapidation/originals", form).then((d) => d.original);
  },
  fromInspection: (inspectionId: string) =>
    req<{ original: OriginalSummary }>("/post-dilapidation/originals/from-inspection", { method: "POST", body: JSON.stringify({ inspectionId }) }).then((d) => d.original),
  get: (id: string) => req<{ original: Original }>(`/post-dilapidation/originals/${id}`).then((d) => d.original),
  update: (id: string, body: OriginalUpdate) =>
    req<{ original: Original }>(`/post-dilapidation/originals/${id}`, { method: "PATCH", body: JSON.stringify(body) }).then((d) => d.original),
  remove: (id: string) => req<{ deleted: boolean }>(`/post-dilapidation/originals/${id}`, { method: "DELETE" }),
  createJob: (id: string, body: { inspectorId: string; jobNo: string; propertyType?: string }) =>
    req<{ job: { id: string; jobNo: string; status: string } }>(`/post-dilapidation/originals/${id}/jobs`, { method: "POST", body: JSON.stringify(body) }).then((d) => d.job),
  inspectors: () => req<{ inspectors: { id: string; name: string | null; email: string }[] }>("/review/inspectors").then((d) => d.inspectors),
};

/** The app sections an original section can be matched to (the office's dropdown). */
export const APP_SECTIONS: { key: string; label: string; instances?: string[] }[] = [
  { key: "driveway", label: "Driveway" },
  { key: "paving_paths", label: "Paving & Paths" },
  { key: "fences", label: "Fences" },
  { key: "retaining_walls", label: "Retaining Walls" },
  { key: "garage_carport_sheds", label: "Garage / Carport / Sheds" },
  { key: "pool_spa", label: "Pool / Spa" },
  { key: "elevations", label: "Elevations", instances: ["front", "left", "rear", "right"] },
  { key: "roof_chimneys", label: "Roof Covering & Chimneys" },
  { key: "internal_areas", label: "Internal Areas (room)" },
  { key: "notes_defects", label: "Notes / Other" },
];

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
}

export const getInspectionOriginal = (inspectionId: string) =>
  req<{ original: InspectionOriginal }>(`/web/inspections/${inspectionId}/original-report`).then((d) => d.original);
