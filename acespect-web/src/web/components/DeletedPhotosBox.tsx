import { useCallback, useEffect, useState } from "react";
import { RotateCcw, Trash2 } from "lucide-react";
import { api, resolveMediaUrl, type DeletedPhoto } from "../api";
import { useAppData } from "../data";

/** "29 Dec 2026, 3:41 pm". */
function whenDeleted(at: string): string {
  const d = new Date(at);
  if (!at || Number.isNaN(d.getTime())) return "";
  return `${d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}, ${d.toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}`;
}

/**
 * Admin only: the photos deleted from this inspection (item 11, backend lib/photoDeletion.ts) -- by whom, when, why and from which
 * section -- with Restore. A deleted photo is in no report, download or count; Restore puts it back (with its rotated / cropped copies),
 * where it was, or on its section's photos if the inspector's phone had taken it off.
 */
export function DeletedPhotosBox({ inspectionId, deletedCount }: { inspectionId: string; deletedCount: number }) {
  const { restorePhoto } = useAppData();
  const [photos, setPhotos] = useState<DeletedPhoto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setPhotos((await api.deletedPhotos(inspectionId)).photos);
      setError(null);
    } catch (e) {
      setError((e as Error).message || "The deleted photos could not be loaded.");
    }
  }, [inspectionId]);
  // Again whenever the inspection's own count of deleted photos changes (a delete on this page).
  useEffect(() => { void load(); }, [load, deletedCount]);

  async function restore(p: DeletedPhoto) {
    setBusy(p.photoId);
    try {
      await restorePhoto(inspectionId, p.photoId);
      await load();
    } catch (e) {
      setError((e as Error).message || "The photo could not be restored.");
    } finally {
      setBusy(null);
    }
  }

  if (!photos || (photos.length === 0 && !error)) return null;
  return (
    <div data-deleted-photos="" style={{ marginTop: "16px", border: "1px dashed #fca5a5", background: "#fef2f2", borderRadius: "10px", padding: "12px 14px" }}>
      <p style={{ fontSize: "12px", fontWeight: 700, color: "#7f1d1d", margin: 0, display: "flex", alignItems: "center", gap: "6px" }}>
        <Trash2 size={13} color="#b91c1c" /> Deleted photos ({photos.length})
      </p>
      <p style={{ fontSize: "11px", color: "#7f1d1d", margin: "4px 0 10px" }}>
        Not in the report, the photo downloads or the photo counts. The files are kept: Restore puts a photo back. Only admins see this list.
      </p>
      {error && <p role="alert" style={{ fontSize: "12px", color: "#b91c1c", margin: "0 0 8px" }}>{error}</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        {photos.map((p) => (
          <div key={p.photoId} data-deleted-photo={p.photoId} style={{ display: "flex", alignItems: "center", gap: "10px", background: "white", border: "1px solid #fecaca", borderRadius: "8px", padding: "6px 8px" }}>
            <img src={resolveMediaUrl(p.url)} alt="" style={{ width: "64px", height: "48px", objectFit: "cover", borderRadius: "4px", flexShrink: 0 }} />
            <div style={{ flex: 1, minWidth: 0, fontSize: "12px", color: "#334155", lineHeight: 1.5 }}>
              <div><strong>{p.sectionName ?? "Section"}</strong> · deleted {whenDeleted(p.deletedAt)}{p.deletedBy ? ` by ${p.deletedBy}` : ""}</div>
              {p.reason && <div style={{ color: "#64748b" }}>Reason: {p.reason}</div>}
            </div>
            <button type="button" data-action="restore-deleted-photo" disabled={busy !== null} onClick={() => void restore(p)}
              style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "12px", padding: "6px 10px", borderRadius: "6px", border: "1px solid #cbd5e1", background: "white", cursor: "pointer" }}>
              <RotateCcw size={12} /> {busy === p.photoId ? "Restoring…" : "Restore"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
