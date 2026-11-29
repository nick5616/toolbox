/**
 * The CPU compositor: the exact reference (SPEC §2.4). `compositeFrame`
 * implements the composite rule bit for bit like `Composite` in
 * `modules/flipbook/ink.go` (both read `core/testdata/flipbook-composite.json`):
 *
 * - start from the backdrop: the frame's photo pixel if set, else its paper;
 * - then, for each layer bottom → top that isn't hidden, a non-zero index
 *   replaces the pixel with `inks[index - 1]`. No blending, ever.
 *
 * The Stage, thumbnails and every export use that rule. The Desk adds the
 * tracing guide and onion skin *under* the current frame's ink; those are
 * Desk-only, never part of the rule. The WebGL compositor (Wave 1, F1) must
 * match `compositeFrame` on ink-only frames and is checked against it.
 */
import type { ComposeFrame, Compositor, InkBitmap, LayerId, OnionFrame, OnionFrames, PhotoImage, PhotoPixels } from "../types";

/** Parses "#rrggbb" (anything else is black, as in Go). */
export function parseHex(s: string): [number, number, number] {
  const m = /^#([0-9a-fA-F]{6})$/.exec(s);
  if (!m) return [0, 0, 0];
  const v = parseInt(m[1] as string, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function isPixels(p: PhotoImage): p is PhotoPixels {
  return (p as PhotoPixels).data !== undefined;
}

/** Reads a photo's RGBA (a bitmap needs a canvas, so only where one exists). */
export function photoPixels(p: PhotoImage): PhotoPixels {
  if (isPixels(p)) return p;
  const c = document.createElement("canvas");
  c.width = p.width;
  c.height = p.height;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("No 2D canvas to read the photo");
  ctx.drawImage(p, 0, 0);
  const d = ctx.getImageData(0, 0, p.width, p.height);
  return { w: d.width, h: d.height, data: d.data };
}

/** Fills `out` (w × h RGBA) with the frame's backdrop. */
function paintBackdrop(out: Uint8ClampedArray, w: number, h: number, paper: string, photo: PhotoImage | null): void {
  const [pr, pg, pb] = parseHex(paper);
  if (!photo) {
    for (let o = 0; o < out.length; o += 4) {
      out[o] = pr;
      out[o + 1] = pg;
      out[o + 2] = pb;
      out[o + 3] = 255;
    }
    return;
  }
  const p = photoPixels(photo);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (x < p.w && y < p.h) {
        const s = (y * p.w + x) * 4;
        out[o] = p.data[s] as number;
        out[o + 1] = p.data[s + 1] as number;
        out[o + 2] = p.data[s + 2] as number;
      } else {
        out[o] = pr;
        out[o + 1] = pg;
        out[o + 2] = pb;
      }
      out[o + 3] = 255;
    }
  }
}

/** Draws a frame's visible layers over `out`, bottom → top, replacing pixels. */
function paintInks(out: Uint8ClampedArray, w: number, h: number, inks: readonly string[], layers: ComposeFrame["layers"]): void {
  const pal = inks.map(parseHex);
  for (const l of layers) {
    const bmp = l.bitmap;
    if (l.hidden || !bmp || bmp.w < 1 || bmp.h < 1 || bmp.data.length < bmp.w * bmp.h) continue;
    const cw = Math.min(w, bmp.w);
    const ch = Math.min(h, bmp.h);
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const v = bmp.data[y * bmp.w + x] as number;
        if (v === 0 || v > 16) continue;
        const c = pal[v - 1] ?? [0, 0, 0];
        const o = (y * w + x) * 4;
        out[o] = c[0];
        out[o + 1] = c[1];
        out[o + 2] = c[2];
        out[o + 3] = 255;
      }
    }
  }
}

/**
 * The exact composite of one frame as w × h RGBA (alpha always 255). `paper`
 * is used when the frame carries none.
 */
export function compositeFrame(w: number, h: number, inks: readonly string[], f: ComposeFrame, paper = "#ffffff"): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  paintBackdrop(out, w, h, f.paper || paper, f.photo);
  paintInks(out, w, h, inks, f.layers);
  return out;
}

/** Nearest-neighbour downscale of RGBA (thumbnails never blur ink). */
export function scaleNearest(src: Uint8ClampedArray, sw: number, sh: number, dw: number, dh: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y++) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / dh));
    for (let x = 0; x < dw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / dw));
      const s = (sy * sw + sx) * 4;
      const o = (y * dw + x) * 4;
      out[o] = src[s] as number;
      out[o + 1] = src[s + 1] as number;
      out[o + 2] = src[s + 2] as number;
      out[o + 3] = 255;
    }
  }
  return out;
}

function blend(out: Uint8ClampedArray, o: number, r: number, g: number, b: number, a: number): void {
  out[o] = Math.round((out[o] as number) * (1 - a) + r * a);
  out[o + 1] = Math.round((out[o + 1] as number) * (1 - a) + g * a);
  out[o + 2] = Math.round((out[o + 2] as number) * (1 - a) + b * a);
}

export interface OnionTints {
  /** Colour mixed into frames before the current one. */
  before: string;
  /** Colour mixed into frames after it. */
  after: string;
}
export const DEFAULT_ONION_TINTS: OnionTints = { before: "#e0883a", after: "#3a88e0" };

/** How strongly a ghost at `distance` shows: the nearest at `opacity`, farther ones fading. */
export function onionAlpha(opacity: number, distance: number): number {
  return Math.max(0, Math.min(1, opacity)) / Math.max(1, distance);
}

