/**
 * Everything drawn by hand over the washes: water, reeds, pines, the voice's
 * thread, seeds and roots, birds, stones, ghosts, plots and paths. All places
 * are anchored to bars, so panning and zooming never reshuffle them.
 */
import { clamp, hash, noise1, noise2, rgba, sample, seedOf, smoothstep } from "../common/rand";
import { CINNABAR, INK, PENCIL, pigmentOf, SILK } from "./pigments";
import { barAt, blockAt, colAt, hitPlace, pathY, stageShape, xOf, type InkLayout, type RangeLayer } from "./layout";
import type { InkPart, InkScene, InkTone } from "./types";

type G = CanvasRenderingContext2D;

/** A grid step in bars that is at least `px` wide, a power of two so marks stay put while zooming. */
export const stepFor = (l: InkLayout, px: number): number => 2 ** Math.ceil(Math.log2(Math.max(1e-4, (px * l.u) / l.pxPerBar)));

const valueAt = (p: InkPart, a: ArrayLike<number>, bar: number) => sample(a, bar * p.perBar);

/** A brush stroke: tapered, a few hairs, along a quadratic curve. */
export function brush(g: G, x0: number, y0: number, cx: number, cy: number, x1: number, y1: number, w: number, color: string, taper = 1) {
  const N = 9;
  const top: [number, number][] = [];
  const bot: [number, number][] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const a = (1 - t) * (1 - t);
    const b = 2 * t * (1 - t);
    const c = t * t;
    const x = a * x0 + b * cx + c * x1;
    const y = a * y0 + b * cy + c * y1;
    const dx = 2 * (1 - t) * (cx - x0) + 2 * t * (x1 - cx);
    const dy = 2 * (1 - t) * (cy - y0) + 2 * t * (y1 - cy);
    const len = Math.hypot(dx, dy) || 1;
    const half = (w / 2) * (Math.sin(Math.PI * (0.18 + 0.82 * t)) * 0.9 + 0.1) * (1 - taper * t * 0.7);
    top.push([x - (dy / len) * half, y + (dx / len) * half]);
    bot.push([x + (dy / len) * half, y - (dx / len) * half]);
  }
  g.fillStyle = color;
  g.beginPath();
  g.moveTo(...(top[0] as [number, number]));
  for (const p of top) g.lineTo(...p);
  for (let i = bot.length - 1; i >= 0; i--) g.lineTo(...(bot[i] as [number, number]));
  g.closePath();
  g.fill();
}

function visible(l: InkLayout, step: number, scene: InkScene, each: (bar: number, k: number) => void) {
  const from = Math.max(0, Math.floor((l.view.from - 1) / step));
  const to = Math.min(Math.ceil(scene.bars / step), Math.ceil((l.view.to + 1) / step));
  for (let k = from; k < to; k++) each((k + 0.5) * step, k);
}

export function drawWater(g: G, l: InkLayout, scene: InkScene, tone: InkTone) {
  const u = l.u;
  g.save();
  g.lineCap = "round";
  const step = stepFor(l, 26);
  for (let row = 0; row < 7; row++) {
    const y = l.water + u * (12 + row * row * 3.4 + row * 6);
    if (y > l.h - u * 6) break;
    visible(l, step * 2, scene, (bar, k) => {
      const h = hash(k, row, scene.seed + 41);
      if (h > 0.55) return;
      const x = xOf(l, bar) + (hash(k, row, 3) - 0.5) * 40 * u;
      const len = (18 + 66 * hash(k, row, 5)) * u;
      g.strokeStyle = rgba(row < 3 ? [0.2, 0.33, 0.36] : SILK[tone === "day" ? "dusk" : "day"], row < 3 ? 0.2 : 0.16);
      g.lineWidth = (0.6 + h * 1.6) * u;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + len / 2, y - 2.2 * u, x + len, y + u * 0.5);
      g.stroke();
    });
  }
  g.restore();
}

