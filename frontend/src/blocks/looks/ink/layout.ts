/**
 * The geometry of the landscape, pure: the same scene, view and size always
 * give the same columns. Painting and hit-testing both read this.
 */
import { clamp, fbm1, hash, lerp, meanOver, noise1, sample, seedOf, smoothstep } from "../common/rand";
import type { InkBlock, InkHit, InkPart, InkScene, InkStage, InkView } from "./types";

export const SPURS = 3;

export interface RangeLayer {
  part: InkPart;
  /** Foot of the mountain (px). */
  base: number;
  /** Tallest it can stand (px). */
  amp: number;
  /** crest[k][col] = y in px; base where nothing stands. k = 0 is the far main ridge. */
  crest: Float32Array[];
  /** Per column: how much pigment (0..1), paleness, lushness, flatness, wetness. */
  mask: Float32Array;
  pale: Float32Array;
  lush: Float32Array;
  flat: Float32Array;
  wet: Float32Array;
}

export interface InkLayout {
  w: number;
  h: number;
  /** px per design unit (scroll height / 720). */
  u: number;
  cols: number;
  view: InkView;
  pxPerBar: number;
  water: number;
  ranges: RangeLayer[];
  threads: { part: InkPart; y: Float32Array; width: Float32Array; home: number }[];
  others: InkPart[];
  pin: { x: number; y: number; r: number } | null;
}

export const xOf = (l: { view: InkView; pxPerBar: number }, bar: number): number => (bar - l.view.from) * l.pxPerBar;
export const barAt = (l: { view: InkView; pxPerBar: number }, x: number): number => l.view.from + x / l.pxPerBar;

export function blocksOf(scene: InkScene, part: string): InkBlock[] {
  return scene.blocks.filter((b) => b.part === part);
}

/** The block of a part that covers a bar, or a whole-scroll bloom one if the part has none. */
export function blockAt(scene: InkScene, part: string, bar: number): InkBlock | null {
  let own = false;
  for (const b of scene.blocks) {
    if (b.part !== part) continue;
    own = true;
    if (bar >= b.bar && bar < b.bar + b.bars) return b;
  }
  return own || bar < 0 || bar >= scene.bars ? null : { id: "", part, bar: 0, bars: scene.bars, stage: "bloom" };
}

/** What a stage does to a mountain's body. Seed, sprout, gone-to-seed and roots are drawn as strokes instead. */
export function stageShape(stage: InkStage): { mask: number; height: number; pale: number; lush: number; flat: number } {
  switch (stage) {
    case "seed":
      return { mask: 0, height: 0.5, pale: 0, lush: 0, flat: 0 };
    case "sprout":
      return { mask: 0.24, height: 0.7, pale: 0.6, lush: 0, flat: 0 };
    case "bud":
      return { mask: 0.9, height: 0.55, pale: 0.72, lush: 0, flat: 0 };
    case "bloom":
      return { mask: 1, height: 1, pale: 0, lush: 0, flat: 0 };
    case "overgrown":
      return { mask: 1, height: 1.16, pale: 0, lush: 1, flat: 0 };
    case "gone-to-seed":
      return { mask: 0, height: 0.8, pale: 0, lush: 0, flat: 0 };
    case "pressed":
      return { mask: 1, height: 0.27, pale: 0.1, lush: 0, flat: 1 };
    case "roots":
      return { mask: 0, height: 0.2, pale: 0, lush: 0, flat: 0 };
  }
}

/**
 * Mountain outline 0..1 at a bar position: ridged noise in bar space, octaves
 * entering as they grow wider than a few pixels, so zooming adds detail and
 * never moves what was already there.
 */
export function ridge(bar: number, pxPerBar: number, sharp: number, seed: number): number {
  let v = 0;
  let norm = 0;
  let amp = 1;
  for (let o = 0; o < 8; o++) {
    const period = 9 / 2.15 ** o; // bars
    const seen = smoothstep(5, 18, period * pxPerBar);
    if (seen <= 0) break;
    const x = bar / period + noise1(bar / period / 2, seed + 90 + o) * 0.9;
    const n = noise1(x, seed + o * 17);
    const r = Math.pow(1 - Math.abs(2 * n - 1), 0.9 + sharp * 0.9);
    // the octaves that are a hand's width on screen lead, so a close view is mountains too
    const hand = Math.exp(-(Math.log2((period * pxPerBar) / 210) ** 2) / 1.4);
    const a = (amp + 0.75 * hand) * seen;
    v += r * a;
    norm += a;
    amp *= 0.46;
  }
  // summed octaves crowd the middle; pull them apart again
  return norm ? clamp((v / norm - 0.5) * 1.45 + 0.52) : 0.5;
}

