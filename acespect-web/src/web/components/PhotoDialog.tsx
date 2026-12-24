import { useEffect, type CSSProperties, type ReactNode } from "react";

/** A small dialog over the photo tools; Esc or a click beside it closes it. */
export function PhotoDialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={title} data-photo-dialog="" style={{ position: "fixed", inset: 0, zIndex: 1300, background: "rgba(15,23,42,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px" }} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div style={{ background: "white", borderRadius: "12px", padding: "18px 20px", width: "min(460px, 100%)", boxShadow: "0 20px 50px rgba(0,0,0,0.3)" }}>
        <h3 style={{ margin: "0 0 10px", fontSize: "15px", color: "#0f172a" }}>{title}</h3>
        {children}
      </div>
    </div>
  );
}

/** A question with Cancel and one button that does it. */
export function PhotoConfirm({ message, ok, danger = false, onAnswer }: { message: string; ok: string; danger?: boolean; onAnswer: (yes: boolean) => void }) {
  return (
    <PhotoDialog title="Please confirm" onClose={() => onAnswer(false)}>
      <p data-confirm-message="" style={{ margin: "0 0 16px", fontSize: "13px", lineHeight: 1.6, color: "#334155" }}>{message}</p>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
        <button type="button" data-action="confirm-cancel" onClick={() => onAnswer(false)} style={btn}>Cancel</button>
        <button type="button" data-action="confirm-ok" autoFocus onClick={() => onAnswer(true)} style={{ ...btn, color: "white", fontWeight: 700, background: danger ? "#dc2626" : "#2563eb", borderColor: danger ? "#dc2626" : "#2563eb" }}>{ok}</button>
      </div>
    </PhotoDialog>
  );
}

const btn: CSSProperties = { fontSize: "11.5px", fontWeight: 600, color: "#334155", background: "white", border: "1px solid #cbd5e1", borderRadius: "8px", padding: "5px 10px", cursor: "pointer" };
