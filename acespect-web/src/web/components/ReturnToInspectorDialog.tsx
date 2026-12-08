import { useEffect, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";

export const RETURN_REASON_MAX = 2000;

/** The sections the reviewer marked "Revision requested", with their comments: listed in the dialog and sent to the inspector. */
export interface RevisionNote { name: string; comment: string }

/**
 * Asks the reviewer why the inspection is going back to its inspector, then sends it (`onConfirm` calls the server). The reason is
 * required; the sections already marked "Revision requested" are shown so the reviewer can see what the inspector will be told to fix.
 */
export function ReturnToInspectorDialog({
  jobNo,
  inspectorName,
  revisions,
  onConfirm,
  onClose,
}: {
  jobNo: string;
  inspectorName: string;
  revisions: RevisionNote[];
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const trimmed = reason.trim();
  async function send() {
    if (!trimmed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(trimmed);
    } catch (e) {
      setError((e as Error).message || "The inspection could not be returned.");
      setBusy(false);
    }
  }

  return (
    <div
      data-return-dialog=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="return-dialog-title"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "16px" }}
    >
      <div style={{ background: "white", borderRadius: "12px", width: "100%", maxWidth: "520px", boxShadow: "0 20px 50px rgba(15,23,42,0.25)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "16px 20px", borderBottom: "1px solid #f1f5f9" }}>
          <RotateCcw size={18} color="#9a3412" />
          <h2 id="return-dialog-title" style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: "#1a2a4a", flex: 1 }}>
            Return {jobNo || "this inspection"} to {inspectorName}
          </h2>
          <button aria-label="Close" disabled={busy} onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", padding: "4px" }}>
            <X size={16} color="#64748b" />
          </button>
        </div>

        <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: "12px", fontSize: "13px", color: "#374151" }}>
          <p style={{ margin: 0 }}>
            It goes back to the inspector as a draft so they can correct it on the web or in the app. You can read it but not change it until they
            send it for review again, and then it comes straight back to you.
          </p>

          {revisions.length > 0 && (
            <div data-return-revisions="" style={{ background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "8px", padding: "10px 12px" }}>
              <strong style={{ color: "#92400e" }}>Sections marked “Revision requested” (sent with your reason):</strong>
              <ul style={{ margin: "6px 0 0", paddingLeft: "18px" }}>
                {revisions.map((r) => (
                  <li key={r.name}>{r.name}{r.comment ? `: ${r.comment}` : ""}</li>
                ))}
              </ul>
            </div>
          )}

          <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontWeight: 600 }}>
            What needs to be fixed?
            <textarea
              ref={box}
              data-return-reason=""
              value={reason}
              maxLength={RETURN_REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              rows={5}
              placeholder="For example: the driveway photos are blurry, please retake them; the job number is wrong."
              style={{ fontFamily: "inherit", fontSize: "13px", fontWeight: 400, padding: "8px 10px", borderRadius: "8px", border: "1px solid #d1d5db", resize: "vertical" }}
            />
          </label>

          {error && <p data-return-error="" role="alert" style={{ margin: 0, color: "#b91c1c", fontWeight: 600 }}>{error}</p>}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", padding: "12px 20px", borderTop: "1px solid #f1f5f9", background: "#f8fafc" }}>
          <button disabled={busy} onClick={onClose} style={{ height: "34px", padding: "0 14px", borderRadius: "8px", border: "1px solid #d1d5db", background: "white", cursor: "pointer", fontSize: "13px", fontWeight: 600 }}>
            Cancel
          </button>
          <button
            data-return-confirm=""
            disabled={!trimmed || busy}
            onClick={send}
            style={{ height: "34px", padding: "0 14px", borderRadius: "8px", border: "none", background: !trimmed || busy ? "#fdba74" : "#c2410c", color: "white", cursor: !trimmed || busy ? "default" : "pointer", fontSize: "13px", fontWeight: 600 }}
          >
            {busy ? "Returning…" : "Return to inspector"}
          </button>
        </div>
      </div>
    </div>
  );
}
