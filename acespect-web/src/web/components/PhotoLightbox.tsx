import { useEffect, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { resolveMediaUrl, type PhotoPrintSize } from "../api";

export interface LightboxItem {
  url: string;
  /** Where it prints: "Kitchen › Room photos". */
  where: string;
  /** Its number inside that group (1-based) and how many the group has. */
  number: number;
  count: number;
  out?: boolean;
  size?: PhotoPrintSize;
  edited?: boolean;
  swapped?: boolean;
  added?: boolean;
  /** A photo of the Description's front photo question: starred to print as the front photo (photoChoices.ts). Unset for any other photo. */
  star?: boolean;
  /** True for the photo(s) printing as the front photo. */
  prints?: boolean;
}

/** How far a click zooms into the photo. */
const ZOOM = 2.5;

/**
 * A photo at full size, with the section's other photos a key press away (← →) and the common tools on keys of their own:
 * R / Shift+R rotate right / left, L large or standard, X leave out or put back, E edit (crop), S star a front photo, Esc closes.
 * Read-only when `locked`. Without the tool handlers it is a plain viewer (the Field Data photos). Clicking the photo zooms into the spot
 * clicked (Z too); move the mouse to look around, click again to see it whole.
 */
export function PhotoLightbox({
  items, index, locked, busy, onIndex, onClose, onRotate, onToggleOut, onToggleSize, onEdit, onToggleStar, starPage = "Description",
}: {
  items: LightboxItem[];
  index: number;
  locked: boolean;
  busy: boolean;
  onIndex: (i: number) => void;
  onClose: () => void;
  onRotate?: (url: string, dir: 1 | -1) => void;
  onToggleOut?: (url: string) => void;
  onToggleSize?: (url: string) => void;
  onEdit?: (url: string) => void;
  /** Stars or unstars a photo of the front photo question (an item with `star` set). */
  onToggleStar?: (url: string) => void;
  /** The page the front photo prints on ("Description", "General Description"). */
  starPage?: string;
}) {
  const at = Math.min(Math.max(index, 0), Math.max(items.length - 1, 0));
  const item = items[at];
  const tools = !!(onRotate && onToggleOut && onToggleSize && onEdit);
  const canStar = tools && !!onToggleStar && item?.star !== undefined;
  // Zoomed in: the point of the photo (in % of its width / height) that stays under the mouse.
  const [zoom, setZoom] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => setZoom(null), [item?.url]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      if (e.key === "Escape") { e.preventDefault(); onClose(); return; }
      if (e.key === "ArrowRight") { e.preventDefault(); onIndex(Math.min(items.length - 1, at + 1)); return; }
      if (e.key === "ArrowLeft") { e.preventDefault(); onIndex(Math.max(0, at - 1)); return; }
      if (!item || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "z") { e.preventDefault(); setZoom((z) => (z ? null : { x: 50, y: 50 })); return; }
      if (!tools || locked || busy) return;
      if (k === "r") { e.preventDefault(); onRotate!(item.url, e.shiftKey ? -1 : 1); }
      else if (k === "l") { e.preventDefault(); onToggleSize!(item.url); }
      else if (k === "x") { e.preventDefault(); onToggleOut!(item.url); }
      else if (k === "e") { e.preventDefault(); onEdit!(item.url); }
      else if (k === "s" && canStar) { e.preventDefault(); onToggleStar!(item.url); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, at, item, tools, canStar, locked, busy, onIndex, onClose, onRotate, onToggleOut, onToggleSize, onEdit, onToggleStar]);

  if (!item) return null;
  /** The mouse's place on the photo, in % of its size. */
  const spot = (e: ReactMouseEvent<HTMLImageElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const pct = (v: number, from: number, size: number) => Math.min(100, Math.max(0, size > 0 ? ((v - from) / size) * 100 : 50));
    return { x: pct(e.clientX, r.left, r.width), y: pct(e.clientY, r.top, r.height) };
  };
  const zoomHint = zoom ? "Click the photo (or Z) to see it whole" : "Click the photo (or Z) to zoom in";
  return (
    <div role="dialog" aria-modal="true" aria-label="Photo preview" data-photo-lightbox="" style={backdrop} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", color: "white", padding: "0 4px 10px" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: "14px", fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{item.where}</div>
          <div style={{ fontSize: "12px", opacity: 0.75 }}>
            Photo {item.number} of {item.count}{items.length !== item.count && ` · ${at + 1} / ${items.length} in this section`}
            {item.out && " · left out of the report"}{item.size === "large" && " · prints large"}{item.edited && " · edited"}{item.swapped && " · swapped"}{item.added && " · added by a reviewer"}
            {item.star && " · ★ starred"}{item.prints && ` · prints on the ${starPage} page`}
          </div>
        </div>
        <button type="button" data-readonly-ok="" onClick={onClose} aria-label="Close preview" style={{ ...btn, fontSize: "16px", padding: "4px 10px" }}>✕</button>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", gap: "10px" }}>
        <button type="button" data-readonly-ok="" aria-label="Previous photo" disabled={at === 0} onClick={() => onIndex(at - 1)} style={{ ...nav, opacity: at === 0 ? 0.3 : 1 }}>‹</button>
        <div style={{ flex: 1, minWidth: 0, height: "100%", display: "flex", alignItems: "center", justifyContent: "center", position: "relative", overflow: "hidden" }}>
          <img
            key={item.url}
            src={resolveMediaUrl(item.url)}
            alt={`${item.where}, photo ${item.number}`}
            data-zoomed={zoom ? "" : undefined}
            data-readonly-ok=""
            title={zoomHint}
            onClick={(e) => setZoom(zoom ? null : spot(e))}
            onMouseMove={(e) => { if (zoom) setZoom(spot(e)); }}
            style={{
              maxWidth: "100%", maxHeight: "100%", objectFit: "contain", borderRadius: "6px", opacity: item.out ? 0.45 : 1, boxShadow: "0 10px 40px rgba(0,0,0,0.5)",
              cursor: zoom ? "zoom-out" : "zoom-in",
              transform: zoom ? `scale(${ZOOM})` : undefined,
              transformOrigin: zoom ? `${zoom.x}% ${zoom.y}%` : undefined,
              transition: "transform 0.15s ease-out",
            }}
          />
          {busy && <span style={{ position: "absolute", top: "10px", right: "10px", ...pill }}>Saving…</span>}
        </div>
        <button type="button" data-readonly-ok="" aria-label="Next photo" disabled={at === items.length - 1} onClick={() => onIndex(at + 1)} style={{ ...nav, opacity: at === items.length - 1 ? 0.3 : 1 }}>›</button>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "center", gap: "8px", paddingTop: "12px" }}>
        {!tools ? (
          <span style={{ color: "white", fontSize: "12px", opacity: 0.8 }}>{zoomHint} · ← → to browse · Esc to close.</span>
        ) : locked ? (
          <span style={{ color: "white", fontSize: "12px", opacity: 0.8 }}>This section is approved, so its photos are locked. {zoomHint}, ← → to browse, Esc to close.</span>
        ) : (
          <>
            <button type="button" data-action="lightbox-rotate-left" disabled={busy} onClick={() => onRotate!(item.url, -1)} style={btn} title="Rotate left (Shift+R)">⟲ Rotate left</button>
            <button type="button" data-action="lightbox-rotate-right" disabled={busy} onClick={() => onRotate!(item.url, 1)} style={btn} title="Rotate right (R)">⟳ Rotate right</button>
            <button type="button" data-action="lightbox-edit" disabled={busy} onClick={() => onEdit!(item.url)} style={btn} title="Crop or rotate (E)">✂ Crop…</button>
            <button type="button" data-action="lightbox-size" disabled={busy} onClick={() => onToggleSize!(item.url)} style={btn} title="Print large on its own row, or at the standard size (L)">{item.size === "large" ? "▭ Print standard" : "⤢ Print large"}</button>
            <button type="button" data-action="lightbox-toggle-out" disabled={busy} onClick={() => onToggleOut!(item.url)} style={{ ...btn, ...(item.out ? { background: "#16a34a", borderColor: "#16a34a" } : {}) }} title="Exclude from the report (it stays in the photo download), or put it back (X)">{item.out ? "✓ Put back in report" : "✕ Exclude from report (still downloadable)"}</button>
            {canStar && (
              <button
                type="button"
                data-action="lightbox-front-photo"
                aria-pressed={!!item.star}
                disabled={busy}
                onClick={() => onToggleStar!(item.url)}
                style={{ ...btn, ...(item.star ? { background: "#facc15", borderColor: "#facc15", color: "#422006" } : {}) }}
                title={item.star ? `Starred: prints on the ${starPage} page. Click to unstar it (S)` : `Print this photo on the ${starPage} page (S)`}
              >
                {item.star ? `★ Starred for the ${starPage} page` : `☆ Print on the ${starPage} page`}
              </button>
            )}
            <span style={{ color: "white", fontSize: "11px", opacity: 0.6, width: "100%", textAlign: "center" }}>Keys: ← → browse · Z zoom (or click the photo) · R rotate · Shift+R rotate left · L large · X leave out · E crop{canStar ? " · S star" : ""} · Esc close</span>
          </>
        )}
      </div>
    </div>
  );
}

const backdrop: CSSProperties = { position: "fixed", inset: 0, zIndex: 1100, background: "rgba(15,23,42,0.92)", display: "flex", flexDirection: "column", padding: "16px" };
const btn: CSSProperties = { fontSize: "12.5px", fontWeight: 600, color: "white", background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.3)", borderRadius: "8px", padding: "7px 12px", cursor: "pointer" };
const nav: CSSProperties = { ...btn, fontSize: "28px", lineHeight: 1, padding: "10px 14px", flexShrink: 0 };
const pill: CSSProperties = { fontSize: "11px", fontWeight: 700, color: "white", background: "rgba(37,99,235,0.9)", borderRadius: "999px", padding: "3px 10px" };
