import { useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { resolveMediaUrl } from "../api";
import type { RemovedNow } from "../removedPhotos";
import { PhotoLightbox } from "./PhotoLightbox";

/** "18 Dec 2026, 3:41 pm". */
function whenRemoved(at: string): string {
  const d = new Date(at);
  if (!at || Number.isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}, ${d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}`;
}

/**
 * Field Data's backup of the photos the reviewer took out of the inspector's answers (removedPhotos.ts): they are not in the report, and
 * Restore puts one back where it was -- or, when that place is gone (its defect or room was deleted), into the section's own photos.
 * A restore is a Field Data edit like any other: it is kept by Save Changes.
 */
export function RemovedPhotosBox({
  photos,
  locked,
  onRestore,
}: {
  photos: RemovedNow[];
  /** Why photos cannot be put back now (the section is approved); unset when they can. */
  locked?: string;
  onRestore: (photo: RemovedNow) => void;
}) {
  const [viewing, setViewing] = useState<number | null>(null);
  if (photos.length === 0) return null;
  return (
    <div data-removed-photos="" style={{ marginTop: "16px", border: "1px dashed #cbd5e1", background: "#f8fafc", borderRadius: "10px", padding: "12px 14px" }}>
      <p style={{ fontSize: "12px", fontWeight: 700, color: "#334155", margin: 0, display: "flex", alignItems: "center", gap: "6px" }}>
        <Trash2 size={13} color="#64748b" /> Removed photos ({photos.length})
      </p>
      <p style={{ fontSize: "11px", color: "#64748b", margin: "4px 0 10px" }}>
        Taken out of the inspector's answers, so they are not in the report. Nothing is deleted: Restore puts a photo back where it was.
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        {photos.map((p, i) => {
          const when = p.saved ? whenRemoved(p.at) : "";
          return (
            <div key={p.url} data-removed-photo={p.where || "section"} style={{ display: "flex", alignItems: "center", gap: "10px", background: "white", border: "1px solid #e5e7eb", borderRadius: "8px", padding: "6px 8px" }}>
              <button
                type="button"
                data-action="view-removed-photo"
                onClick={() => setViewing(i)}
                title="Click to see it large"
                aria-label={`Show removed photo ${i + 1} large`}
                style={{ flex: "0 0 auto", padding: 0, border: "none", background: "none", cursor: "zoom-in" }}
              >
                <img src={resolveMediaUrl(p.url)} alt="" style={{ width: "72px", aspectRatio: "4/3", objectFit: "cover", borderRadius: "6px", border: "1px solid #e5e7eb", display: "block" }} />
              </button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p style={{ fontSize: "12px", fontWeight: 600, color: "#1a2a4a", margin: 0 }}>{p.where || "Photos of this section"}</p>
                {p.detail && <p style={{ fontSize: "11px", color: "#475569", margin: "1px 0 0" }}>{p.detail}</p>}
                <p style={{ fontSize: "11px", color: p.saved ? "#94a3b8" : "#b45309", margin: "2px 0 0" }}>
                  {p.saved ? (when ? `Removed ${when}` : "Removed") : "Removed — not saved yet"}
                </p>
              </div>
              <button
                type="button"
                data-action="restore-removed-photo"
                onClick={() => onRestore(p)}
                disabled={!!locked}
                title={locked ?? "Put this photo back where it was (Save Changes keeps it)"}
                style={{
                  flex: "0 0 auto", display: "flex", alignItems: "center", gap: "5px", fontSize: "11px", fontWeight: 700,
                  color: locked ? "#94a3b8" : "#1d4ed8", background: locked ? "#f1f5f9" : "#eff6ff", border: `1px solid ${locked ? "#e2e8f0" : "#bfdbfe"}`,
                  borderRadius: "7px", padding: "6px 10px", cursor: locked ? "not-allowed" : "pointer",
                }}
              >
                <RotateCcw size={12} /> Restore
              </button>
            </div>
          );
        })}
      </div>
      {locked && <p style={{ fontSize: "11px", color: "#92400e", margin: "8px 0 0" }}>{locked}</p>}
      {viewing !== null && viewing < photos.length && (
        <PhotoLightbox
          items={photos.map((p, i) => ({ url: p.url, where: `Removed — ${p.where || "Photos of this section"}`, number: i + 1, count: photos.length }))}
          index={viewing}
          locked
          busy={false}
          onIndex={setViewing}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}