/**
 * Summits a couple of bars apart, each as tall as its own stretch of the song
 * deserves: what a close view is made of.
 */
export function summits(bar: number, energy: (b: number) => number, seed: number): number {
  let best = 0;
  for (const [period, share] of [
    [2.6, 1],
    [1.15, 0.62],
  ] as const) {
    const i0 = Math.floor(bar / period);
    for (let i = i0 - 1; i <= i0 + 2; i++) {
      const c = (i + 0.15 + 0.7 * hash(i, 1, seed)) * period;
      const half = period * (0.5 + 0.42 * hash(i, 2, seed));
      const d = Math.abs(bar - c) / half;
      if (d >= 1) continue;
      const lean = bar < c ? 0.85 : 1.25;
      const tall = share * (0.25 + 0.75 * hash(i, 3, seed) ** 0.7) * (0.55 + 0.6 * energy(c));
      best = Math.max(best, tall * (1 - Math.pow(d, 0.75 * lean)) + share * 0.12);
    }
  }
  return clamp(best);
}

/** Parts that stand as mountains, far to near: bright and high at the back, low and heavy in front. */
export function rangeOrder(parts: InkPart[]): InkPart[] {
  const key = (p: InkPart) => {
    let s = 0;
    for (let i = 0; i < p.brightness.length; i++) s += p.brightness[i] as number;
    return p.brightness.length ? s / p.brightness.length : 0;
  };
  return parts.filter((p) => p.role === "range" || p.role === "mist").sort((a, b) => key(b) - key(a) || (a.id < b.id ? -1 : 1));
}

