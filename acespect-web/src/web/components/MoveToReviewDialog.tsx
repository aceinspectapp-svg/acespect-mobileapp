import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Send, X } from "lucide-react";
import { sentFromPhoneAt, type Inspection } from "../mockData";
import { whenInMelbourne } from "../when";

/** What the inspector has done since it was returned: when they last saved, and the sections they changed. (The return is saved too.) */
export function sinceReturned(i: Pick<Inspection, "returned" | "lastSavedAt" | "returnCount" | "sections">): { savedAt: string | null; changed: string[] } {
  const later = !!i.lastSavedAt && !!i.returned && Date.parse(i.lastSavedAt) - Date.parse(i.returned.at) > 5000;
  return { savedAt: later ? i.lastSavedAt! : null, changed: i.sections.filter((s) => !!i.returnCount && s.changedInRound === i.returnCount).map((s) => s.name) };
}

/**
 * An admin sends an inspection for review without waiting for its inspector (`onConfirm` calls the server): one that was returned, or that
 * the inspector sent in from the phone. Says how it stands, because only what reached the server goes with it.
 */
export function MoveToReviewDialog({
  inspection,
  inspectorName,
  reviewerName,
  onConfirm,
  onClose,
}: {
  inspection: Inspection;
  /** Who has it now. */
  inspectorName: string;
  /** Its reviewer, or null when it has none. */
  reviewerName: string | null;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = useRef<HTMLButtonElement>(null);
  const { savedAt, changed } = sinceReturned(inspection);
  const fromPhone = sentFromPhoneAt(inspection);

  useEffect(() => {
    go.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  async function move() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (e) {
      setError((e as Error).message || "The inspection could not be moved to review.");
      setBusy(false);
    }
  }

  return (
    <div
      data-move-dialog=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-dialog-title"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "16px" }}
    >
      <div style={{ background: "white", borderRadius: "12px", width: "100%", maxWidth: "520px", boxShadow: "0 20px 50px rgba(15,23,42,0.25)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "16px 20px", borderBottom: "1px solid #f1f5f9" }}>
          <Send size={18} color="#1d4ed8" />
          <h2 id="move-dialog-title" style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: "#1a2a4a", flex: 1 }}>
            Move {inspection.jobNo || "this inspection"} to review
          </h2>
          <button aria-label="Close" disabled={busy} onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", padding: "4px" }}>
            <X size={16} color="#64748b" />
          </button>
        </div>

        <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: "12px", fontSize: "13px", color: "#374151" }}>
          <p style={{ margin: 0 }}>
            {inspectorName} has not sent it for review yet. Moving it sends it as it is now, and it goes {reviewerName ? `to its reviewer, ${reviewerName}` : "to the unassigned list for a reviewer to take"}.
          </p>
          <div data-move-since="" style={{ background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: "8px", padding: "10px 12px", lineHeight: 1.6 }}>
            {inspection.returned && (
              <>
                <div><b>Returned:</b> {whenInMelbourne(inspection.returned.at)}</div>
                <div><b>Last saved by the inspector since:</b> {savedAt ? whenInMelbourne(savedAt) : "nothing saved"}</div>
                <div><b>Sections changed since:</b> {changed.length ? changed.join(", ") : "none"}</div>
              </>
            )}
            {fromPhone && <div><b>Sent in from the phone:</b> {whenInMelbourne(fromPhone)}</div>}
          </div>
          <div style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "8px", padding: "10px 12px", display: "flex", gap: "8px", color: "#92400e" }}>
            <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: "2px" }} />
            <span>Anything still only on {inspectorName}&rsquo;s phone will not be included, and they can no longer change the inspection. If you are not sure, ask them first.</span>
          </div>
          {error && <p data-move-error="" role="alert" style={{ margin: 0, color: "#b91c1c", fontWeight: 600 }}>{error}</p>}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", padding: "12px 20px", borderTop: "1px solid #f1f5f9", background: "#f8fafc" }}>
          <button disabled={busy} onClick={onClose} style={{ height: "34px", padding: "0 14px", borderRadius: "8px", border: "1px solid #d1d5db", background: "white", cursor: "pointer", fontSize: "13px", fontWeight: 600 }}>
            Cancel
          </button>
          <button
            ref={go}
            data-move-confirm=""
            disabled={busy}
            onClick={move}
            style={{ height: "34px", padding: "0 14px", borderRadius: "8px", border: "none", background: busy ? "#93c5fd" : "#2563eb", color: "white", cursor: busy ? "default" : "pointer", fontSize: "13px", fontWeight: 600 }}
          >
            {busy ? "Moving…" : "Move to review"}
          </button>
        </div>
      </div>
    </div>
  );
}
