/**
 * The full-screen photo viewer's touch maths (components/inspection/PhotoViewer.tsx): pinch to zoom about the fingers, drag a zoomed photo
 * around, double-tap to zoom in and out, and swipe to the next or previous photo when it is not zoomed. Plain numbers, so it is tested
 * without a phone.
 *
 * The photo is drawn centred in a `size` box, moved by (x, y) and then scaled by `scale` about its centre. Points are relative to the box's
 * centre.
 */
export interface Zoom {
  scale: number;
  x: number;
  y: number;
}
export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}

export const NOT_ZOOMED: Zoom = { scale: 1, x: 0, y: 0 };
export const ZOOM_MAX = 5;
/** Double-tap zooms in this far. */
export const DOUBLE_TAP_ZOOM = 2.5;
/** A swipe: this far sideways (or a quick flick), more sideways than up or down. */
export const SWIPE_DISTANCE = 60;
const FLICK_SPEED = 0.5;

/** No further than the photo's own edges: a zoomed photo never leaves a gap at its side. */
export function clampZoom(z: Zoom, size: Size): Zoom {
  const scale = Math.min(ZOOM_MAX, Math.max(1, z.scale));
  const maxX = (size.width * (scale - 1)) / 2;
  const maxY = (size.height * (scale - 1)) / 2;
  const clamp = (v: number, m: number) => (m === 0 ? 0 : Math.min(m, Math.max(-m, v)));
  return { scale, x: clamp(z.x, maxX), y: clamp(z.y, maxY) };
}

/** Two fingers moved: the point of the photo under the fingers' midpoint at the start stays under their midpoint now. */
export function pinchZoom(start: Zoom, startDistance: number, distance: number, startMid: Point, mid: Point, size: Size): Zoom {
  if (startDistance <= 0) return start;
  const scale = Math.min(ZOOM_MAX, Math.max(1, start.scale * (distance / startDistance)));
  // The photo's own point under the start midpoint, then placed under the midpoint now at the new scale.
  const cx = (startMid.x - start.x) / start.scale;
  const cy = (startMid.y - start.y) / start.scale;
  return clampZoom({ scale, x: mid.x - cx * scale, y: mid.y - cy * scale }, size);
}

/** One finger dragged a zoomed photo. */
export function panZoom(start: Zoom, dx: number, dy: number, size: Size): Zoom {
  return clampZoom({ scale: start.scale, x: start.x + dx, y: start.y + dy }, size);
}

/** Double tap: zoomed in on the tapped point, or back to the whole photo. */
export function doubleTapZoom(z: Zoom, at: Point, size: Size): Zoom {
  if (z.scale > 1.01) return NOT_ZOOMED;
  return clampZoom({ scale: DOUBLE_TAP_ZOOM, x: -at.x * (DOUBLE_TAP_ZOOM - 1), y: -at.y * (DOUBLE_TAP_ZOOM - 1) }, size);
}

/** A finger lifted on a photo that is not zoomed: +1 for the next photo (swiped left), -1 for the previous one, 0 for neither. */
export function swipeOf(dx: number, dy: number, vx: number): -1 | 0 | 1 {
  if (Math.abs(dx) <= Math.abs(dy)) return 0;
  if (Math.abs(dx) < SWIPE_DISTANCE && !(Math.abs(vx) > FLICK_SPEED && Math.abs(dx) > 10)) return 0;
  return dx < 0 ? 1 : -1;
}

export const distanceOf = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
export const midpointOf = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
