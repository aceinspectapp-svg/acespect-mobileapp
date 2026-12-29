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
  /** The inspector who had it, when somebody else ended their turn: an admin moved it to review, or it was handed back. */
  from?: HistoryPerson | null;
  reason: string;
  changes: {
    changed?: { key: string; name: string; previous?: PreviousReview | null }[];
    added?: { key: string; name: string }[];
    removed?: { key: string; name: string; reviewStatus?: string }[];
    revisions?: { key: string; name: string; comment: string }[];
  };
  at: string;
}

export interface RoundEditor { round: number; by: HistoryPerson | null; changed: string[]; added: string[]; removed: string[]; at: string }

/** Who did what, always shown on the inspection (admins and reviewers). */
export interface InspectionPeople {
  originalInspector: HistoryPerson | null;
  /** While it is a draft: who has it now (the original inspector, or the one it was sent to). */
  withInspector: HistoryPerson | null;
  originalReviewer: HistoryPerson | null;
  currentReviewer: HistoryPerson | null;
  /** Each time it was sent back for review: by whom, with the sections they changed. */
  editors: RoundEditor[];
}

export interface InspectionHistory { round: number; people?: InspectionPeople; events: HistoryEvent[] }

const list = (label: string, names: string[] | undefined) => (names?.length ? `${label} — ${names.join(", ")}` : "");
const changesText = (c: { changed?: string[]; added?: string[]; removed?: string[] }) =>
  [list("changed", c.changed), list("new", c.added), list("removed", c.removed)].filter(Boolean).join("; ") || "no sections changed";

/** One line of the history panel (the time is shown beside it). */
export function historyLine(e: HistoryEvent): string {
  const by = e.by?.name ?? "Someone";
  const to = e.to?.name ?? "someone";
  const why = e.reason ? `: ${e.reason}` : "";
  const c = e.changes ?? {};
  switch (e.kind) {
    case "RETURNED": return `Round ${e.round} · Returned to ${to} by ${by}${why}`;
    case "SENT_TO_INSPECTOR": return `Round ${e.round} · Sent to ${to} (inspector) by ${by}${why}`;
    case "SENT_TO_REVIEWER": return `Round ${e.round} · Passed to ${to} (reviewer) by ${by}${why}`;
    case "HANDED_BACK": return `Round ${e.round} · Handed back to ${to}${why}`;
    case "RESUBMITTED": return `Round ${e.round} · ${e.from ? `Moved to review by ${by} (it was with ${e.from.name})` : `Sent back for review by ${by}`}: ${changesText({ changed: (c.changed ?? []).map((x) => x.name), added: (c.added ?? []).map((x) => x.name), removed: (c.removed ?? []).map((x) => x.name) })}`;
    default: return `Round ${e.round} · ${e.kind}`;
  }
}

/** The header's who-is-who: [label, value] pairs. Other inspectors are listed with the sections they changed in each round. */
export function peopleLines(p: InspectionPeople): [string, string][] {
  const out: [string, string][] = [["Inspector", `${p.originalInspector?.name ?? "—"} (on the report)`]];
  if (p.withInspector && p.withInspector.id !== p.originalInspector?.id) out.push(["Now with", `${p.withInspector.name} (inspector)`]);
  const others = p.editors.filter((e) => e.by && e.by.id !== p.originalInspector?.id);
  if (others.length) out.push(["Other inspectors", others.map((e) => `${e.by!.name}, round ${e.round}: ${changesText(e)}`).join(" · ")]);
  out.push(["Reviewer", p.currentReviewer?.name ?? "unassigned"]);
  if (p.originalReviewer && p.originalReviewer.id !== p.currentReviewer?.id) out.push(["First reviewer", p.originalReviewer.name]);
  return out;
}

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
  /** An admin moved it to review: the inspector who had it. */
  from?: string;
  at: string;
  changed: string[];
  added: string[];
  removed: string[];
  addedKeys: Set<string>;
}

/** The latest "sent back for review" of the current round, or null (never returned, or with the inspector right now). */
export function latestResubmission(history: InspectionHistory | null | undefined): Resubmission | null {
  if (!history?.round) return null;
  // The latest event that starts or ends a round (a pass to another reviewer, or a hand-back, does neither).
  const last = [...history.events].reverse().find((e) => e.kind === "RESUBMITTED" || e.kind === "RETURNED" || e.kind === "SENT_TO_INSPECTOR");
  if (!last || last.kind !== "RESUBMITTED" || last.round !== history.round) return null;
  const c = last.changes ?? {};
  return {
    round: last.round,
    by: last.by?.name ?? "The inspector",
    ...(last.from ? { from: last.from.name } : {}),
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
  return `${r.from ? `Moved to review by ${r.by} (it was with ${r.from})` : `Resubmitted by ${r.by}`}, round ${r.round}: ${parts.length ? parts.join("; ") : "no sections changed"}`;
}

/** What the reviewer had on a section before the inspector changed it in the current round (null when there is nothing to compare). */
export function previousFor(section: { changedInRound?: number | null; previousReview?: PreviousReview | null }, round: number | undefined): PreviousReview | null {
  const p = section.previousReview;
  return round && p && section.changedInRound === round && p.round === round ? p : null;
}

export const REVIEW_STATUS_WORDS: Record<PreviousReview["reviewStatus"], string> = { PENDING: "pending", APPROVED: "approved", REVISION_REQUESTED: "revision requested" };