/** Drums: reeds at the water's edge, thick where the hits are. */
export function drawReeds(g: G, l: InkLayout, scene: InkScene, part: InkPart) {
  const u = l.u;
  const seed = seedOf(part.id, scene.seed);
  const step = stepFor(l, 2);
  const base = l.water + u * 14;
  visible(l, step, scene, (at, k) => {
    const bar = at + (hash(k, 1, seed) - 0.5) * step;
    const b = blockAt(scene, part.id, bar);
    if (!b) return;
    const x = xOf(l, bar);
    const E = valueAt(part, part.energy, bar);
    const D = valueAt(part, part.density, bar);
    const clump = noise1(bar * 3.1, seed);
    if (E < 0.06 || hash(k, 2, seed) > 0.25 + E * 0.6 + clump * 0.35) return;
    const s = stageShape(b.stage);
    const y = base + (hash(k, 3, seed) - 0.5) * u * 17;
    let h = u * (16 + 74 * E * (0.3 + 0.7 * clump * clump)) * (0.6 + 0.8 * hash(k, 4, seed)) * (s.lush ? 1.4 : 1);
    let lean = (noise1(bar * 1.9 + 9, seed) - 0.5) * 26 * u + (hash(k, 5, seed) - 0.5) * 8 * u;
    const a = (0.45 + 0.45 * D) * (b.stage === "bud" ? 0.45 : 1);
    if (b.stage === "seed") {
      if (Math.abs(bar - b.bar - step) > step / 2) return;
      g.fillStyle = rgba(INK, 0.85);
      g.beginPath();
      g.ellipse(x, y - 8 * u, 4 * u, 5.5 * u, 0.4, 0, Math.PI * 2);
      g.fill();
      brush(g, x, y - 8 * u, x + 3 * u, y - 16 * u, x + 9 * u, y - 24 * u, 3 * u, rgba(INK, 0.7));
      return;
    }
    if (b.stage === "sprout" && hash(k, 6, seed) > 0.14) return;
    if (b.stage === "roots") {
      brush(g, x, y, x + lean * 0.3, y + h * 0.3, x + lean * 0.7, y + h * 0.55, 1.6 * u, rgba(INK, a * 0.6));
      return;
    }
    if (b.stage === "gone-to-seed") {
      g.fillStyle = rgba(INK, a * 0.8);
      g.beginPath();
      g.ellipse(x + h * 0.4 * hash(k, 8, seed), y - h * (0.4 + hash(k, 7, seed)), 1.6 * u, 0.9 * u, hash(k, 9, seed) * 3, 0, Math.PI * 2);
      g.fill();
      return;
    }
    if (b.stage === "pressed") {
      lean = h * (0.8 + 0.2 * hash(k, 7, seed));
      h *= 0.12;
    }
    const green = hash(k, 10, seed) > 0.72;
    brush(g, x, y, x + lean * 0.15, y - h * 0.62, x + lean, y - h, (1.1 + 1.9 * E) * u, rgba(green ? [0.22, 0.28, 0.14] : INK, a));
    if (hash(k, 11, seed) < E * 0.22 * (s.lush ? 2 : 1)) {
      // a seed head, where the hit is strongest
      brush(g, x + lean, y - h, x + lean + 4 * u, y - h - 3 * u, x + lean + 9 * u, y - h + 2 * u, 3.6 * u, rgba([0.36, 0.23, 0.1], a));
    }
  });
}

