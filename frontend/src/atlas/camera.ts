/** Pan/zoom math for Atlas's 2D view (pure; the renderer and the tests share it). */

export interface Camera {
  /** World point at the centre of the view. */
  cx: number;
  cy: number;
  /** CSS pixels per world unit. */
  zoom: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 12;

export function clampZoom(z: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

export function worldToScreen(c: Camera, w: number, h: number, x: number, y: number): [number, number] {
  return [(x - c.cx) * c.zoom + w / 2, (y - c.cy) * c.zoom + h / 2];
}

export function screenToWorld(c: Camera, w: number, h: number, sx: number, sy: number): [number, number] {
  return [(sx - w / 2) / c.zoom + c.cx, (sy - h / 2) / c.zoom + c.cy];
}

/** Zooms by `factor` keeping the world point under (sx, sy) fixed. */
export function zoomAt(c: Camera, w: number, h: number, sx: number, sy: number, factor: number): Camera {
  const zoom = clampZoom(c.zoom * factor);
  const [wx, wy] = screenToWorld(c, w, h, sx, sy);
  return { zoom, cx: wx - (sx - w / 2) / zoom, cy: wy - (sy - h / 2) / zoom };
}

export function panBy(c: Camera, dxPx: number, dyPx: number): Camera {
  return { zoom: c.zoom, cx: c.cx - dxPx / c.zoom, cy: c.cy - dyPx / c.zoom };
}

/** Bounds of the listed points (all when `only` is omitted); null when there are none. */
export function boundsOf(pos: Float32Array, only?: ArrayLike<number>): Bounds | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const count = only ? only.length : pos.length / 2;
  if (count === 0) return null;
  for (let k = 0; k < count; k++) {
    const i = only ? only[k]! : k;
    const x = pos[i * 2]!;
    const y = pos[i * 2 + 1]!;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/** The camera that shows `b` with `pad` CSS pixels around it. */
export function fitBounds(b: Bounds | null, w: number, h: number, pad = 48, maxZoom = 2.5): Camera {
  if (!b || w <= 0 || h <= 0) return { cx: 0, cy: 0, zoom: 1 };
  const bw = Math.max(b.maxX - b.minX, 1);
  const bh = Math.max(b.maxY - b.minY, 1);
  const zoom = Math.min(maxZoom, clampZoom(Math.min((w - pad * 2) / bw, (h - pad * 2) / bh)));
  return { cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, zoom };
}

/** Eases `a` toward `b`; returns `b` itself when close enough to be done. */
export function easeCamera(a: Camera, b: Camera, t: number): Camera {
  const lz = Math.log(a.zoom) + (Math.log(b.zoom) - Math.log(a.zoom)) * t;
  const zoom = Math.exp(lz);
  const near = Math.abs(Math.log(b.zoom) - Math.log(a.zoom)) < 0.002 && Math.hypot(b.cx - a.cx, b.cy - a.cy) * b.zoom < 0.4;
  if (near) return b;
  return { zoom, cx: a.cx + (b.cx - a.cx) * t, cy: a.cy + (b.cy - a.cy) * t };
}
