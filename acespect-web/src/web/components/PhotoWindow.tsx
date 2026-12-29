import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { resolveMediaUrl } from "../api";
import { photoKey } from "../reportParts";
import { PhotoLightbox } from "./PhotoLightbox";
import { keep, kept, ResizableSheet, SHEET_MARGIN } from "./ResizableSheet";

/** Across the screen, in hundredths of its width: a photo at first, and the slider's ends. */
const PHOTO = { first: 11, smallest: 6, largest: 30 };
const PHOTO_KEY = "acespect.photoPicker.photoSize";

export interface WindowPhoto {
  url: string;
  /** A line under it. */
  caption?: string;
  /** Why it cannot be ticked. */
  locked?: string;
}
export interface PhotoWindowGroup {
  id: string;
  name: string;
  note?: string;
  photos: WindowPhoto[];
}

/**
 * A window of photos in groups, to tick (`onChosen`) and to see large with the ⤢ on each. It fills most of the screen it is opened on and
 * can be dragged to another size; the slider makes the photos bigger or smaller. Both are kept in this browser, for every such window.
 */
export function PhotoWindow({ name, title, hint, top, groups, empty, chosen = [], onChosen, footer, onClose, children }: {
  /** Which window it is ("picker", "photos"). */
  name: string;
  title: string;
  hint?: string;
  /** Between the title and the photos. */
  top?: ReactNode;
  groups: PhotoWindowGroup[];
  empty: string;
  chosen?: string[];
  /** Left out, the photos are only to look at: a click shows one large. */
  onChosen?: (urls: string[]) => void;
  /** The buttons at the bottom, beside "Untick all". */
  footer: ReactNode;
  onClose: () => void;
  /** What is shown over the window (a question). */
  children?: ReactNode;
}) {
  const [closed, setClosed] = useState<string[]>([]);
  const [photoSize, setPhotoSize] = useState<number>(() => kept(PHOTO_KEY, PHOTO.first, (v) => typeof v === "number" && v >= PHOTO.smallest && v <= PHOTO.largest));
  const [viewing, setViewing] = useState<{ group: string; index: number } | null>(null);
  const ticked = new Set(chosen.map(photoKey));
  const without = (urls: string[]) => { const keys = new Set(urls.map(photoKey)); return chosen.filter((u) => !keys.has(photoKey(u))); };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Esc closes the large view first (it listens itself), then the window.
      if (e.key === "Escape" && !viewing) { e.preventDefault(); onClose(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewing, onClose]);

  const shown = viewing ? groups.find((g) => g.id === viewing.group) : undefined;
  return (
    <div role="dialog" aria-modal="true" aria-label={title} data-photo-window={name} style={backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <ResizableSheet storageKey="acespect.photoPicker.size" initial={{ w: 0.92, h: 0.88 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "12px", padding: "14px 18px", borderBottom: "1px solid #e5e7eb" }}>
          <div>
            <h3 style={{ margin: 0, fontSize: "15px", color: "#0f172a" }}>{title}</h3>
            {hint && <p style={{ margin: "3px 0 0", fontSize: "12px", color: "#64748b" }}>{hint}</p>}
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
            <button type="button" onClick={onClose} aria-label="Close" style={{ ...windowBtn, padding: "4px 10px" }}>✕</button>
          </div>
        </div>
        {top}

        <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "10px 18px 16px" }}>
          {groups.length === 0 && <p style={{ fontSize: "13px", color: "#64748b" }}>{empty}</p>}
          {groups.map((g, gi) => {
            const isClosed = closed.includes(g.id);
            const count = g.photos.filter((p) => ticked.has(photoKey(p.url))).length;
            const free = g.photos.filter((p) => !p.locked).map((p) => p.url);
            const all = free.length > 0 && free.every((u) => ticked.has(photoKey(u)));
            return (
              <div key={g.id} data-picker-group={g.name} style={{ borderTop: gi ? "1px solid #f1f5f9" : "none", padding: "8px 0" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap" }}>
                  <button
                    type="button"
                    data-action="picker-toggle-group"
                    aria-expanded={!isClosed}
                    onClick={() => setClosed((c) => (c.includes(g.id) ? c.filter((x) => x !== g.id) : [...c, g.id]))}
                    style={{ display: "flex", alignItems: "center", gap: "6px", background: "none", border: "none", padding: "2px 0", cursor: "pointer", fontSize: "12.5px", fontWeight: 700, color: "#334155" }}
                  >
                    <span aria-hidden style={{ fontSize: "10px", color: "#94a3b8", transform: isClosed ? "rotate(-90deg)" : "none" }}>▼</span>
                    {g.name}
                    <span style={{ fontWeight: 500, color: "#94a3b8" }}>({g.photos.length}{count ? `, ${count} ticked` : ""})</span>
                  </button>
                  {onChosen && !isClosed && free.length > 1 && (
                    <button type="button" data-action="picker-tick-group" onClick={() => onChosen(all ? without(free) : [...without(free), ...free])} style={{ ...windowBtn, padding: "2px 8px", fontSize: "11px" }}>
                      {all ? "Untick these" : "Tick these"}
                    </button>
                  )}
                  {g.note && <span data-picker-note="" style={{ fontSize: "11.5px", color: "#92400e" }}>{g.note}</span>}
                </div>
                {!isClosed && (
                  <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, max(90px, ${photoSize}vw)), 1fr))`, gap: "8px", marginTop: "6px" }}>
                    {g.photos.map(({ url, caption, locked }, i) => {
                      const on = ticked.has(photoKey(url));
                      const ticks = !!onChosen && !locked;
                      const view = () => setViewing({ group: g.id, index: i });
                      return (
                        <div key={photoKey(url)} data-picker-photo="" data-chosen={on ? "" : undefined} data-locked={onChosen && locked ? "" : undefined} style={{ position: "relative" }}>
                          <button
                            type="button"
                            onClick={ticks ? () => onChosen(on ? without([url]) : [...chosen, url]) : view}
                            aria-pressed={ticks ? on : undefined}
                            aria-label={`${ticks ? (on ? "Untick" : "Tick") : "Show"} photo ${i + 1} of ${g.name}${ticks ? "" : " large"}`}
                            title={onChosen ? locked : undefined}
                            style={{ display: "block", width: "100%", padding: 0, border: "none", background: "none", cursor: ticks ? "pointer" : "zoom-in", borderRadius: "8px", outline: on ? "3px solid #2563eb" : "none", outlineOffset: "1px" }}
                          >
                            <img src={resolveMediaUrl(url)} alt="" loading="lazy" style={{ width: "100%", aspectRatio: "4/3", objectFit: "cover", display: "block", borderRadius: "8px", border: "1px solid #e5e7eb", opacity: on ? 0.85 : 1 }} />
                          </button>
                          {ticks && <span aria-hidden style={{ position: "absolute", top: "4px", left: "4px", width: "18px", height: "18px", borderRadius: "5px", border: "2px solid white", background: on ? "#2563eb" : "rgba(15,23,42,0.35)", color: "white", fontSize: "11px", lineHeight: "14px", textAlign: "center", pointerEvents: "none" }}>{on ? "✓" : ""}</span>}
                          <button
                            type="button"
                            data-action="picker-view"
                            onClick={view}
                            title="Show it large"
                            aria-label={`Show photo ${i + 1} of ${g.name} large`}
                            style={{ position: "absolute", top: "4px", right: "4px", width: "22px", height: "22px", borderRadius: "50%", border: "none", background: "rgba(15,23,42,0.65)", color: "white", fontSize: "12px", cursor: "zoom-in", padding: 0 }}
                          >
                            ⤢
                          </button>
                          {caption && <div style={{ fontSize: "11px", color: "#64748b", marginTop: "3px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={caption}>{caption}</div>}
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
          {onChosen && chosen.length > 0 && <button type="button" data-action="picker-clear" onClick={() => onChosen([])} style={{ ...windowBtn, marginRight: "auto" }}>Untick all</button>}
          {footer}
        </div>
      </ResizableSheet>

      {viewing && shown && (
        <PhotoLightbox
          items={shown.photos.map(({ url }, i) => ({ url, where: shown.name, number: i + 1, count: shown.photos.length }))}
          index={viewing.index}
          locked={false}
          busy={false}
          onIndex={(i) => setViewing({ group: viewing.group, index: i })}
          onClose={() => setViewing(null)}
        />
      )}
      {children}
    </div>
  );
}

const backdrop: CSSProperties = { position: "fixed", inset: 0, zIndex: 1050, background: "rgba(15,23,42,0.5)", display: "flex", alignItems: "center", justifyContent: "center", padding: `${SHEET_MARGIN}px` };
export const windowBtn: CSSProperties = { fontSize: "12px", fontWeight: 600, color: "#1e293b", background: "white", border: "1px solid #cbd5e1", borderRadius: "8px", padding: "6px 12px", cursor: "pointer" };

/** The window's main button, in `color`; pale while there is nothing for it to do. */
export const mainBtn = (color: { on: string; off: string }, enabled: boolean): CSSProperties =>
  ({ ...windowBtn, color: "white", fontWeight: 700, background: enabled ? color.on : color.off, borderColor: enabled ? color.on : color.off, cursor: enabled ? "pointer" : "default" });
export const BLUE = { on: "#2563eb", off: "#93c5fd" };
export const RED = { on: "#dc2626", off: "#fca5a5" };