/** Pines and moss dots on the ridges: the detail that rewards zooming in. */
export function drawGrowth(g: G, l: InkLayout, scene: InkScene, r: RangeLayer, far: number) {
  const u = l.u;
  if (r.part.role === "mist") return;
  const seed = seedOf(r.part.id, scene.seed) + 7;
  const pig = pigmentOf(r.part.pigment);
  const step = stepFor(l, 13);
  visible(l, step, scene, (at, k) => {
    const bar = at + (hash(k, 1, seed) - 0.5) * step;
    const x = xOf(l, bar);
    if (x < -20 || x > l.w + 20) return;
    const c = colAt(l, x);
    const mask = (r.mask[c] as number) * (1 - (r.pale[c] as number)) * (1 - (r.flat[c] as number));
    if (mask < 0.5) return;
    const spur = hash(k, 2, seed) > 0.55 ? 1 : 0;
    const y = (r.crest[spur] as Float32Array)[c] as number;
    if (r.base - y < 16 * u) return;
    const D = valueAt(r.part, r.part.density, bar);
    const lush = r.lush[c] as number;
    const clump = noise1(bar * 1.3, seed);
    // moss dots: ink pressed flat with the side of the brush
    if (hash(k, 3, seed) < 0.3 + D * 0.35 + lush * 0.4 && clump > 0.42) {
      const n = 2 + Math.floor(hash(k, 4, seed) * 5) + (lush ? 4 : 0);
      for (let i = 0; i < n; i++) {
        g.fillStyle = rgba(INK, (0.42 + 0.4 * hash(k, i, seed)) * (1 - far * 0.5));
        g.beginPath();
        g.ellipse(x + (hash(k, i, seed + 1) - 0.5) * 16 * u, y + (hash(k, i, seed + 2) - 0.15) * 11 * u, (1.1 + 1.6 * hash(k, i, seed + 3)) * u, (0.7 + 0.8 * hash(k, i, seed + 4)) * u, -0.2, 0, Math.PI * 2);
        g.fill();
      }
    }
    if (hash(k, 5, seed) < (D * 0.2 + lush * 0.3) * (0.4 + far * -0.2 + 0.6) && clump > 0.55) {
      const s = (9 + 13 * hash(k, 6, seed)) * u * (1 - far * 0.45) * clamp(l.pxPerBar / (50 * u), 1, 2.1);
      const lean = (hash(k, 7, seed) - 0.5) * s * 0.4;
      brush(g, x, y + 2 * u, x + lean * 0.2, y - s * 0.5, x + lean, y - s, 1.7 * u, rgba(INK, 0.8), 1);
      for (let i = 0; i < 4; i++) {
        const t = 0.35 + i * 0.19;
        const half = s * (0.46 - i * 0.075);
        const py = y - s * t;
        const px = x + lean * t;
        brush(g, px - half, py + 1.6 * u, px, py - 2.8 * u, px + half * (0.8 + 0.4 * hash(k, i, seed + 8)), py + 1.2 * u, (2.8 - i * 0.3) * u, rgba([pig.top[0] * 0.35, pig.top[1] * 0.45, pig.top[2] * 0.35], 0.86), 0.2);
      }
    }
    // overgrown: vines spilling down the face
    if (lush > 0.5 && hash(k, 9, seed) < 0.34) {
      const len = (22 + 50 * hash(k, 10, seed)) * u;
      g.strokeStyle = rgba([0.1, 0.2, 0.12], 0.62);
      g.lineWidth = 0.9 * u;
      g.beginPath();
      g.moveTo(x, y);
      g.bezierCurveTo(x + 9 * u, y + len * 0.2, x - 8 * u, y + len * 0.6, x + 5 * u, y + len);
      g.stroke();
      for (let i = 1; i < 9; i++) {
        g.fillStyle = rgba([0.12, 0.28, 0.17], 0.75);
        g.beginPath();
        g.ellipse(x + Math.sin(i * 1.7) * 5 * u, y + (len * i) / 9, 2.8 * u, 1.4 * u, i, 0, Math.PI * 2);
        g.fill();
      }
    }
  });
}

