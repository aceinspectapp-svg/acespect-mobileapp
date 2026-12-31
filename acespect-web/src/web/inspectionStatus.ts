import { isReturned, PREPARING_STATUS, RETURNED_STATUS, STATUS_CONFIG, type Inspection } from "./mockData";

/**
 * What the inspections lists are filtered by and the dashboards count. Both come from here, so a count on a dashboard and the list it
 * opens are always the same inspections. The status itself is worked out by the server (backend modules/web/shownStatus.ts).
 */
export type StatusFilter = "all" | "preparing" | "draft" | "returned" | "submitted" | "in-review" | "approved" | "revision" | "unassigned";

type Listed = Pick<Inspection, "status" | "returned" | "sections" | "reviewerId" | "preparing">;

export function matchesStatus(i: Listed, filter: StatusFilter): boolean {
  // Still being prepared by an admin (preparing.ts): no inspector has it yet, so it is in none of the statuses of an inspection.
  if (i.preparing) return filter === "all" || filter === "preparing";
  switch (filter) {
    case "all": return true;
    case "preparing": return false;
    // A returned inspection is stored as a draft, but it is not one: it is waiting for its inspector to correct it.
    case "draft": return i.status === "draft" && !isReturned(i);
    case "returned": return isReturned(i);
    // Not a status: a section its reviewer has marked "Revision" (sent back or not).
    case "revision": return i.sections.some((s) => s.reviewStatus === "revision-requested");
    // Nor is this: sent for review, and no reviewer has it (reviewerQueue.ts), however far its review got.
    case "unassigned": return i.status !== "draft" && !i.reviewerId;
    default: return i.status === filter;
  }
}

export const withStatus = <T extends Listed>(list: readonly T[], filter: StatusFilter): T[] => list.filter((i) => matchesStatus(i, filter));
export const countStatus = (list: readonly Listed[], filter: StatusFilter): number => withStatus(list, filter).length;

export interface StatusTab {
  key: StatusFilter;
  label: string;
  /** What it means, shown on hover and under the dashboards' counts. */
  hint: string;
}

const TAB = {
  preparing: { key: "preparing", label: "To prepare", hint: "Not sent to an inspector yet" },
  draft: { key: "draft", label: "Draft", hint: "Not sent for review yet" },
  returned: { key: "returned", label: "Returned", hint: "Back with the inspector" },
  submitted: { key: "submitted", label: "Submitted", hint: "Awaiting a reviewer" },
  inReview: { key: "in-review", label: "In Review", hint: "Currently being reviewed" },
  approved: { key: "approved", label: "Approved", hint: "Every section approved" },
  revision: { key: "revision", label: "Needs Revision", hint: "Has a section marked for revision" },
} as const satisfies Record<string, StatusTab>;

/** The admin's Inspections page, and the counts at the top of the admin dashboard. */
export const ADMIN_TABS: readonly StatusTab[] = [{ key: "all", label: "All", hint: "All time" }, TAB.preparing, TAB.draft, TAB.returned, TAB.submitted, TAB.inReview, TAB.approved];
/** The reviewer's Inspections page. One a reviewer has is never "Submitted", so in its place: the ones nobody has taken yet. */
export const REVIEWER_TABS: readonly StatusTab[] = [
  { key: "all", label: "All", hint: "Assigned to you" },
  { key: "unassigned", label: "Unassigned", hint: "Waiting for a reviewer" },
  TAB.inReview, TAB.approved, TAB.returned, TAB.revision,
];
export const INSPECTOR_TABS: readonly StatusTab[] = [{ key: "all", label: "All", hint: "All your inspections" }, TAB.draft, { ...TAB.returned, hint: "Sent back to you to correct" }, TAB.submitted, TAB.inReview, TAB.approved];

/** The colours of a status, as its badge has them (mockData.ts); one that is not a status has the portal's own. */
export function statusColors(key: StatusFilter): { color: string; bg: string } {
  switch (key) {
    case "preparing": return PREPARING_STATUS.draft;
    case "returned": return RETURNED_STATUS;
    case "all": case "revision": case "unassigned": return { color: "#1a2a4a", bg: "#f1f5f9" };
    default: return STATUS_CONFIG[key];
  }
}

/** Where the header sort and filters of each role's list are kept for the visit (TableHeaderControls' useTableQuery). */
export const LIST_TABLE_KEY = { admin: "acespect.table.admin-inspections", reviewer: "acespect.table.reviewer-inspections" } as const;

/** The inspections page of a role, showing one status. */
export function statusListPath(role: "admin" | "reviewer", filter: StatusFilter): string {
  return `/${role}/inspections${filter === "all" ? "" : `?status=${filter}`}`;
}

/** The status in a list page's address, when the page has a tab for it; otherwise every inspection. */
export function statusFromAddress(asked: string | null, tabs: readonly StatusTab[]): StatusFilter {
  return tabs.find((t) => t.key === asked)?.key ?? "all";
}
