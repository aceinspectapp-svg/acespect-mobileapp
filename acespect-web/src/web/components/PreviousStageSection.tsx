import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { AnswerTree, AnswerValue } from "../templateFields";
import { resolveMediaUrl } from "../api";
import { previousStageApi } from "../previousStageApi";
import { CLIENT_SNAPSHOT_KEY, PREV_SNAPSHOT_KEY, isClientIssuesKey, isPreviousDefectsKey, type PrevPhoto, type PreviousStageForInspector } from "../previousStage/types";
import { fieldsFor, withReport, type RefField } from "../previousStage/logic";

/**
 * Previous Defects / Client List of Issues on the web (inspector's editor and reviewer's Field Data): the loaded items as cards -- the
 * item as printed (with its photos, click to enlarge), "Still there?" and a note, or the client's point with its status -- the same
 * questions the phone asks (previousStage/logic.ts). Without loaded items the section's own form (`fallback`) shows, as always.
 *
 * In the inspector's editor (`followOffice`), the checked report linked to this inspection is copied into the answers when it is newer
 * than the copy they hold, so a change the office makes is seen ("Updated by the office"). On the review page it is only read, for
 * the items' photos: reviewers see the inspector's answers as they are.
 */
export function PreviousStageSection({ inspectionId, sectionKey, answers, onChange, readOnly, showMissing, fallback, followOffice = false }: {
  inspectionId: string;
  sectionKey: string;
  answers: AnswerTree;
  onChange: (key: string, value: AnswerValue) => void;
  readOnly: boolean;
  showMissing?: boolean;
  fallback: ReactNode;
  /** The inspector's own editor: a newer office version is copied into the answers. Elsewhere (the review page) the answers are only shown. */
  followOffice?: boolean;
}) {
  const [report, setReport] = useState<PreviousStageForInspector | null>(null);
  const [updated, setUpdated] = useState(false);
  const [viewer, setViewer] = useState<PrevPhoto | null>(null);
  const applies = isPreviousDefectsKey(sectionKey) || isClientIssuesKey(sectionKey);

  useEffect(() => {
    if (!applies) return;
    let live = true;
    previousStageApi.forInspection(inspectionId).then((r) => { if (live) setReport(r); }).catch(() => { /* offline or none: the copy in the answers stays */ });
    return () => { live = false; };
  }, [applies, inspectionId]);

  useEffect(() => {
    if (!report || readOnly || !followOffice) return;
    const next = withReport(sectionKey, answers as Record<string, unknown>, report);
    if (!next.changed) return;
    const key = isPreviousDefectsKey(sectionKey) ? PREV_SNAPSHOT_KEY : CLIENT_SNAPSHOT_KEY;
    onChange(key, next.answers[key] as AnswerValue);
    setUpdated(next.updated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, sectionKey, readOnly, followOffice]);

  const fields = applies ? fieldsFor(sectionKey, answers as Record<string, unknown>) : null;
  if (!fields) return <>{fallback}</>;

  const photosOf = (id?: string): PrevPhoto[] => {
    if (!id || !report) return [];
    return [...report.defects, ...report.notes].find((i) => i.id === id)?.photos ?? [];
  };
  const missing = new Set(showMissing ? missingKeys(sectionKey, answers) : []);
  const shown = fields.filter((f) => !f.gate || answers[f.gate.fieldKey] === f.gate.equals);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {updated && <p style={{ margin: 0, fontSize: 12, fontWeight: 700, color: "#b45309" }}>Updated by the office.</p>}
      {shown.map((f) => (
        <div key={f.key} style={missing.has(f.key) ? { border: "1.5px solid #dc2626", borderRadius: 8, padding: 8 } : undefined}>
          <FieldCard field={f} value={answers[f.key]} readOnly={readOnly} onChange={(v) => onChange(f.key, v)} photos={photosOf(f.reference?.itemId)} onView={setViewer} />
        </div>
      ))}
      {viewer && (
        <div onClick={() => setViewer(null)} style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.75)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000, cursor: "zoom-out" }}>
          <img src={resolveMediaUrl(viewer.url)} alt="" style={{ maxWidth: "90vw", maxHeight: "90vh", borderRadius: 8 }} />
        </div>
      )}
    </div>
  );
}

