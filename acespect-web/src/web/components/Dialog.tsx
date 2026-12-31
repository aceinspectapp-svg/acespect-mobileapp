import { useEffect, type CSSProperties, type ReactNode } from "react";
import { X } from "lucide-react";

/**
 * A window over the page, with the look of "Move to review" and "Send to…": a heading with its icon, the content (scrolled when the screen is
 * too low for it) and a row of buttons. Escape, the X and a click beside it close it, except while `busy`; with `keep` a click beside it does
 * not, so something typed is not lost by a stray click.
 */
export function Dialog({ name, icon, title, busy = false, keep = false, onClose, buttons, children }: {
  /** Marks it for the tests: data-<name>-dialog. */
  name: string;
  icon: ReactNode;
  title: string;
  busy?: boolean;
  keep?: boolean;
  onClose: () => void;
  buttons: ReactNode;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  return (
    <div
      {...{ [`data-${name}-dialog`]: "" }}
      role="dialog"
      aria-modal="true"
      aria-labelledby={`${name}-dialog-title`}
      onMouseDown={(e) => { if (e.target === e.currentTarget && !busy && !keep) onClose(); }}
      style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, padding: "16px" }}
    >
      <div style={{ background: "white", borderRadius: "12px", width: "100%", maxWidth: "560px", maxHeight: "100%", display: "flex", flexDirection: "column", boxShadow: "0 20px 50px rgba(15,23,42,0.25)", overflow: "hidden" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "10px", padding: "16px 20px", borderBottom: "1px solid #f1f5f9" }}>
          {icon}
          <h2 id={`${name}-dialog-title`} style={{ margin: 0, fontSize: "16px", fontWeight: 700, color: "#1a2a4a", flex: 1 }}>{title}</h2>
          <button type="button" aria-label="Close" disabled={busy} onClick={onClose} style={{ border: "none", background: "transparent", cursor: "pointer", padding: "4px" }}>
            <X size={16} color="#64748b" />
          </button>
        </div>
        <div style={{ padding: "16px 20px", display: "flex", flexDirection: "column", gap: "12px", fontSize: "13px", color: "#374151", overflowY: "auto" }}>{children}</div>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", padding: "12px 20px", borderTop: "1px solid #f1f5f9", background: "#f8fafc" }}>{buttons}</div>
      </div>
    </div>
  );
}

export const plainButton: CSSProperties = { height: "34px", padding: "0 14px", borderRadius: "8px", border: "1px solid #d1d5db", background: "white", color: "#374151", cursor: "pointer", fontSize: "13px", fontWeight: 600 };
/** The window's one action: blue when it can be pressed. */
export const actionButton = (ready: boolean): CSSProperties => ({ ...plainButton, border: "none", background: ready ? "#2563eb" : "#93c5fd", color: "white", cursor: ready ? "pointer" : "default" });
export const input: CSSProperties = { fontFamily: "inherit", fontSize: "13px", fontWeight: 400, color: "#1a2a4a", padding: "8px 10px", borderRadius: "8px", border: "1px solid #d1d5db", width: "100%", boxSizing: "border-box" };

/** A field with its name above it. */
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label style={{ display: "flex", flexDirection: "column", gap: "5px", fontWeight: 600 }}>{label}{children}</label>;
}

/** One of the ways to do it (radio buttons), with a line about it. */
export function Choice({ name, value, checked, disabled = false, onChoose, title, children }: {
  name: string; value: string; checked: boolean; disabled?: boolean; onChoose: () => void; title: string; children: ReactNode;
}) {
  return (
    <label
      {...{ [`data-${name}-way`]: value }}
      style={{ display: "flex", gap: "10px", padding: "10px 12px", borderRadius: "8px", border: `1.5px solid ${checked ? "#2563eb" : "#e2e8f0"}`, background: checked ? "#eff6ff" : "white", cursor: disabled ? "default" : "pointer" }}
    >
      <input type="radio" name={name} value={value} checked={checked} disabled={disabled} onChange={onChoose} style={{ margin: "2px 0 0" }} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ fontWeight: 700, color: disabled ? "#94a3b8" : "#1a2a4a" }}>{title}</span>
        <span style={{ display: "block", marginTop: "2px", color: "#475569", lineHeight: 1.5 }}>{children}</span>
      </span>
    </label>
  );
}

const TONE = { warning: ["#fffbeb", "#fde68a", "#92400e"], info: ["#f8fafc", "#e2e8f0", "#475569"] } as const;
/** A note inside a window: something to know before pressing the button. */
export function Note({ tone = "info", children, ...rest }: { tone?: keyof typeof TONE; children: ReactNode } & Record<`data-${string}`, string>) {
  const [background, border, color] = TONE[tone];
  return <div {...rest} style={{ background, border: `1px solid ${border}`, borderRadius: "8px", padding: "10px 12px", color, lineHeight: 1.5 }}>{children}</div>;
}

/** What went wrong. */
export function Problem({ children }: { children: ReactNode }) {
  return <p data-dialog-error="" role="alert" style={{ margin: 0, color: "#b91c1c", fontWeight: 600 }}>{children}</p>;
}