export function layoutInk(scene: InkScene, view: InkView, w: number, h: number, cols: number): InkLayout {
  const u = h / 720;
  const span = Math.max(0.25, view.to - view.from);
  const pxPerBar = w / span;
  const water = h * 0.845;
  const live = scene.parts.filter((p) => !p.muted);
  const order = rangeOrder(scene.parts);
  const n = order.length;
  const colBars = span / cols;
  const ranges: RangeLayer[] = [];
  order.forEach((part, i) => {
    if (part.muted) return;
    const f = n <= 1 ? 0.6 : i / (n - 1); // 0 far, 1 near
    const base = lerp(h * 0.66, water + h * 0.012, Math.pow(f, 0.9));
    const top = n <= 1 ? h * 0.24 : lerp(h * 0.14, h * 0.64, Math.pow(f, 0.75));
    const amp = Math.max(h * 0.07, base - top);
    const seed = seedOf(part.id, scene.seed);
    const L: RangeLayer = {
      part,
      base,
      amp,
      crest: Array.from({ length: SPURS }, () => new Float32Array(cols)),
      mask: new Float32Array(cols),
      pale: new Float32Array(cols),
      lush: new Float32Array(cols),
      flat: new Float32Array(cols),
      wet: new Float32Array(cols),
    };
    const own = blocksOf(scene, part.id);
    const blocks: InkBlock[] = own.length ? own : [{ id: "", part: part.id, bar: 0, bars: scene.bars, stage: "bloom" }];
    const mist = part.role === "mist";
    // Feet of a block slope over this many bars.
    const lean = Math.min(3.2, Math.max(0.5, (58 * u) / pxPerBar));
    const close = smoothstep(22 * u, 110 * u, pxPerBar);
    for (let c = 0; c < cols; c++) {
      const bar = view.from + (c + 0.5) * colBars;
      let mask = 0;
      let height = 0;
      let pale = 0;
      let lush = 0;
      let flat = 0;
      let wet = 0;
      let weight = 0;
      for (const b of blocks) {
        const painted = b.drying === undefined ? b.bars : b.bars * clamp(b.drying * 1.8);
        const edge = lean * (0.7 + 0.6 * noise1(bar * 1.7, seed + 5));
        const inside = smoothstep(b.bar - edge * 0.5, b.bar + edge * 0.5, bar) * (1 - smoothstep(b.bar + painted - edge * 0.5, b.bar + painted + edge * 0.5, bar));
        if (inside <= 0) continue;
        const s = stageShape(b.stage);
        weight += inside;
        // a stage with no body slopes the mountain away instead of cutting it
        height += inside * (s.mask > 0 ? s.height : 0);
        mask += inside * s.mask;
        pale += inside * s.pale;
        lush += inside * s.lush;
        flat += inside * s.flat;
        if (b.drying !== undefined) wet += inside * (1 - clamp((b.drying - 0.35) / 0.65));
      }
      if (weight > 0) {
        const k = Math.max(1, weight);
        height /= k;
        // colour and state mix where blocks meet; presence follows the outline
        pale /= weight;
        lush /= weight;
        flat /= weight;
        wet /= weight;
        mask = (mask / weight) * smoothstep(0, 0.3, weight);
      }
      const fray = Math.min(scene.bars / 8, 3.5) * (0.6 + 0.8 * noise1(bar * 1.1, seed + 8));
      const endFade = smoothstep(-0.3, fray, bar) * (1 - smoothstep(scene.bars - fray, scene.bars + 0.3, bar));
      const i0 = bar * part.perBar;
      const half = (Math.max(colBars * 10, 1.1) * part.perBar) / 2;
      const E = meanOver(part.energy, i0 - half, i0 + half);
      const D = meanOver(part.density, i0 - half, i0 + half);
      const present = smoothstep(0.02, 0.14, E);
      mask *= present * endFade;
      L.mask[c] = mask;
      L.pale[c] = pale;
      L.lush[c] = lush;
      L.flat[c] = flat;
      L.wet[c] = wet;
      for (let k = 0; k < SPURS; k++) {
        const off = k * 1.37;
        let r = ridge(bar + off, pxPerBar, clamp(0.35 + D * 0.6 - flat), seed + k * 101);
        if (close > 0 && !flat) r = lerp(r, summits(bar + off, (b) => sample(part.energy, b * part.perBar), seed + k * 61) * 0.95 + (r - 0.5) * 0.25, close);
        const share = k === 0 ? 1 : k === 1 ? 0.68 : 0.4;
        const shape = flat ? 0.55 + 0.12 * noise1(bar, seed) : mist ? 0.32 + 0.3 * r : lerp(0.34 + 0.66 * r, r * 1.08, close);
        let rise = amp * share * (0.16 + 0.84 * Math.pow(E, 1.25)) * shape * height;
        if (k > 0) rise *= 0.6 + 0.8 * noise1(bar / 3.1 + k * 7, seed + 3);
        rise += u * 2.5 * (fbm1(bar * Math.max(1, pxPerBar / 9), seed + k, 3) - 0.5) * (1 - flat);
        (L.crest[k] as Float32Array)[c] = base - Math.max(0, rise) * smoothstep(0, 0.3, height) * present * endFade;
      }
    }
    ranges.push(L);
  });

  const threads = live
    .filter((p) => p.role === "thread")
    .map((part, ti) => {
      const y = new Float32Array(cols);
      const width = new Float32Array(cols);
      const seed = seedOf(part.id, scene.seed);
      const home = h * (0.17 + 0.06 * ti);
      let last = 0.5;
      for (let c = 0; c < cols; c++) {
        const bar = view.from + (c + 0.5) * colBars;
        const i0 = bar * part.perBar;
        // Loudness over about a beat (the line breathes with phrases, not syllables).
        const half = (Math.max(colBars * 6, 0.5) * part.perBar) / 2;
        const E = meanOver(part.energy, i0 - half, i0 + half);
        const p = part.pitch ? meanOver(part.pitch, i0 - half * 2, i0 + half * 2) : 0.5;
        if (p >= 0 && E > 0.12) last = lerp(last, p, clamp(colBars * 1.6, 0.02, 0.4));
        const b = blockAt(scene, part.id, bar);
        y[c] = home - (last - 0.5) * h * 0.17 + Math.sin(bar * 1.9 + seed) * h * 0.011 + (noise1(bar * 0.8, seed) - 0.5) * h * 0.022;
        width[c] = b && stageShape(b.stage).mask > 0.5 ? smoothstep(0.07, 0.7, E) * stageShape(b.stage).height : 0;
      }
      // A second pass both ways so the ribbon flows instead of stepping.
      const k = clamp(colBars * 3, 0.04, 0.5);
      for (let c = 1; c < cols; c++) y[c] = lerp(y[c - 1] as number, y[c] as number, k);
      for (let c = cols - 2; c >= 0; c--) y[c] = lerp(y[c + 1] as number, y[c] as number, k);
      return { part, y, width, home };
    });

  let pin: InkLayout["pin"] = null;
  if (scene.pin) {
    const bar = scene.pin.bar;
    pin = { x: (bar - view.from) * pxPerBar, y: h * 0.2, r: h * 0.066 };
  }
  return { w, h, u, cols, view: { from: view.from, to: view.from + span }, pxPerBar, water, ranges, threads, others: live.filter((p) => p.role === "reeds" || p.role === "birds" || p.role === "stones"), pin };
}

