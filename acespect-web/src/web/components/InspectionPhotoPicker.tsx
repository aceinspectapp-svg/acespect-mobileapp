import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { resolveMediaUrl } from "../api";
import { photoKey } from "../reportParts";
import type { PhotoSource } from "../photoGallery";
import { PhotoLightbox } from "./PhotoLightbox";
import { keep, kept, ResizableSheet, SHEET_MARGIN } from "./ResizableSheet";

/** Across the screen, in hundredths of its width: a photo at first, and the slider's ends. */
const PHOTO = { first: 11, smallest: 6, largest: 30 };
const PHOTO_KEY = "acespect.photoPicker.photoSize";

/**
 * "Photos from this inspection" -- the phone's picker on the review page: every photo already taken in the inspection, a group per section
 * (the one being reviewed first), without those already in the place they are added to. Tick any number, then "Add"; the photos are
 * used again where they are added (not uploaded again). The ⤢ on a photo shows it large first. The window fills most of the screen it is
 * opened on and can be dragged to another size; the slider makes the photos bigger or smaller. Both are kept in this browser.
 */
export function InspectionPhotoPicker({ sources, exclude = [], title = "Photos from this inspection", onAdd, onClose }: {
  sources: PhotoSource[];
  /** Photos already where they would be added: not offered. */
  exclude?: string[];
  title?: string;
  onAdd: (urls: string[]) => void;
  onClose: () => void;
}) {
  const groups = useMemo(() => {
    const out = new Set(exclude.map(photoKey));
    return sources.map((g) => ({ ...g, photos: g.photos.filter((u) => !out.has(photoKey(u))) })).filter((g) => g.photos.length > 0);
  }, [sources, exclude]);
  const [chosen, setChosen] = useState<string[]>([]);
  const [closed, setClosed] = useState<string[]>([]);
  const [photoSize, setPhotoSize] = useState<number>(() => kept(PHOTO_KEY, PHOTO.first, (v) => typeof v === "number" && v >= PHOTO.smallest && v <= PHOTO.largest));
  const [viewing, setViewing] = useState<{ group: number; index: number } | null>(null);
  const isChosen = (url: string) => chosen.some((u) => photoKey(u) === photoKey(url));
  const toggle = (url: string) => setChosen((c) => (c.some((u) => photoKey(u) === photoKey(url)) ? c.filter((u) => photoKey(u) !== photoKey(url)) : [...c, url]));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Esc closes the large view first (it listens itself), then the picker.
      if (e.key === "Escape" && !viewing) { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewing, onClose]);

  const shown = viewing ? groups[viewing.group] : undefined;
  return (
    <div role="dialog" aria-modal="true" aria-label={title} data-inspection-photo-picker="" style={backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <ResizableSheet storageKey="acespect.photoPicker.size" initial={{ w: 0.92, h: 0.88 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px", padding: "14px 18px", borderBottom: "1px solid #e5e7eb" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: "15px", color: "#0f172a" }}>{title}</h3>
            <p style={{ margin: "3px 0 0", fontSize: "12px", color: "#64748b" }}>Tick the photos to add. They are used again here, not uploaded again.</p>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "14px", flexShrink: 0 }}>
            <label style={{ display: "inline-flex", alignItems: "center", gap: "7px", fontSize: "12px", color: "#64748b" }} title="Make the photos bigger or smaller">
              Photo size
              <input
                data-action="picker-photo-size"
                type="range"
                min={PHOTO.smallest}
                max={PHOTO.largest}
                value={photoSize}
                onChange={(e) => { const size = Number(e.target.value); setPhotoSize(size); keep(PHOTO_KEY, size); }}
                aria-label="Photo size"
                style={{ width: "130px" }}
              />
            </label>
            <button type="button" onClick={onClose} aria-label="Close" style={{ ...btn, padding: "4px 10px" }}>✕</button>
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "10px 18px 16px" }}>
          {groups.length === 0 && <p style={{ fontSize: "13px", color: "#64748b" }}>No other photos in this inspection yet.</p>}
          {groups.map((g, gi) => {
            const isClosed = closed.includes(g.sectionId);
            const ticked = g.photos.filter(isChosen).length;
            return (
              <div key={g.sectionId} data-picker-group={g.name} style={{ borderTop: gi ? "1px solid #f1f5f9" : "none", padding: "8px 0" }}>
                <button
                  type="button"
                  data-action="picker-toggle-group"
                  aria-expanded={!isClosed}
                  onClick={() => setClosed((c) => (c.includes(g.sectionId) ? c.filter((x) => x !== g.sectionId) : [...c, g.sectionId]))}
                  style={{ display: "flex", alignItems: "center", gap: "6px", background: "none", border: "none", padding: "2px 0", cursor: "pointer", fontSize: "12.5px", fontWeight: 700, color: "#334155" }}
                >
                  <span aria-hidden style={{ fontSize: "10px", color: "#94a3b8", transform: isClosed ? "rotate(-90deg)" : "none" }}>▼</span>
                  {g.name}
                  <span style={{ fontWeight: 500, color: "#94a3b8" }}>({g.photos.length}{ticked ? `, ${ticked} ticked` : ""})</span>
                </button>
                {!isClosed && (
                  <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, max(90px, ${photoSize}vw)), 1fr))`, gap: "8px", marginTop: "6px" }}>
                    {g.photos.map((url, i) => {
                      const on = isChosen(url);
                      return (
                        <div key={photoKey(url)} data-picker-photo="" data-chosen={on ? "" : undefined} style={{ position: "relative" }}>
                          <button
                            type="button"
                            onClick={() => toggle(url)}
                            aria-pressed={on}
                            aria-label={`${on ? "Untick" : "Tick"} photo ${i + 1} of ${g.name}`}
                            style={{ display: "block", width: "100%", padding: 0, border: "none", background: "none", cursor: "pointer", borderRadius: "8px", outline: on ? "3px solid #2563eb" : "none", outlineOffset: "1px" }}
                          >
                            <img src={resolveMediaUrl(url)} alt="" loading="lazy" style={{ width: "100%", aspectRatio: "4/3", objectFit: "cover", display: "block", borderRadius: "8px", border: "1px solid #e5e7eb", opacity: on ? 0.85 : 1 }} />
                          </button>
                          <span aria-hidden style={{ position: "absolute", top: "4px", left: "4px", width: "18px", height: "18px", borderRadius: "5px", border: "2px solid white", background: on ? "#2563eb" : "rgba(15,23,42,0.35)", color: "white", fontSize: "11px", fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>{on ? "✓" : ""}</span>
                          <button
                            type="button"
                            data-action="picker-view"
                            onClick={() => setViewing({ group: gi, index: i })}
                            title="Show it large"
                            aria-label={`Show photo ${i + 1} of ${g.name} large`}
                            style={{ position: "absolute", top: "4px", right: "4px", width: "22px", height: "22px", borderRadius: "50%", border: "none", background: "rgba(15,23,42,0.65)", color: "white", fontSize: "12px", cursor: "zoom-in", padding: 0 }}
                          >
                            ⤢
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: "8px", padding: "12px 28px 12px 18px", borderTop: "1px solid #e5e7eb" }}>
          {chosen.length > 0 && <button type="button" data-action="picker-clear" onClick={() => setChosen([])} style={{ ...btn, marginRight: "auto" }}>Untick all</button>}
          <button type="button" data-action="picker-cancel" onClick={onClose} style={btn}>Cancel</button>
          <button
            type="button"
            data-action="picker-add"
            disabled={chosen.length === 0}
            onClick={() => onAdd(chosen)}
            style={{ ...btn, color: "white", fontWeight: 700, background: chosen.length ? "#2563eb" : "#93c5fd", borderColor: chosen.length ? "#2563eb" : "#93c5fd", cursor: chosen.length ? "pointer" : "default" }}
          >
            {chosen.length === 0 ? "Add" : chosen.length === 1 ? "Add 1 photo" : `Add ${chosen.length} photos`}
          </button>
        </div>
      </ResizableSheet>

      {viewing && shown && (
        <PhotoLightbox
          items={shown.photos.map((url, i) => ({ url, where: shown.name, number: i + 1, count: shown.photos.length }))}
          index={viewing.index}
          locked={false}
          busy={false}
          onIndex={(i) => setViewing({ group: viewing.group, index: i })}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

const backdrop: CSSProperties = { position: "fixed", inset: 0, zIndex: 1050, background: "rgba(15,23,42,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: `${SHEET_MARGIN}px` };
const btn: CSSProperties = { fontSize: "12px", fontWeight: 600, color: "#1e293b", background: "white", border: "1px solid #cbd5e1", borderRadius: "8px", padding: "6px 12px", cursor: "pointer" };
