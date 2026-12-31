import { statusConfigOf, type Inspection, type StatusParts } from "./mockData";
import type { TableColumn } from "./tableQuery";

/** A status's place in the working order, for sorting by status: being prepared, draft, returned to the inspector, submitted, in review, approved, rejected. */
export function statusRank(i: StatusParts): number {
  if (i.preparing) return { failed: -4, draft: -3, processing: -2, checked: -1 }[i.preparing];
  if (i.status === "draft") return i.returned ? 1 : 0;
  return { submitted: 2, "in-review": 3, approved: 4, rejected: 5 }[i.status] ?? 6;
}

const jobNo: TableColumn<Inspection> = { key: "jobNo", label: "Job No.", text: (i) => i.jobNo, filter: "text" };
const client: TableColumn<Inspection> = { key: "client", label: "Client", text: (i) => i.client, filter: "text" };
/** A post-dilapidation is a Dilapidation, but can be picked out by the Type filter. */
const type: TableColumn<Inspection> = { key: "type", label: "Type", text: (i) => (i.priorReport ? `${i.type} (Post)` : i.type), filter: "choice" };
const status: TableColumn<Inspection> = { key: "status", label: "Status", text: (i) => statusConfigOf(i).label, rank: statusRank, filter: "choice" };
const address = (label: string): TableColumn<Inspection> => ({ key: "address", label, text: (i) => [i.address, i.suburb].filter(Boolean).join(", "), filter: "text" });

/** In place of the inspector's name while a post-dilapidation is being prepared. */
export const NOT_SENT_YET = "Not sent yet";

/** The reviewer's All Inspections list (pages/reviewer/ReviewerInspections.tsx), column for column. */
export function reviewerInspectionColumns(nameOf: (id: string) => string): TableColumn<Inspection>[] {
  return [
    jobNo,
    address("Address & Suburb"),
    client,
    { key: "inspector", label: "Inspector", text: (i) => nameOf(i.inspectorId), filter: "choice" },
    { key: "submitted", label: "Date Submitted", date: (i) => i.submittedAt, filter: "dates" },
    type,
    status,
    { key: "action", label: "Action" },
  ];
}

/** The admin's Inspections list (pages/admin/AdminInspections.tsx), column for column. */
export function adminInspectionColumns(nameOf: (id: string | null) => string): TableColumn<Inspection>[] {
  return [
    jobNo,
    address("Address"),
    client,
    { key: "inspector", label: "Inspector", text: (i) => (i.preparing ? NOT_SENT_YET : nameOf(i.inspectorId)), filter: "choice" },
    { key: "reviewer", label: "Reviewer", text: (i) => nameOf(i.reviewerId), filter: "choice" },
    { key: "date", label: "Date", date: (i) => i.date, filter: "dates" },
    type,
    status,
    { key: "actions", label: "Actions" },
  ];
}