/** The answer keys still to fill, for the red outline (the same items `unanswered` lists). */
function missingKeys(sectionKey: string, answers: AnswerTree): string[] {
  const out: string[] = [];
  for (const f of fieldsFor(sectionKey, answers as Record<string, unknown>) ?? []) {
    if (!f.required || f.type === "reference") continue;
    if (f.gate && answers[f.gate.fieldKey] !== f.gate.equals) continue;
    const v = answers[f.key];
    if (typeof v !== "string" || !v.trim()) out.push(f.key);
  }
  return out;
}

const label: CSSProperties = { fontSize: 12, fontWeight: 600, color: "#374151", margin: "0 0 4px" };
const input: CSSProperties = { width: "100%", boxSizing: "border-box", border: "1px solid #d1d5db", borderRadius: 8, padding: "8px 10px", fontSize: 13, fontFamily: "inherit" };

function FieldCard({ field, value, readOnly, onChange, photos, onView }: {
  field: RefField;
  value: unknown;
  readOnly: boolean;
  onChange: (v: AnswerValue) => void;
  photos: PrevPhoto[];
  onView: (p: PrevPhoto) => void;
}) {
  const text = typeof value === "string" ? value : "";
  if (field.type === "reference" && field.reference) {
    const r = field.reference;
    if (r.kind === "heading") {
      return (
        <div style={{ marginTop: field.order ? 12 : 0 }}>
          <div style={{ background: "#e8eef7", color: "#1a2a4a", fontWeight: 700, fontSize: 13, padding: "6px 10px", borderRadius: 4 }}>{r.text}</div>
          {r.caption && <p style={{ margin: "6px 0 0", fontSize: 12, color: "#475569" }}>{r.caption}</p>}
        </div>
      );
    }
    return (
      <div style={{ borderTop: "1px solid #e5e7eb", paddingTop: 10 }}>
        <div style={{ display: "grid", gridTemplateColumns: "26px 1fr", fontSize: 13, color: "#1a2a4a" }}>
          <strong>{r.marker}</strong>
          <span>{r.text}</span>
        </div>
        {r.caption && <p style={{ margin: "4px 0 0 26px", fontSize: 11.5, color: "#7c3aed" }}>{r.caption}</p>}
        {photos.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "6px 0 0 26px" }}>
            {photos.map((p) => (
              <img key={p.id} src={resolveMediaUrl(p.url)} alt="" loading="lazy" onClick={() => onView(p)} style={{ width: 96, height: 72, objectFit: "cover", borderRadius: 6, border: "1px solid #e5e7eb", cursor: "zoom-in" }} />
            ))}
          </div>
        )}
      </div>
    );
  }
  const options = field.type === "yesno" ? [{ value: "yes", label: "Yes" }, { value: "no", label: "No" }] : field.options ?? [];
  return (
    <div style={{ marginLeft: 26 }}>
      <p style={label}>{field.label}{field.required && <span style={{ color: "#dc2626" }}> *</span>}</p>
      {field.type === "yesno" || field.type === "pill-select" ? (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {options.map((o) => {
            const on = text === o.value;
            return (
              <button
                key={o.value}
                type="button"
                disabled={readOnly}
                onClick={() => onChange(on ? "" : o.value)}
                style={{ border: `1.5px solid ${on ? "#2563eb" : "#d1d5db"}`, background: on ? "#eff6ff" : "white", color: on ? "#1d4ed8" : "#374151", borderRadius: 999, padding: "5px 12px", fontSize: 12, fontWeight: 600, cursor: readOnly ? "default" : "pointer" }}
              >
                {o.label}
              </button>
            );
          })}
        </div>
      ) : field.type === "textarea" ? (
        <textarea style={{ ...input, minHeight: 56 }} value={text} readOnly={readOnly} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input style={input} value={text} readOnly={readOnly} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}
