import { useEffect, useRef } from "react";
import { AlertTriangle, X } from "lucide-react";

/**
 * Shown when Submit is pressed with whole sections not started: names them, and only sends the inspection when the inspector says to send
 * it without them (some jobs leave a section out on purpose). Going back is the default button.
 */
export function MissingSectionsDialog({ names, notChecked = false, onSendAnyway, onClose }: {
  names: string[];
  /** The original report of a post-dilapidation did not load, so its sections could not be compared. */
  notChecked?: boolean;
  onSendAnyway: () => void;
  /** Back to the inspection; nothing is sent. */
  onClose: () => void;
}) {
  const back = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    back.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      data-missing-dialog=""
      role="dialog"
      aria-modal="true"
      aria-labelledby="missing-dialog-title"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "16px" }}
    >
      <div style={{ background: "white", borderRadius: "12px", width: "100%", maxWidth: "520px", boxShadow: "0 20px 50px rgba(15,23,42,0.25)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "16px 20px", borderBottom: "1px solid #f1f5f9" }}>
          <AlertTriangle size={18} color="#b45309" />
          <h2 id="missing-dialog-title" style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: "#1a2a4a", flex: 1 }}>
            {names.length > 0 ? `${names.length} section${names.length === 1 ? "" : "s"} not started` : "Sections could not be checked"}
          </h2>
          <button aria-label="Close" onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", padding: "4px" }}>
            <X size={16} color="#64748b" />
          </button>
        </div>

        <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: "12px", fontSize: "13px", color: "#374151" }}>
          {names.length > 0 && (
            <>
              <p style={{ margin: 0 }}>Nothing has been filled in for:</p>
              <ul style={{ margin: 0, padding: "10px 12px 10px 30px", background: "#fffbeb", border: "1px solid #fde68a", borderRadius: "8px", color: "#92400e", fontWeight: 600, maxHeight: "40vh", overflowY: "auto" }}>
                {names.map((n, i) => <li key={i}>{n}</li>)}
              </ul>
            </>
          )}
          {notChecked && <p style={{ margin: 0 }}>The original report could not be loaded, so its sections could not be compared with this inspection.</p>}
          <p style={{ margin: 0 }}>
            {names.length > 0 ? `If you send it now, the report will not cover ${names.length === 1 ? "this section" : "these sections"}. ` : ""}
            You will not be able to edit the inspection after sending it.
          </p>
        </div>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", padding: "12px 20px", borderTop: "1px solid #f1f5f9", background: "#f8fafc" }}>
          <button
            data-missing-send=""
            onClick={onSendAnyway}
            style={{ height: "34px", padding: "0 14px", borderRadius: "8px", border: "1px solid #d1d5db", background: "white", cursor: "pointer", fontSize: "13px", fontWeight: 600 }}
          >
            {names.length > 0 ? "Send without them" : "Send anyway"}
          </button>
          <button
            ref={back}
            data-missing-back=""
            onClick={onClose}
            style={{ height: "34px", padding: "0 14px", borderRadius: "8px", border: "none", background: "#2563eb", color: "white", cursor: "pointer", fontSize: "13px", fontWeight: 600 }}
          >
            {names.length > 0 ? "Go back and fill them in" : "Go back"}
          </button>
        </div>
      </div>
    </div>
  );
}
