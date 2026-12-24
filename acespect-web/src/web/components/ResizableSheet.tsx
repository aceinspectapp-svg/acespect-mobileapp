import { useRef, useState, type CSSProperties, type ReactNode } from "react";

/** How much of the screen a pop-up takes, across and down: 0.92 is 92%. A share, not a size in pixels, so it fits whatever screen it is opened on. */
export type ScreenShare = { w: number; h: number };
export type Edge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

/** Room kept around the pop-up, px. */
export const SHEET_MARGIN = 16;
const SMALLEST = { w: 420, h: 320 };

/** The share after an edge or corner was dragged (dx, dy) px. The pop-up stays centred, so it grows on both sides: by twice the drag. */
export function draggedShare(from: ScreenShare, edge: Edge, dx: number, dy: number, screen: { w: number; h: number }): ScreenShare {
  const along = (share: number, drag: number, size: number, smallest: number) => {
    const most = 1 - (2 * SHEET_MARGIN) / size;
    return Math.min(most, Math.max(Math.min(smallest / size, most), Math.min(share, most) + (2 * drag) / size));
  };
  const x = edge.includes("e") ? dx : edge.includes("w") ? -dx : null;
  const y = edge.includes("s") ? dy : edge.includes("n") ? -dy : null;
  return { w: x === null ? from.w : along(from.w, x, screen.w, SMALLEST.w), h: y === null ? from.h : along(from.h, y, screen.h, SMALLEST.h) };
}

/** What was kept under `key` in this browser, if `ok` says it is still usable. */
export function kept<T>(key: string, initial: T, ok: (value: unknown) => boolean): T {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(key) ?? "null");
    return ok(value) ? (value as T) : initial;
  } catch { return initial; }
}
/** Keeps it for next time; null forgets it. */
export function keep(key: string, value: unknown): void {
  try { if (value === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, JSON.stringify(value)); } catch { /* a nicety only */ }
}
const isShare = (v: unknown): boolean => !!v && [(v as ScreenShare).w, (v as ScreenShare).h].every((n) => typeof n === "number" && n > 0 && n <= 1);

const HANDLES: { edge: Edge; cursor: string; at: CSSProperties }[] = [
  { edge: "n", cursor: "ns-resize", at: { top: -5, left: 14, right: 14, height: 10 } },
  { edge: "s", cursor: "ns-resize", at: { bottom: -5, left: 14, right: 14, height: 10 } },
  { edge: "w", cursor: "ew-resize", at: { left: -5, top: 14, bottom: 14, width: 10 } },
  { edge: "e", cursor: "ew-resize", at: { right: -5, top: 14, bottom: 14, width: 10 } },
  { edge: "nw", cursor: "nwse-resize", at: { top: -5, left: -5, width: 20, height: 20 } },
  { edge: "ne", cursor: "nesw-resize", at: { top: -5, right: -5, width: 20, height: 20 } },
  { edge: "sw", cursor: "nesw-resize", at: { bottom: -5, left: -5, width: 20, height: 20 } },
  { edge: "se", cursor: "nwse-resize", at: { bottom: -5, right: -5, width: 24, height: 24 } },
];

/**
 * A pop-up's window: opens at `initial` share of the screen, whatever the screen, and is dragged to any size by its edges and corners.
 * Double-click an edge or corner for the first size again. The size is kept in this browser under `storageKey`. Sits centred in its backdrop.
 */
export function ResizableSheet({ storageKey, initial, children }: { storageKey: string; initial: ScreenShare; children: ReactNode }) {
  const [share, setShare] = useState<ScreenShare>(() => kept(storageKey, initial, isShare));
  /** The drag going on: where it began, and the size it has reached (`to`: the page may draw it a moment later than the mouse moves). */
  const drag = useRef<{ x: number; y: number; from: ScreenShare; edge: Edge; to: ScreenShare } | null>(null);
  const [dragging, setDragging] = useState(false);
  const end = () => {
    const done = drag.current;
    if (!done) return;
    drag.current = null;
    setDragging(false);
    keep(storageKey, done.to);
  };
  return (
    <div data-resizable="" style={{ ...sheet, width: `${share.w * 100}vw`, height: `${share.h * 100}vh`, userSelect: dragging ? "none" : undefined }}>
      {children}
      {HANDLES.map(({ edge, cursor, at }) => (
        <div
          key={edge}
          data-resize={edge}
          aria-hidden
          title="Drag to resize · double-click for the first size"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY, from: share, edge, to: share };
            setDragging(true);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            d.to = draggedShare(d.from, d.edge, e.clientX - d.x, e.clientY - d.y, { w: window.innerWidth, h: window.innerHeight });
            setShare(d.to);
          }}
          onPointerUp={end}
          onLostPointerCapture={end}
          onDoubleClick={() => { setShare(initial); keep(storageKey, null); }}
          style={{ position: "absolute", cursor, touchAction: "none", userSelect: "none", zIndex: 1, ...at }}
        >
          {edge === "se" && (
            <svg width="12" height="12" viewBox="0 0 12 12" style={{ position: "absolute", right: "9px", bottom: "9px", display: "block" }}>
              <path d="M11 1 L1 11 M11 6 L6 11" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          )}
        </div>
      ))}
    </div>
  );
}

const sheet: CSSProperties = {
  position: "relative", background: "white", borderRadius: "12px", display: "flex", flexDirection: "column", boxShadow: "0 20px 50px rgba(0,0,0,0.3)",
  maxWidth: `calc(100vw - ${2 * SHEET_MARGIN}px)`, maxHeight: `calc(100vh - ${2 * SHEET_MARGIN}px)`,
};