/** Stages that are strokes rather than mountains: seed, sprout, gone to seed, roots. */
export function drawStages(g: G, l: InkLayout, scene: InkScene, r: RangeLayer) {
  const u = l.u;
  const seed = seedOf(r.part.id, scene.seed) + 19;
  const pig = pigmentOf(r.part.pigment);
  for (const b of scene.blocks) {
    if (b.part !== r.part.id) continue;
    const x0 = xOf(l, b.bar);
    const x1 = xOf(l, b.bar + b.bars);
    if (x1 < -40 || x0 > l.w + 40) continue;
    const heightAt = (bar: number) => r.base - r.amp * (0.18 + 0.7 * valueAt(r.part, r.part.energy, bar)) * (0.55 + 0.45 * noise1(bar * 0.9, seed));
    if (b.stage === "seed") {
      // one dot, alone, with space around it
      const x = x0 + Math.min(16 * u, (x1 - x0) / 2);
      const y = heightAt(b.bar + 0.5);
      g.fillStyle = rgba(pig.top, 0.14);
      g.beginPath();
      g.arc(x, y, 15 * u, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = rgba(pig.top, 0.96);
      g.beginPath();
      for (let i = 0; i <= 26; i++) {
        const a = (i / 26) * Math.PI * 2;
        const rr = 8.5 * u * (0.82 + 0.36 * noise1(i * 0.7, seed)) * (Math.cos(a - 2.4) > 0.85 ? 1.45 : 1);
        const px = x + Math.cos(a) * rr;
        const py = y + Math.sin(a) * rr * 0.9;
        if (i) g.lineTo(px, py);
        else g.moveTo(px, py);
      }
      g.fill();
      brush(g, x - 4 * u, y - 2 * u, x - 16 * u, y - 9 * u, x - 25 * u, y - 4 * u, 4 * u, rgba(pig.top, 0.75));
    } else if (b.stage === "sprout") {
      // a few dry strokes where the ridge will be
      const step = stepFor(l, 15);
      const crestAt = (x: number) => (r.crest[0] as Float32Array)[colAt(l, x)] as number;
      visible(l, step, scene, (bar, k) => {
        if (bar < b.bar + 0.3 || bar > b.bar + b.bars - 0.3 || hash(k, 1, seed) > 0.55) return;
        const x = xOf(l, bar);
        const len = (16 + 26 * hash(k, 2, seed)) * u;
        const y0 = crestAt(x - len / 2);
        const y1 = crestAt(x + len / 2);
        brush(g, x - len / 2, y0, x, crestAt(x) - 3 * u, x + len / 2, y1, (2.6 + 3.4 * hash(k, 4, seed)) * u, rgba([pig.top[0] * 0.7, pig.top[1] * 0.7, pig.top[2] * 0.7], 0.88), 0.7);
        const n = Math.floor(hash(k, 5, seed) * 3);
        for (let i = 0; i < n; i++) {
          const xx = x + (hash(k, 6 + i, seed) - 0.5) * len;
          const yy = crestAt(xx) + 6 * u;
          brush(g, xx, yy, xx - 2 * u, yy + 12 * u, xx - (4 + 6 * hash(k, i, seed)) * u, yy + (18 + 20 * hash(k, i + 4, seed)) * u, 2.2 * u, rgba(pig.mid, 0.6), 0.9);
        }
      });
    } else if (b.stage === "gone-to-seed") {
      const step = stepFor(l, 5);
      visible(l, step, scene, (bar, k) => {
        if (bar < b.bar || bar > b.bar + b.bars) return;
        const t = (bar - b.bar) / b.bars;
        const drift = hash(k, 2, seed);
        const x = xOf(l, bar) + drift * drift * 60 * u;
        const y = heightAt(bar) - (hash(k, 3, seed) - 0.3) * r.amp * (0.25 + t * 0.6);
        const s = (1 + 3.4 * hash(k, 4, seed) ** 2) * u * (1.1 - t * 0.5);
        g.fillStyle = rgba(hash(k, 5, seed) > 0.7 ? pig.mid : pig.top, 0.82 - t * 0.4);
        g.beginPath();
        g.ellipse(x, y, s * 1.5, s * 0.75, -0.5 + hash(k, 6, seed), 0, Math.PI * 2);
        g.fill();
        if (hash(k, 7, seed) > 0.82) brush(g, x, y, x - 6 * u, y + 5 * u, x - 13 * u, y + 7 * u, 1.2 * u, rgba(INK, 0.4));
      });
    } else if (b.stage === "roots") {
      const step = stepFor(l, 30);
      visible(l, step, scene, (bar, k) => {
        if (bar < b.bar || bar > b.bar + b.bars) return;
        const x = xOf(l, bar);
        const grow = (px: number, py: number, ang: number, len: number, w: number, depth: number, id: number) => {
          const ex = px + Math.cos(ang) * len;
          const ey = py + Math.sin(ang) * len;
          brush(g, px, py, px + Math.cos(ang - 0.4) * len * 0.5, py + Math.sin(ang - 0.4) * len * 0.5, ex, ey, w, rgba([0.2, 0.13, 0.08], 0.7), 0.6);
          if (depth > 0) for (let i = 0; i < 2; i++) grow(ex, ey, ang + (i ? 0.75 : -0.65) * (0.5 + hash(k, id + i, seed)), len * 0.68, w * 0.62, depth - 1, id * 2 + i + 1);
        };
        const E = 0.3 + 0.7 * valueAt(r.part, r.part.energy, bar);
        grow(x, r.base - r.amp * 0.06, Math.PI / 2 + (hash(k, 1, seed) - 0.5), r.amp * 0.11 * E + 9 * u, 3.6 * u, 3, 1);
      });
      // the ground line they hang from
      g.strokeStyle = rgba(INK, 0.45);
      g.lineWidth = u;
      g.beginPath();
      g.moveTo(x0, r.base - r.amp * 0.06);
      g.lineTo(x1, r.base - r.amp * 0.06);
      g.stroke();
    } else if (b.stage === "pressed") {
      // two strips of gummed paper holding it down
      for (const [x, s] of [
        [x0 + 18 * u, -0.55],
        [x1 - 18 * u, 0.5],
      ] as const) {
        g.save();
        g.translate(x, r.base - r.amp * 0.12);
        g.rotate(s);
        g.fillStyle = "rgba(242,234,206,.66)";
        g.fillRect(-19 * u, -6 * u, 38 * u, 12 * u);
        g.restore();
      }
    }
  }
}

/** The voice: a cinnabar ribbon that swells with loudness and breaks where it rests. */
export function drawThread(g: G, l: InkLayout, y: Float32Array, width: Float32Array, seed: number) {
  const u = l.u;
  const dx = l.w / l.cols;
  let start = -1;
  const run = (a: number, b: number) => {
    if (b - a < 2) return;
    const pts: { x: number; y: number; w: number }[] = [];
    const stride = Math.max(1, Math.round((2.5 * u) / dx));
    for (let c = a; c <= b; c += stride) {
      const i = Math.min(b, c);
      const x = (i + 0.5) * dx;
      const bar = barAt(l, x);
      const ends = smoothstep(a, a + 12, i) * (1 - smoothstep(b - 12, b, i));
      const twist = 0.55 + 0.45 * Math.abs(Math.sin(bar * 1.7 + noise1(bar * 0.6, seed) * 5));
      pts.push({ x, y: y[i] as number, w: u * (1.6 + 13 * Math.pow(width[i] as number, 1.6) * twist) * (0.2 + 0.8 * ends) });
    }
    for (const [off, alpha, grow] of [
      [1.8, 0.2, 1.5],
      [0, 0.95, 1],
    ] as const) {
      g.fillStyle = rgba(CINNABAR, alpha);
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y - (p.w * grow) / 2 + off * u) : g.moveTo(p.x, p.y - (p.w * grow) / 2 + off * u)));
      for (let i = pts.length - 1; i >= 0; i--) {
        const p = pts[i] as { x: number; y: number; w: number };
        g.lineTo(p.x, p.y + (p.w * grow) / 2 + off * u);
      }
      g.closePath();
      g.fill();
    }
    // the dry hairs of the brush
    g.strokeStyle = "rgba(240,222,190,.34)";
    g.lineWidth = 0.7 * u;
    g.beginPath();
    pts.forEach((p, i) => {
      const yy = p.y + p.w * 0.16 * (noise1(i * 0.21, seed) - 0.5) * 3;
      if (i && p.w > 6 * u && noise1(i * 0.13, seed + 2) > 0.45) g.lineTo(p.x, yy);
      else g.moveTo(p.x, yy);
    });
    g.stroke();
  };
  const bridge = Math.round((0.7 * l.pxPerBar) / dx);
  // Through short rests the thread goes on as a hair.
  g.strokeStyle = rgba(CINNABAR, 0.5);
  g.lineWidth = 0.9 * u;
  g.beginPath();
  let end = -1;
  for (let c = 0; c < l.cols; c++) {
    if ((width[c] as number) <= 0.04) continue;
    if (end >= 0 && c - end > 1 && c - end < (3 * l.pxPerBar) / dx) {
      const mid = (((end + c) / 2) * dx) | 0;
      g.moveTo((end + 0.5) * dx, y[end] as number);
      g.quadraticCurveTo(mid, ((y[end] as number) + (y[c] as number)) / 2 + 7 * u, (c + 0.5) * dx, y[c] as number);
    }
    end = c;
  }
  g.stroke();
  let lastOn = -1;
  for (let c = 0; c <= l.cols; c++) {
    const on = c < l.cols && (width[c] as number) > 0.04;
    if (on) {
      if (start < 0) start = c;
      lastOn = c;
    } else if (start >= 0 && (c - lastOn > bridge || c === l.cols)) {
      run(start, lastOn);
      start = -1;
    }
  }
}