export const colAt = (l: InkLayout, x: number): number => Math.max(0, Math.min(l.cols - 1, Math.floor((x / l.w) * l.cols)));

/** The top of a range at a column: the highest of its spurs. */
export function topAt(r: RangeLayer, c: number): number {
  let y = r.base;
  for (const k of r.crest) y = Math.min(y, k[c] as number);
  return y;
}

export function hitInk(l: InkLayout, scene: InkScene, x: number, y: number): InkHit {
  const bar = barAt(l, x);
  const c = colAt(l, x);
  if (l.pin && Math.hypot(x - l.pin.x, y - l.pin.y) <= l.pin.r) return { kind: "pin", bar };
  for (const p of scene.plots ?? []) {
    if (bar >= p.bar && bar < p.bar + p.bars && y > l.h * 0.4 && y < l.water) return { kind: "plot", plot: p.id, bar };
  }
  for (const p of scene.paths ?? []) {
    if (bar >= p.atBar && bar <= p.atBar + p.bars && Math.abs(y - pathY(l, p, bar)) < 10 * l.u) return { kind: "path", path: p.id, bar };
  }
  const part = (id: string): InkHit => ({ kind: "part", part: id, block: blockAt(scene, id, bar)?.id || null, bar });
  for (const t of l.threads) {
    if ((t.width[c] as number) > 0.05 && Math.abs(y - (t.y[c] as number)) < 12 * l.u) return part(t.part.id);
  }
  const reeds = l.others.find((p) => p.role === "reeds");
  if (reeds && y > l.water && y < l.water + l.h * 0.11 && blockAt(scene, reeds.id, bar)) return part(reeds.id);
  for (const p of l.others) {
    for (const hit of p.hits ?? []) {
      const at = hitPlace(l, p, hit.bar);
      if (Math.hypot(x - at.x, y - at.y) < 12 * l.u) return part(p.id);
    }
  }
  for (let i = l.ranges.length - 1; i >= 0; i--) {
    const r = l.ranges[i] as RangeLayer;
    if ((r.mask[c] as number) > 0.05 && y >= topAt(r, c) - 3 * l.u && y <= r.base) return part(r.part.id);
  }
  // Strokes without a body (seed, sprout, roots) still answer near the foot.
  for (let i = l.ranges.length - 1; i >= 0; i--) {
    const r = l.ranges[i] as RangeLayer;
    const b = blockAt(scene, r.part.id, bar);
    if (b && stageShape(b.stage).mask < 0.5 && y > r.base - r.amp * 0.4 && y < r.base + 30 * l.u) return part(r.part.id);
  }
  return { kind: "sky", bar };
}

/** Where a bird or a stone sits. */
export function hitPlace(l: InkLayout, p: InkPart, bar: number): { x: number; y: number } {
  const s = seedOf(p.id);
  const k = Math.round(bar * 16);
  const x = xOf(l, bar);
  if (p.role === "stones") return { x, y: l.water - l.h * 0.004 + hash(k, 1, s) * l.h * 0.015 };
  return { x, y: l.h * (0.07 + 0.2 * hash(k, 2, s)) };
}

export function pathY(l: InkLayout, p: { atBar: number; bars: number; rise: number; id: string }, bar: number): number {
  const t = clamp((bar - p.atBar) / p.bars);
  return l.h * 0.7 - p.rise * l.h * 0.22 * smoothstep(0, 1, t) + Math.sin(t * 9 + seedOf(p.id)) * 5 * l.u * t;
}