function paintOnion(out: Uint8ClampedArray, w: number, h: number, inks: readonly string[], onion: OnionFrames, tints: OnionTints): void {
  const pal = inks.map(parseHex);
  // Farthest first, so nearer ghosts sit on top.
  const order: OnionFrame[] = [...onion.frames].sort((a, b) => b.distance - a.distance);
  for (const g of order) {
    const a = onionAlpha(onion.opacity, g.distance);
    if (a <= 0) continue;
    const tint = onion.tint ? parseHex(g.side === "before" ? tints.before : tints.after) : null;
    if (onion.photos && g.frame.photo) {
      const p = photoPixels(g.frame.photo);
      for (let y = 0; y < Math.min(h, p.h); y++) {
        for (let x = 0; x < Math.min(w, p.w); x++) {
          const s = (y * p.w + x) * 4;
          blend(out, (y * w + x) * 4, p.data[s] as number, p.data[s + 1] as number, p.data[s + 2] as number, a * 0.5);
        }
      }
    }
    // The ghost is the frame's ink only (its paper would wash the Desk out).
    const top: Array<number | undefined> = new Array<number | undefined>(w * h).fill(undefined);
    for (const l of g.frame.layers) {
      const bmp: InkBitmap | null = l.bitmap;
      if (l.hidden || !bmp) continue;
      for (let y = 0; y < Math.min(h, bmp.h); y++) {
        for (let x = 0; x < Math.min(w, bmp.w); x++) {
          const v = bmp.data[y * bmp.w + x] as number;
          if (v > 0 && v <= 16) top[y * w + x] = v;
        }
      }
    }
    for (let i = 0; i < top.length; i++) {
      const v = top[i];
      if (v === undefined) continue;
      let c = pal[v - 1] ?? [0, 0, 0];
      if (tint) c = [Math.round(c[0] * 0.6 + tint[0] * 0.4), Math.round(c[1] * 0.6 + tint[1] * 0.4), Math.round(c[2] * 0.6 + tint[2] * 0.4)];
      blend(out, i * 4, c[0], c[1], c[2], a);
    }
  }
}

/**
 * The Desk picture: backdrop, then the tracing guide at its opacity, then the
 * onion skin ghosts, then the current frame's ink on top (exact).
 */
export function compositeDesk(w: number, h: number, inks: readonly string[], f: ComposeFrame, onion?: OnionFrames, paper = "#ffffff", tints: OnionTints = DEFAULT_ONION_TINTS): Uint8ClampedArray {
  const out = new Uint8ClampedArray(w * h * 4);
  paintBackdrop(out, w, h, f.paper || paper, f.photo);
  if (f.guide && f.guideOpacity > 0) {
    const g = photoPixels(f.guide);
    const a = Math.min(1, f.guideOpacity);
    for (let y = 0; y < Math.min(h, g.h); y++) {
      for (let x = 0; x < Math.min(w, g.w); x++) {
        const s = (y * g.w + x) * 4;
        blend(out, (y * w + x) * 4, g.data[s] as number, g.data[s + 1] as number, g.data[s + 2] as number, a);
      }
    }
  }
  if (onion && onion.frames.length > 0) paintOnion(out, w, h, inks, onion, tints);
  paintInks(out, w, h, inks, f.layers);
  return out;
}

/** Where a compositor puts pixels (a canvas in the app, a recorder in tests). */
export type Present = (target: "stage" | "desk", rgba: Uint8ClampedArray, w: number, h: number) => void;

export interface CanvasLike {
  width: number;
  height: number;
  getContext(type: "2d"): CanvasRenderingContext2D | null;
}

export interface CpuCompositorOptions {
  width: number;
  height: number;
  stage?: CanvasLike;
  desk?: CanvasLike;
  /** Overrides how pixels reach the screen (tests). */
  present?: Present;
  onionTints?: OnionTints;
}

/** The CPU `Compositor`. */
export function createCpuCompositor(opts: CpuCompositorOptions): Compositor {
  const { width: w, height: h } = opts;
  let paper = "#ffffff";
  let inks: readonly string[] = [];
  let disposed = false;
  const present: Present =
    opts.present ??
    ((target, rgba, pw, ph) => {
      const canvas = target === "stage" ? opts.stage : opts.desk;
      if (!canvas) return;
      if (canvas.width !== pw) canvas.width = pw;
      if (canvas.height !== ph) canvas.height = ph;
      canvas.getContext("2d")?.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, pw, ph), 0, 0);
    });
  return {
    setPalette(p, i) {
      paper = p;
      inks = [...i];
    },
    drawFrame(target, f, onion) {
      if (disposed) return;
      const rgba = target === "stage" ? compositeFrame(w, h, inks, f, paper) : compositeDesk(w, h, inks, f, onion, paper, opts.onionTints);
      present(target, rgba, w, h);
    },
    // The CPU path reads bitmaps from each ComposeFrame when it draws, so there
    // is nothing to upload (the GL compositor keeps textures and does).
    uploadRect(_frame: string, _layer: LayerId) {},
    async readThumb(f, width) {
      const tw = Math.max(1, Math.round(width));
      const th = Math.max(1, Math.round((h * tw) / w));
      const px = scaleNearest(compositeFrame(w, h, inks, f, paper), w, h, tw, th);
      if (typeof createImageBitmap !== "function" || typeof ImageData === "undefined") throw new Error("createImageBitmap is unavailable here");
      return createImageBitmap(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, tw, th));
    },
    dispose() {
      disposed = true;
    },
  };
}