export function drawHits(g: G, l: InkLayout, scene: InkScene, p: InkPart) {
  const u = l.u;
  const seed = seedOf(p.id, scene.seed);
  const pig = pigmentOf(p.pigment);
  for (const hit of p.hits ?? []) {
    if (hit.bar < l.view.from - 1 || hit.bar > l.view.to + 1 || !blockAt(scene, p.id, hit.bar)) continue;
    const at = hitPlace(l, p, hit.bar);
    const k = Math.round(hit.bar * 16);
    if (p.role === "birds") {
      const s = (5 + 11 * hit.strength) * u;
      const tilt = (hash(k, 3, seed) - 0.5) * 0.7;
      g.save();
      g.translate(at.x, at.y);
      g.rotate(tilt);
      const flap = 0.3 + 0.7 * hash(k, 4, seed);
      brush(g, 0, 0, -s * 0.5, -s * flap, -s * 1.25, -s * 0.15, 2.6 * u, rgba(INK, 0.82));
      brush(g, 0, 0, s * 0.45, -s * flap * 1.1, s * 1.15, -s * 0.35, 2.6 * u, rgba(INK, 0.82));
      g.restore();
    } else {
      const s = (6 + 14 * hit.strength) * u;
      g.fillStyle = rgba([pig.mid[0] * 0.8, pig.mid[1] * 0.8, pig.mid[2] * 0.8], 0.9);
      g.beginPath();
      for (let i = 0; i <= 14; i++) {
        const a = Math.PI + (i / 14) * Math.PI;
        const rr = s * (0.8 + 0.4 * noise1(i * 0.8 + k, seed));
        const px = at.x + Math.cos(a) * rr * 1.35;
        const py = at.y + Math.sin(a) * rr * 0.75;
        if (i) g.lineTo(px, py);
        else g.moveTo(px, py);
      }
      g.closePath();
      g.fill();
      g.strokeStyle = rgba(INK, 0.8);
      g.lineWidth = 1.6 * u;
      g.stroke();
      for (let i = 0; i < 5; i++) {
        g.fillStyle = rgba(INK, 0.6);
        g.beginPath();
        g.arc(at.x + (hash(k, i, seed) - 0.5) * s * 1.8, at.y - hash(k, i + 9, seed) * s * 0.6, 1.4 * u, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
}

const hand = (u: number, size = 15) => `italic ${Math.max(10, size * u)}px "Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif`;

/** Another song's shape on tracing paper laid over ours. */
export function drawGhosts(g: G, l: InkLayout, scene: InkScene) {
  const u = l.u;
  (scene.ghosts ?? []).forEach((ghost, gi) => {
    const n = ghost.energy.length;
    const x0 = xOf(l, 0);
    const x1 = xOf(l, scene.bars);
    const yOf = (v: number) => l.h * (0.6 - gi * 0.03) - v * l.h * 0.36;
    g.save();
    g.beginPath();
    g.moveTo(x0, l.h * 0.66);
    const steps = Math.min(900, Math.ceil((x1 - x0) / 3));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      g.lineTo(x0 + t * (x1 - x0), yOf(sample(ghost.energy, t * (n - 1))));
    }
    g.lineTo(x1, l.h * 0.66);
    const sheet = g.createLinearGradient(0, l.h * 0.2, 0, l.h * 0.66);
    sheet.addColorStop(0, "rgba(250,247,234,.34)");
    sheet.addColorStop(1, "rgba(250,247,234,0)");
    g.fillStyle = sheet;
    g.shadowColor = "rgba(60,54,40,.22)";
    g.shadowBlur = 8 * u;
    g.shadowOffsetY = 3 * u;
    g.fill();
    g.shadowColor = "transparent";
    g.strokeStyle = rgba(PENCIL, 0.8);
    g.lineWidth = 1.1 * u;
    g.setLineDash([9 * u, 4 * u]);
    g.beginPath();
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (i) g.lineTo(x0 + t * (x1 - x0), yOf(sample(ghost.energy, t * (n - 1))));
      else g.moveTo(x0, yOf(sample(ghost.energy, 0)));
    }
    g.stroke();
    g.setLineDash([]);
    for (const t of ghost.turns) {
      const x = xOf(l, t);
      const y = yOf(sample(ghost.energy, (t / scene.bars) * (n - 1)));
      g.beginPath();
      g.moveTo(x, y - 14 * u);
      g.lineTo(x, y + 14 * u);
      g.stroke();
    }
    g.fillStyle = rgba(PENCIL, 0.95);
    g.font = hand(u);
    g.fillText(ghost.name, Math.max(x0, 0) + 14 * u, yOf(sample(ghost.energy, 0)) - (10 + gi * 4) * u);
    g.restore();
  });
}

export function drawHorizonStroke(g: G, l: InkLayout, scene: InkScene) {
  const pts = scene.horizon;
  if (!pts?.length) return;
  g.save();
  g.strokeStyle = rgba(PENCIL, 0.6);
  g.lineWidth = 1.3 * l.u;
  g.setLineDash([2 * l.u, 5 * l.u]);
  g.lineCap = "round";
  g.beginPath();
  pts.forEach((p, i) => {
    const x = xOf(l, p.bar);
    const y = l.h * (0.72 - p.height * 0.56);
    if (i) g.lineTo(x, y);
    else g.moveTo(x, y);
  });
  g.stroke();
  g.restore();
}

export function drawPaths(g: G, l: InkLayout, scene: InkScene) {
  const u = l.u;
  for (const p of scene.paths ?? []) {
    g.save();
    const n = 46;
    for (let i = 0; i <= n; i++) {
      const bar = p.atBar + (i / n) * p.bars;
      const x = xOf(l, bar);
      const y = pathY(l, p, bar);
      g.fillStyle = rgba([0.36, 0.26, 0.16], 0.75 * (1 - (i / n) * 0.7));
      g.beginPath();
      g.ellipse(x, y, (i % 2 ? 2.7 : 1.9) * u, 1.3 * u, Math.atan2(pathY(l, p, bar + p.bars / n) - y, (p.bars / n) * l.pxPerBar), 0, Math.PI * 2);
      g.fill();
    }
    const x = xOf(l, p.atBar);
    g.strokeStyle = rgba([0.36, 0.26, 0.16], 0.85);
    g.lineWidth = 1.2 * u;
    g.beginPath();
    g.arc(x, pathY(l, p, p.atBar), 5 * u, 0, Math.PI * 2);
    g.stroke();
    g.restore();
  }
}

/** Empty plots: the paper shows through, with a pencil note about what would live there. */
export function drawPlots(g: G, l: InkLayout, scene: InkScene, tone: InkTone) {
  const u = l.u;
  for (const p of scene.plots ?? []) {
    const x0 = xOf(l, p.bar);
    const x1 = xOf(l, p.bar + p.bars);
    if (x1 < 0 || x0 > l.w) continue;
    const top = l.h * 0.4;
    const bot = l.water - 4 * u;
    g.save();
    const blob = (grow: number) => {
      g.beginPath();
      const n = 56;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const k = (0.95 + 0.1 * noise2(i * 0.45, 3, seedOf(p.id))) * grow;
        const x = (x0 + x1) / 2 + Math.sign(ca) * Math.abs(ca) ** 0.45 * ((x1 - x0) / 2) * k;
        const y = (top + bot) / 2 + Math.sign(sa) * Math.abs(sa) ** 0.5 * ((bot - top) / 2) * k;
        if (i) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      g.closePath();
    };
    g.fillStyle = rgba(SILK[tone], 0.55);
    for (const k of [1.07, 1.035, 1]) {
      blob(k);
      g.fill();
    }
    blob(0.93);
    g.strokeStyle = rgba(PENCIL, 0.8);
    g.lineWidth = u;
    g.setLineDash([7 * u, 5 * u, 2 * u, 5 * u]);
    g.stroke();
    g.setLineDash([]);
    g.fillStyle = rgba(PENCIL, 0.96);
    g.font = hand(u, 14);
    g.textAlign = "center";
    const words = p.note.split(" ");
    const lines: string[] = [""];
    for (const w of words) {
      const last = lines[lines.length - 1] as string;
      const next = last ? `${last} ${w}` : w;
      if (g.measureText(next).width > (x1 - x0) * 0.76 && last) lines.push(w);
      else lines[lines.length - 1] = next;
    }
    lines.forEach((line, i) => g.fillText(line, (x0 + x1) / 2, (top + bot) / 2 + (i - (lines.length - 1) / 2) * 19 * u));
    g.restore();
  }
}

/** The scroll's collector's seal: a small red chop cut from the seed. */
export function drawSeal(g: G, x: number, y: number, s: number, seed: number) {
  g.save();
  g.translate(x, y);
  g.fillStyle = rgba(CINNABAR, 0.9);
  g.beginPath();
  for (let i = 0; i < 24; i++) {
    const side = Math.floor(i / 6);
    const t = (i % 6) / 6;
    const j = (hash(i, 1, seed) - 0.5) * s * 0.05;
    const px = side === 0 ? t * s : side === 1 ? s + j : side === 2 ? s - t * s : j;
    const py = side === 0 ? j : side === 1 ? t * s : side === 2 ? s + j : s - t * s;
    if (i) g.lineTo(px, py);
    else g.moveTo(px, py);
  }
  g.fill();
  g.strokeStyle = "rgba(238,226,198,.95)";
  g.lineWidth = s * 0.075;
  g.lineCap = "round";
  g.lineJoin = "round";
  const j = (i: number) => (hash(i, 5, seed) - 0.5) * s * 0.07;
  const line = (pts: [number, number][]) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x * s + j(i), y * s + j(i + 3)) : g.moveTo(x * s, y * s)));
    g.stroke();
  };
  // three peaks over two waters, in seal script
  line([[0.16, 0.24], [0.16, 0.48], [0.84, 0.48], [0.84, 0.24]]);
  line([[0.5, 0.14], [0.5, 0.48]]);
  for (const y of [0.64, 0.81]) line([[0.16, y], [0.33, y - 0.07], [0.5, y], [0.67, y - 0.07], [0.84, y]]);
  g.restore();
}
