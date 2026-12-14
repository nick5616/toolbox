/** Colours for the renderer: parsing CSS token values and the palette shape. */

export type RGB = [number, number, number];

/** Parses `#rgb`, `#rrggbb`, `rgb()`/`rgba()`; null when it can't. */
export function parseColor(input: string): RGB | null {
  const s = input.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) {
    const h = m[1]!;
    return [parseInt(h[0]! + h[0]!, 16) / 255, parseInt(h[1]! + h[1]!, 16) / 255, parseInt(h[2]! + h[2]!, 16) / 255];
  }
  m = /^#([0-9a-f]{6})(?:[0-9a-f]{2})?$/.exec(s);
  if (m) {
    const h = m[1]!;
    return [parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255];
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(s);
  if (m) return [Number(m[1]) / 255, Number(m[2]) / 255, Number(m[3]) / 255];
  return null;
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Everything the renderer colours with (the tool reads it from the CSS tokens). */
export interface Palette {
  /** One colour per node kind (NODE_KINDS order). */
  kinds: RGB[];
  ember: RGB;
  signal: RGB;
  background: RGB;
  /** Edges at rest. */
  edge: RGB;
  /** Dark themes add light onto the background; light themes ("Steel") draw ink with alpha. */
  additive: boolean;
}

/** Fallback palette (the Forge dark values). */
export const FORGE_DARK: Palette = {
  kinds: [
    [0.91, 0.957, 1], // note: ice
    [0.361, 0.949, 0.627], // project: phosphor
    [0.62, 0.66, 0.72], // file: steel
    [0.93, 0.95, 0.98], // tool: bright
    [0.706, 0.549, 1], // pipeline: aurora
    [0.45, 0.5, 0.56], // tag
  ],
  ember: [1, 0.549, 0.259],
  signal: [0.31, 0.82, 1],
  background: [0.047, 0.055, 0.067],
  edge: [0.55, 0.62, 0.72],
  additive: true,
};
