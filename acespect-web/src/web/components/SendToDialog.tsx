import { useEffect, useRef, useState } from "react";
import { Send, X } from "lucide-react";
import { RETURN_REASON_MAX } from "./ReturnToInspectorDialog";

export interface SendTarget { id: string; name: string; role: "inspector" | "reviewer" }

/** "Sam Lee — Inspector" */
export const targetLabel = (t: SendTarget) => `${t.name} — ${t.role === "inspector" ? "Inspector" : "Reviewer"}`;

/** What happens next, for the chosen person (shown under the dropdown). */
export function sendExplanation(t: SendTarget | undefined, originalInspector: string): string {
  if (!t) return "Choose an inspector or a reviewer.";
  return t.role === "inspector"
    ? `${t.name} gets it as a draft in their app (Returned) and on the web, changes it and sends it for review again; it then comes back to its reviewer. ${originalInspector} stays its inspector on the report and can only read it meanwhile. Only the sections ${t.name} changes need reviewing again.`
    : `It moves to ${t.name}'s queue now (no need to accept it), with every approval kept, and they carry on the review. You can no longer change it.`;
}

/**
 * "Send to…": pass the inspection to another inspector or reviewer, with a reason (required). The list is the server's (active inspectors
 * with Houspect and reviewers, not its own inspector -- that is "Return to inspector" -- nor its reviewer).
 */
export function SendToDialog({
  jobNo, originalInspector, loadTargets, onConfirm, onClose,
}: {
  jobNo: string;
  originalInspector: string;
  loadTargets: () => Promise<SendTarget[]>;
  onConfirm: (target: SendTarget, reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [targets, setTargets] = useState<SendTarget[] | null>(null);
  const [targetId, setTargetId] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const select = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    let live = true;
    loadTargets().then((t) => { if (live) setTargets(t); }, (e) => { if (live) { setTargets([]); setError((e as Error).message || "The list could not be loaded."); } });
    return () => { live = false; };
    // Loaded once, when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    select.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const target = targets?.find((t) => t.id === targetId);
  const trimmed = reason.trim();
  const ready = !!target && !!trimmed && !busy;
  async function send() {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(target!, trimmed);
    } catch (e) {
      setError((e as Error).message || "The inspection could not be sent.");
      setBusy(false);
    }
  }
  const group = (role: SendTarget["role"]) => (targets ?? []).filter((t) => t.role === role);

  return (
    <div
      data-send-dialog=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-dialog-title"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "16px" }}
    >
      <div style={{ background: "white", borderRadius: "12px", width: "100%", maxWidth: "520px", boxShadow: "0 20px 50px rgba(15,23,42,0.25)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "16px 20px", borderBottom: "1px solid #f1f5f9" }}>
          <Send size={18} color="#1d4ed8" />
          <h2 id="send-dialog-title" style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: "#1a2a4a", flex: 1 }}>Send {jobNo || "this inspection"} to…</h2>
          <button aria-label="Close" disabled={busy} onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", padding: "4px" }}>
            <X size={16} color="#64748b" />
          </button>
        </div>

        <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: "12px", fontSize: "13px", color: "#374151" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontWeight: 600 }}>
            Send to
            <select
              ref={select}
              data-send-target=""
              value={targetId}
              disabled={!targets || busy}
              onChange={(e) => setTargetId(e.target.value)}
              style={{ fontFamily: "inherit", fontSize: "13px", fontWeight: 400, padding: "8px 10px", borderRadius: "8px", border: "1px solid #d1d5db" }}
            >
              <option value="">{targets ? "Choose an inspector or reviewer…" : "Loading…"}</option>
              {group("inspector").length > 0 && <optgroup label="Inspectors">{group("inspector").map((t) => <option key={t.id} value={t.id}>{targetLabel(t)}</option>)}</optgroup>}
              {group("reviewer").length > 0 && <optgroup label="Reviewers">{group("reviewer").map((t) => <option key={t.id} value={t.id}>{targetLabel(t)}</option>)}</optgroup>}
            </select>
          </label>
          <p data-send-explanation="" style={{ margin: 0, color: "#475569" }}>{sendExplanation(target, originalInspector)}</p>

          <label style={{ display: "flex", flexDirection: "column", gap: "6px", fontWeight: 600 }}>
            Reason
            <textarea
              data-send-reason=""
              value={reason}
              maxLength={RETURN_REASON_MAX}
              onChange={(e) => setReason(e.target.value)}
              rows={4}
              placeholder="For example: Sam knows this site, please finish the Fences section."
              style={{ fontFamily: "inherit", fontSize: "13px", fontWeight: 400, padding: "8px 10px", borderRadius: "8px", border: "1px solid #d1d5db", resize: "vertical" }}
            />
          </label>

          {error && <p data-send-error="" role="alert" style={{ margin: 0, color: "#b91c1c", fontWeight: 600 }}>{error}</p>}
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", padding: "12px 20px", borderTop: "1px solid #f1f5f9", background: "#f8fafc" }}>
          <button disabled={busy} onClick={onClose} style={{ height: "34px", padding: "0 14px", borderRadius: "8px", border: "1px solid #d1d5db", background: "white", cursor: "pointer", fontSize: "13px", fontWeight: 600 }}>
            Cancel
          </button>
          <button
            data-send-confirm=""
            disabled={!ready}
            onClick={send}
            style={{ height: "34px", padding: "0 14px", borderRadius: "8px", border: "none", background: ready ? "#1d4ed8" : "#93c5fd", color: "white", cursor: ready ? "pointer" : "default", fontSize: "13px", fontWeight: 600 }}
          >
            {busy ? "Sending…" : target ? `Send to ${target.name}` : "Send"}
          </button>
        </div>
      </div>
    </div>
  );
}
