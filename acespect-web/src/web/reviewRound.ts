/**
 * Review rounds on the review page and in the lists (no React; tested in tests/keep-review-on-resubmit.test.mjs).
 *
 * When the inspector sends a returned inspection back, only the sections they changed (or added) go back to "pending", marked with the
 * round (the server's inspections.returnCount, see backend modules/inspections/sectionMerge.ts); the rest keep their review. The server's
 * history (GET /web/inspections/:id/history) says who sent it back, when, and which sections changed, were added or were removed.
 */

export interface PreviousReview {
  round: number;
  reviewStatus: "PENDING" | "APPROVED" | "REVISION_REQUESTED";
  reviewComment: string;
  reportText: string;
  textEdits?: unknown;
  at: string;
}

export interface HistoryPerson { id: string; name: string; role: string }

export interface HistoryEvent {
  id: string;
  round: number;
  kind: "RETURNED" | "RESUBMITTED" | string;
  by: HistoryPerson | null;
  to: HistoryPerson | null;
  reason: string;
  changes: {
    changed?: { key: string; name: string; previous?: PreviousReview | null }[];
    added?: { key: string; name: string }[];
    removed?: { key: string; name: string; reviewStatus?: string }[];
    revisions?: { key: string; name: string; comment: string }[];
  };
  at: string;
}

export interface InspectionHistory { round: number; events: HistoryEvent[] }

interface RoundSection { key?: string; id: string; changedInRound?: number | null; reviewStatus: string }

/** "changed" / "new" when the inspector changed or added this section in the inspection's current round, else null. */
export function changeMark(section: RoundSection, round: number | undefined, addedKeys?: ReadonlySet<string>): "changed" | "new" | null {
  if (!round || !section.changedInRound || section.changedInRound !== round) return null;
  return addedKeys?.has(section.key ?? section.id) ? "new" : "changed";
}

/** The badge text: "Changed in round 2" / "New in round 2". */
export function changeLabel(mark: "changed" | "new", round: number): string {
  return `${mark === "new" ? "New" : "Changed"} in round ${round}`;
}

/** Sections changed or added in the current round that still need the reviewer (for the "N changed" mark in the lists). */
export function changedToReview(inspection: { status: string; returnCount?: number; sections: RoundSection[] }): number {
  if (inspection.status === "draft" || !inspection.returnCount) return 0;
  return inspection.sections.filter((s) => s.changedInRound === inspection.returnCount && s.reviewStatus !== "approved").length;
}

export interface Resubmission {
  round: number;
  by: string;
  at: string;
  changed: string[];
  added: string[];
  removed: string[];
  addedKeys: Set<string>;
}

/** The latest "sent back for review" of the current round, or null (never returned, or with the inspector right now). */
export function latestResubmission(history: InspectionHistory | null | undefined): Resubmission | null {
  if (!history?.round) return null;
  const last = [...history.events].reverse().find((e) => e.kind === "RESUBMITTED" || e.kind === "RETURNED");
  if (!last || last.kind !== "RESUBMITTED" || last.round !== history.round) return null;
  const c = last.changes ?? {};
  return {
    round: last.round,
    by: last.by?.name ?? "The inspector",
    at: last.at,
    changed: (c.changed ?? []).map((x) => x.name),
    added: (c.added ?? []).map((x) => x.name),
    removed: (c.removed ?? []).map((x) => x.name),
    addedKeys: new Set((c.added ?? []).map((x) => x.key)),
  };
}

/** "Resubmitted by Sam Lee, round 2: changed — Fences, Elevations; new — Garage; removed — Pool / Spa" */
export function resubmissionText(r: Resubmission): string {
  const parts = [
    r.changed.length ? `changed — ${r.changed.join(", ")}` : "",
    r.added.length ? `new — ${r.added.join(", ")}` : "",
    r.removed.length ? `removed — ${r.removed.join(", ")}` : "",
  ].filter(Boolean);
  return `Resubmitted by ${r.by}, round ${r.round}: ${parts.length ? parts.join("; ") : "no sections changed"}`;
}

/** What the reviewer had on a section before the inspector changed it in the current round (null when there is nothing to compare). */
export function previousFor(section: { changedInRound?: number | null; previousReview?: PreviousReview | null }, round: number | undefined): PreviousReview | null {
  const p = section.previousReview;
  return round && p && section.changedInRound === round && p.round === round ? p : null;
}

export const REVIEW_STATUS_WORDS: Record<PreviousReview["reviewStatus"], string> = { PENDING: "pending", APPROVED: "approved", REVISION_REQUESTED: "revision requested" };
