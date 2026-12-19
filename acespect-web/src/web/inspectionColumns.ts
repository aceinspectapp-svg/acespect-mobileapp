import { statusConfigOf, type Inspection } from "./mockData";
import type { TableColumn } from "./tableQuery";

/** A status's place in the working order, for sorting by status: draft, returned to the inspector, submitted, in review, approved, rejected. */
export function statusRank(i: Pick<Inspection, "status" | "returned">): number {
  if (i.status === "draft") return i.returned ? 1 : 0;
  return { submitted: 2, "in-review": 3, approved: 4, rejected: 5 }[i.status] ?? 6;
}

const jobNo: TableColumn<Inspection> = { key: "jobNo", label: "Job No.", text: (i) => i.jobNo, filter: "text" };
const client: TableColumn<Inspection> = { key: "client", label: "Client", text: (i) => i.client, filter: "text" };
const type: TableColumn<Inspection> = { key: "type", label: "Type", text: (i) => i.type, filter: "choice" };
const status: TableColumn<Inspection> = { key: "status", label: "Status", text: (i) => statusConfigOf(i).label, rank: statusRank, filter: "choice" };
const address = (label: string): TableColumn<Inspection> => ({ key: "address", label, text: (i) => [i.address, i.suburb].filter(Boolean).join(", "), filter: "text" });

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
    { key: "inspector", label: "Inspector", text: (i) => nameOf(i.inspectorId), filter: "choice" },
    { key: "reviewer", label: "Reviewer", text: (i) => nameOf(i.reviewerId), filter: "choice" },
    { key: "date", label: "Date", date: (i) => i.date, filter: "dates" },
    type,
    status,
    { key: "actions", label: "Actions" },
  ];
}
