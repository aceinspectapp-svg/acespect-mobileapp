import { anatomy, plainText, splitLines } from "../textEdits";
import { changeLabel, resubmissionText, REVIEW_STATUS_WORDS, type PreviousReview, type Resubmission } from "../reviewRound";

/** The review page's banner when the inspector has sent a returned inspection back: who, which round, what changed. */
export function ResubmittedBanner({ resubmission }: { resubmission: Resubmission }) {
  return (
    <div data-resubmitted-banner="" role="status" style={{ flexShrink: 0, background: "#eff6ff", borderBottom: "1px solid #bfdbfe", padding: "8px 24px", fontSize: "12px", color: "#1e3a8a" }}>
      <strong>{resubmissionText(resubmission)}</strong>
      {" · "}
      {new Date(resubmission.at).toLocaleString("en-AU", { timeZone: "Australia/Melbourne", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" })}
      {resubmission.changed.length || resubmission.added.length ? <>. Only those sections need reviewing again; the rest keep their review.</> : <>. Every section keeps its review.</>}
    </div>
  );
}

/** "Changed in round 2" / "New in round 2" next to a section's name. */
export function ChangedBadge({ mark, round }: { mark: "changed" | "new"; round: number }) {
  return (
    <span data-changed-badge={mark} style={{ display: "inline-block", marginLeft: "6px", padding: "1px 6px", borderRadius: "999px", fontSize: "10px", fontWeight: 700, background: mark === "new" ? "#dcfce7" : "#fef3c7", color: mark === "new" ? "#166534" : "#92400e", whiteSpace: "nowrap" }}>
      {changeLabel(mark, round)}
    </span>
  );
}

/** "N changed" on an inspection in a list. */
export function ChangedCount({ count }: { count: number }) {
  if (!count) return null;
  return (
    <span data-changed-count="" title="Sections the inspector changed since the last review, still to review" style={{ display: "inline-block", marginLeft: "6px", padding: "1px 6px", borderRadius: "999px", fontSize: "10px", fontWeight: 700, background: "#fef3c7", color: "#92400e", whiteSpace: "nowrap" }}>
      {count} changed
    </span>
  );
}

function TextColumn({ title, text, testId }: { title: string; text: string; testId: string }) {
  // Read as the editor reads it: the words of each sentence; a condition or heading by its name; where photos print is not text.
  const lines = splitLines(text)
    .map((l) => anatomy(l))
    .filter((a) => a.kind !== "photos")
    .map((a) => (a.editable ? a.text : a.label ?? ""))
    .filter(Boolean);
  return (
    <div data-compare-column={testId} style={{ flex: 1, minWidth: 0, background: "white", border: "1px solid #e5e7eb", borderRadius: "8px", padding: "10px 12px" }}>
      <p style={{ margin: "0 0 6px", fontSize: "11px", fontWeight: 700, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.04em" }}>{title}</p>
      {lines.length ? lines.map((l, i) => <p key={i} style={{ margin: "0 0 6px", fontSize: "12px", color: "#1f2937", lineHeight: 1.5 }}>{plainText(l)}</p>) : <p style={{ margin: 0, fontSize: "12px", color: "#94a3b8" }}>(no text)</p>}
    </div>
  );
}

/**
 * A section the inspector changed after the reviewer had it: the text written from the inspector's NEW answers next to the text the
 * reviewer had, so the reviewer sees what changed and starts from either, then edits and approves it. The report is blocked until they do.
 */
export function ChangedSectionCompare({
  round, previous, newText, newWithEdits, busy, onUse,
}: {
  round: number;
  previous: PreviousReview;
  /** Written from the inspector's new answers, nothing of the reviewer's in it. */
  newText: string;
  /** The same with the reviewer's earlier edits put back where their sentences still exist (null when there are none to put back). */
  newWithEdits: string | null;
  busy: boolean;
  onUse: (text: string) => void;
}) {
  const btn = { padding: "6px 10px", borderRadius: "8px", border: "1px solid #cbd5e1", background: "white", fontSize: "12px", fontWeight: 600, color: "#1e293b", cursor: busy ? "wait" : "pointer" } as const;
  return (
    <div data-changed-compare="" style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "10px", padding: "12px" }}>
      <p style={{ margin: "0 0 4px", fontSize: "12px", fontWeight: 700, color: "#92400e" }}>Changed in round {round} — review it again</p>
      <p style={{ margin: "0 0 10px", fontSize: "12px", color: "#78350f" }}>
        The inspector changed this section after you reviewed it (it was {REVIEW_STATUS_WORDS[previous.reviewStatus] ?? "reviewed"}). Your comment and text edits are kept.
        Start from either text, edit it, then approve the section. It is not printed until you do.
      </p>
      <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
        <TextColumn title="New text (from the inspector's new answers)" text={newText} testId="new" />
        <TextColumn title="Your previous text" text={previous.reportText} testId="previous" />
      </div>
      <div style={{ display: "flex", gap: "8px", marginTop: "10px", flexWrap: "wrap" }}>
        <button type="button" data-use-text="new" disabled={busy} style={btn} onClick={() => onUse(newText)}>Start from the new text</button>
        {newWithEdits !== null && newWithEdits !== newText && (
          <button type="button" data-use-text="new-with-edits" disabled={busy} style={btn} onClick={() => onUse(newWithEdits)}>New text with my edits</button>
        )}
        <button type="button" data-use-text="previous" disabled={busy} style={btn} onClick={() => onUse(previous.reportText)}>Start from my previous text</button>
      </div>
    </div>
  );
}
