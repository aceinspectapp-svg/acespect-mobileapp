import { isReturned, sentFromPhoneAt, type Inspection } from "./mockData";

/**
 * The reviewer dashboard's three lists from the one list the server sends: what the reviewer holds, what nobody holds yet (free to take),
 * and what other reviewers hold (shown without details). Drafts never reach reviewers; they are left out here as well -- except one this
 * reviewer returned to its inspector, which stays in their own list (marked "Returned to inspector") until it comes back.
 */
export function splitReviewerQueue(inspections: Inspection[], myId: string) {
  const live = inspections.filter((i) => i.status !== "draft");
  return {
    mine: inspections.filter((i) => i.reviewerId === myId && (i.status !== "draft" || !!i.returned)),
    unassigned: live.filter((i) => !i.reviewerId),
    others: live.filter((i) => !!i.reviewerId && i.reviewerId !== myId),
  };
}

/** Whether this person may edit/approve the inspection: its assigned reviewer, or an admin. Mirrors the server's rule (the server enforces it). */
export function canEditInspection(user: { id: string; role: string } | null | undefined, inspection: Pick<Inspection, "reviewerId">): boolean {
  if (!user) return false;
  if (user.role === "admin") return true;
  return user.role === "reviewer" && inspection.reviewerId === user.id;
}

/**
 * Whether this person may send the inspection for review in its inspector's place: an admin, for one that was returned or that the inspector
 * sent in from the phone. One still being done stays with its inspector. Mirrors the server's rule (the server enforces it).
 */
export function canMoveToReview(user: { id: string; role: string } | null | undefined, inspection: Pick<Inspection, "status" | "returned" | "submittedFromPhoneAt">): boolean {
  return user?.role === "admin" && (isReturned(inspection) || !!sentFromPhoneAt(inspection));
}

/**
 * Whether this person may send the inspection back to its inspector: its assigned reviewer, or an admin, once it has been sent for review
 * and while no final report has been uploaded. Mirrors the server's rule (the server enforces it).
 */
export function canReturnToInspector(user: { id: string; role: string } | null | undefined, inspection: Pick<Inspection, "reviewerId" | "status">, locked: boolean): boolean {
  return inspection.status !== "draft" && !locked && canEditInspection(user, inspection);
}
