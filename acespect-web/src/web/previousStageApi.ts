import { req, reqForm } from "./api";
import type { ClientIssue, PrevItem, PrevSource, PreviousStageForInspector, PreviousStageStatus, PreviousStageTarget } from "./previousStage/types";

/** Office side of Previous stage details (Construction Stage): upload, check, mark checked. */

export interface PreviousStageSummary {
  id: string;
  target: PreviousStageTarget;
  status: PreviousStageStatus;
  message: string | null;
  fileName: string | null;
  fileType: "pdf" | "docx" | null;
  source: PrevSource;
  defectCount: number;
  noteCount: number;
  clientIssueCount: number;
  photoCount: number;
  version: number;
  linkedInspectionId: string | null;
  linkedAt: string | null;
  checkedAt: string | null;
  createdAt: string;
  updatedAt: string;
  linkedJob?: { jobNo: string | null; address: string | null; inspector: string | null } | null;
}

export interface PreviousStageReportFull extends PreviousStageSummary {
  fileUrl: string | null;
  clientText: string;
  readInfo: { closedCarried?: number; standardNotes?: number };
  defects: PrevItem[];
  notes: PrevItem[];
  clientIssues: ClientIssue[];
  linkedJob: { id: string; jobNo: string | null; address: string | null; status: string; inspector: string | null } | null;
  inspectorStarted: boolean;
}

export interface PreviousStageUpdate {
  target?: PreviousStageTarget;
  source?: PrevSource;
  defects?: PrevItem[];
  notes?: PrevItem[];
  clientText?: string;
  clientIssues?: ClientIssue[];
  checked?: boolean;
}

export const previousStageApi = {
  list: () => req<{ reports: PreviousStageSummary[] }>("/previous-stage/reports").then((d) => d.reports),
  /** `inspectionId`: the job the office has just made for that stage ("New inspection"), which the report then belongs to at once. */
  create: (target: PreviousStageTarget, file: File | null, clientText: string, inspectionId?: string) => {
    const form = new FormData();
    form.append("target", target);
    if (inspectionId) form.append("inspectionId", inspectionId);
    if (clientText.trim()) form.append("clientText", clientText);
    if (file) form.append("file", file);
    return reqForm<{ report: PreviousStageSummary }>("/previous-stage/reports", form).then((d) => d.report);
  },
  get: (id: string) => req<{ report: PreviousStageReportFull }>(`/previous-stage/reports/${id}`).then((d) => d.report),
  update: (id: string, body: PreviousStageUpdate) =>
    req<{ report: PreviousStageReportFull }>(`/previous-stage/reports/${id}`, { method: "PATCH", body: JSON.stringify(body) }).then((d) => d.report),
  split: (text: string) => req<{ clientIssues: ClientIssue[] }>("/previous-stage/split-client-issues", { method: "POST", body: JSON.stringify({ text }) }).then((d) => d.clientIssues),
  unlink: (id: string) => req<{ report: PreviousStageReportFull }>(`/previous-stage/reports/${id}/unlink`, { method: "POST" }).then((d) => d.report),
  remove: (id: string) => req<{ deleted: boolean }>(`/previous-stage/reports/${id}`, { method: "DELETE" }),
  /** The checked report linked to an inspection (web editor and review page); null when none. */
  forInspection: (inspectionId: string) =>
    req<{ report: PreviousStageForInspector | null }>(`/web/inspections/${inspectionId}/previous-stage`).then((d) => d.report),
};
