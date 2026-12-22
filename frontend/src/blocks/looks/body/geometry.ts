/**
 * The creature as triangles, pure. A comb jelly crossed with a medusa:
 *
 *   bass    the bell: a translucent umbrella that contracts; loudness travels from crown to rim
 *   drums   eight comb rows on it; every hit runs down them as a flash
 *   vocals  the heart: ribbons knotted inside, brightest of all, rising with pitch
 *   music   the long tentacles; the last seconds of sound travel down them
 *   other   frills round the mouth, one per extra stem
 *
 * A muted stem's organ is not built. Each vertex is x, y, r, g, b, a, k, u, v:
 * k = 0 adds light, 1 covers; (u, v) is the distance from a soft edge.
 */
import { clamp, hash, lerp, noise1, sample, seedOf, smoothstep } from "../common/rand";
import type { BodyInput, BodyStem } from "./types";

export const STRIDE = 9;
type RGB = [number, number, number];
type P = [number, number, number];

export interface BodyMesh {
  data: Float32Array;
  count: number;
  /** The light it throws: centre (px), colour and strength, for the stage. */
  light: { x: number; y: number; r: number; color: RGB; power: number };
  /** Screen boxes of the organs, for hit testing. */
  organs: { stem: string; x: number; y: number; r: number }[];
}

class Buffer {
  data = new Float32Array(1 << 17);
  n = 0;
  v(x: number, y: number, c: RGB, a: number, k: number, u = 0, w = 0) {
    if ((this.n + 1) * STRIDE > this.data.length) {
      const bigger = new Float32Array(this.data.length * 2);
      bigger.set(this.data);
      this.data = bigger;
    }
    const o = this.n++ * STRIDE;
    const d = this.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = c[0];
    d[o + 3] = c[1];
    d[o + 4] = c[2];
    d[o + 5] = a;
    d[o + 6] = k;
    d[o + 7] = u;
    d[o + 8] = w;
  }
  /** A soft line through points with per-point width and alpha. */
  line(pts: { x: number; y: number; w: number; a: number }[], c: (i: number) => RGB, k = 0) {
    let px = 0;
    let py = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]!;
      const a = pts[Math.max(0, i - 1)]!;
      const b = pts[Math.min(pts.length - 1, i + 1)]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const nx = (-(b.y - a.y) / len) * p.w;
      const ny = ((b.x - a.x) / len) * p.w;
      if (i) {
        const q = pts[i - 1]!;
        const c0 = c(i - 1);
        const c1 = c(i);
        this.v(q.x + px, q.y + py, c0, q.a, k, 0, 1);
        this.v(q.x - px, q.y - py, c0, q.a, k, 0, -1);
        this.v(p.x + nx, p.y + ny, c1, p.a, k, 0, 1);
        this.v(p.x + nx, p.y + ny, c1, p.a, k, 0, 1);
        this.v(q.x - px, q.y - py, c0, q.a, k, 0, -1);
        this.v(p.x - nx, p.y - ny, c1, p.a, k, 0, -1);
      }
      px = nx;
      py = ny;
    }
  }
  dot(x: number, y: number, r: number, c: RGB, a: number, k = 0) {
    for (const [u, w] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, -1],
      [1, 1],
      [-1, 1],
    ] as const)
      this.v(x + u * r, y + w * r, c, a, k, u, w);
  }
}

const mix = (a: RGB, b: RGB, t: number): RGB => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

const BELL_DEEP: RGB = [0.16, 0.2, 0.52];
const BELL_WARM: RGB = [0.95, 0.52, 0.26];
const HEART: RGB = [1.0, 0.36, 0.2];
const HEART_HOT: RGB = [1.0, 0.86, 0.62];
const JADE: RGB = [0.42, 0.82, 0.68];
const PEARL: RGB = [0.86, 0.92, 0.9];
const FRILL: RGB[] = [
  [0.92, 0.5, 0.66],
  [0.95, 0.76, 0.36],
  [0.55, 0.66, 0.98],
  [0.8, 0.9, 0.5],
];
/** Thin-film colour along a comb row, muted like the real animal's. */
const iris = (h: number): RGB => [0.62 + 0.38 * Math.cos(6.283 * h), 0.62 + 0.36 * Math.cos(6.283 * (h - 0.33)), 0.62 + 0.38 * Math.cos(6.283 * (h - 0.67))];

export function buildBody(input: BodyInput, w: number, h: number): BodyMesh {
  const { pose, time, beat } = input;
  const seed = input.seed;
  const buf = new Buffer();
  const organs: BodyMesh["organs"] = [];
  const live = input.stems.slice(0, 8).filter((s) => !s.muted);
  const of = (k: BodyStem["kind"]) => live.find((s) => s.kind === k);
  const bass = of("bass");
  const drums = of("drums");
  const voice = of("vocals");
  const music = of("music");
  const extras = live.filter((s) => s !== bass && s !== drums && s !== voice && s !== music);

  const R = Math.min(h * 0.25, w * 0.22);
  const cx = w / 2 + pose.x * R;
  const cy = h * 0.385 + pose.y * R - pose.lift * R * 0.55 + Math.sin(time * 0.9) * R * 0.025;
  const squeeze = 1 - pose.squeeze * 0.34;
  const sq = pose.impact * 0.3;
  const sx = squeeze * (1 + sq);
  const sy = squeeze * (1 - sq * 0.9);
  const ax = Math.cos(pose.axis);
  const ay = Math.sin(pose.axis);
  const yaw = pose.turn + time * 0.11;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const tilt = 0.34;
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const dense = 1 + pose.squeeze * 0.9 + pose.impact * 0.6;

  /** Body space (radii, y up) to screen, with stretch and the two hands of a split. */
  const project = (p: P, hand: -1 | 1): { x: number; y: number; z: number } => {
    const x = p[0] * cosY - p[2] * sinY;
    const z0 = p[0] * sinY + p[2] * cosY;
    const y = p[1] * ct - z0 * st;
    const z = p[1] * st + z0 * ct;
    const persp = 1 / (1 - z * 0.12);
    let X = x * persp * sx;
    let Y = -y * persp * sy;
    const along = X * ax + Y * ay;
    const k = pose.stretch * 0.9;
    X += ax * along * k - (X - ax * along) * pose.stretch * 0.22;
    Y += ay * along * k - (Y - ay * along) * pose.stretch * 0.22;
    return { x: cx + X * R + hand * pose.split * Math.min(w * 0.24, R * 1.6), y: cy + Y * R, z };
  };

  const bassL = bass ? bass.level : 0;
  const pulse = bass ? 0.1 * bassL + 0.07 * bass.hit : 0;
  const hist = (s: BodyStem, secondsBack01: number) => sample(s.history, clamp(secondsBack01) * (s.history.length - 1));

  /** The bell's surface: v 0 (crown) → 1 (rim), a around. */
  const bell = (v: number, a: number): P => {
    const e = v * 1.72;
    const wave = bass ? hist(bass, v * 0.35) : 0;
    const scallop = 1 + 0.045 * Math.cos(a * 8 + Math.PI) * smoothstep(0.55, 1, v) + 0.02 * Math.sin(a * 16 + time * 2) * v * v;
    const breathe = 1 + wave * 0.16 * v + 0.012 * Math.sin(a * 5 + time * 1.7) * (1 + pose.squeeze * 4);
    const rad = Math.sin(e) * 1.02 * scallop * breathe * (1 - pulse * v * v * 1.3);
    return [Math.cos(a) * rad, Math.cos(e) * 0.82 * (1 + pulse * 0.8) - 0.02, Math.sin(a) * rad];
  };
  const bellHand = 1 as const;
  const voiceHand = -1 as const;

  // ── the long tentacles (music) ──
  if (music) {
    const n = 46;
    const mseed = seedOf(music.id, seed);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + hash(i, 1, mseed) * 0.12;
      const root = bell(1, a);
      const len = 1.0 + 1.1 * hash(i, 2, mseed) ** 2 + pose.lift * 0.3;
      const pts: { x: number; y: number; w: number; a: number }[] = [];
      const phase = hash(i, 3, mseed) * 6.28;
      const N = 30;
      let depth = 0;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const past = hist(music, t * 0.9);
        const swing = Math.sin(t * 7.5 - time * 2.4 + phase) * (0.025 + 0.2 * past) * t + Math.sin(t * 17 - time * 4 + phase * 2) * 0.03 * past * t;
        const spread = 1 + t * (0.1 + 0.3 * hash(i, 4, mseed)) - t * t * 0.3;
        const p: P = [
          root[0] * spread + Math.cos(a + 1.57) * swing - pose.x * t * t * 0.35,
          root[1] - t * len * (1 - pose.lift * 0.25),
          root[2] * spread + Math.sin(a + 1.57) * swing,
        ];
        const s = project(p, bellHand);
        depth += s.z;
        pts.push({ x: s.x, y: s.y, w: R * (0.0085 * (1 - t) + 0.0024) * (1 + past), a: (0.14 + 0.7 * past) * (1 - t * t) * dense });
      }
      const near = 0.6 + 0.4 * clamp(depth / N + 0.5);
      for (const p of pts) p.a *= near;
      buf.line(pts, (k) => mix(JADE, PEARL, clamp(hist(music, (k / N) * 0.9) * 1.3 - 0.4)));
      // beads of light where a note was, travelling down
      for (let k = 2; k < N; k += 3) {
        const past = hist(music, (k / N) * 0.9);
        const before = hist(music, ((k - 2) / N) * 0.9);
        if (past - before > 0.06 || hash(i, k, mseed) < past * 0.1) buf.dot(pts[k]!.x, pts[k]!.y, R * (0.012 + 0.03 * past), PEARL, 0.55 * (1 - k / N));
      }
    }
    organs.push({ stem: music.id, x: cx, y: cy + R * 1.2, r: R * 0.8 });
  }

  // ── the bell (bass) ──
  if (bass) {
    const rows = 26;
    const cols = 72;
    const grid: { x: number; y: number; z: number; c: RGB; a: number }[] = [];
    for (let j = 0; j <= rows; j++) {
      const v = j / rows;
      for (let i = 0; i <= cols; i++) {
        const a = (i / cols) * Math.PI * 2;
        const p = bell(v, a);
        const s = project(p, bellHand);
        // the skin is thin seen face-on and bright where it turns away
        const n: P = [p[0], p[1] * 1.5, p[2]];
        const len = Math.hypot(...n) || 1;
        const nz = (n[1] * st + (n[0] * sinY + n[2] * cosY) * ct) / len;
        const rim = Math.pow(1 - Math.abs(nz), 2.2);
        const wave = hist(bass, v * 0.35);
        const vein = Math.pow(Math.abs(Math.sin(a * 8 + Math.sin(v * 9) * 0.3)), 26) * smoothstep(0.1, 0.5, v);
        const warm = clamp(smoothstep(0.55, 1, v) * wave * 1.3 + vein * 0.25);
        const front = s.z > 0 ? 1 : 0.55;
        grid.push({ ...s, c: mix(BELL_DEEP, BELL_WARM, warm), a: (0.04 + rim * 0.52 + vein * 0.2 + wave * 0.1 + smoothstep(0.93, 1, v) * 0.3) * front * (1 - pose.lift * 0.55) * dense * (0.45 + 0.75 * bassL + 0.2) });
      }
    }
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const o = j * (cols + 1) + i;
        for (const q of [o, o + 1, o + cols + 1, o + cols + 1, o + 1, o + cols + 2]) {
          const g = grid[q]!;
          buf.v(g.x, g.y, g.c, g.a * 0.75, 0.22);
        }
      }
    }
    // the rim, a drawn lip
    const lip: { x: number; y: number; w: number; a: number }[] = [];
    for (let i = 0; i <= 160; i++) {
      const s = project(bell(1, (i / 160) * Math.PI * 2), bellHand);
      lip.push({ x: s.x, y: s.y, w: R * 0.011 * (1 + bassL), a: (s.z > 0 ? 0.75 : 0.3) * (0.4 + bassL) * (1 - pose.lift * 0.6) });
    }
    buf.line(lip, () => mix(BELL_WARM, PEARL, 0.25));
    // canals from the crown
    for (let c = 0; c < 8; c++) {
      const a = (c / 8) * Math.PI * 2 + Math.PI / 8;
      const pts = [];
      for (let k = 0; k <= 30; k++) {
        const v = 0.06 + (k / 30) * 0.92;
        const s = project(bell(v, a + Math.sin(v * 11 + c) * 0.06), bellHand);
        pts.push({ x: s.x, y: s.y, w: R * 0.006, a: (0.1 + 0.45 * hist(bass, v * 0.35)) * (s.z > 0 ? 1 : 0.4) });
      }
      buf.line(pts, () => mix(BELL_DEEP, PEARL, 0.45));
    }
    const top = project(bell(0.35, 0), bellHand);
    organs.push({ stem: bass.id, x: cx + pose.split * Math.min(w * 0.24, R * 1.6), y: top.y, r: R });
  }

  // ── comb rows (drums) ──
  if (drums) {
    const dseed = seedOf(drums.id, seed);
    for (let c = 0; c < 8; c++) {
      const a = (c / 8) * Math.PI * 2;
      const N = 30;
      for (let k = 0; k < N; k++) {
        const v = 0.09 + (k / N) * 0.84;
        const past = hist(drums, v * 0.28);
        const flash = Math.pow(clamp(past), 2.2);
        const p0 = bell(v, a - 0.07 - 0.07 * v);
        const p1 = bell(v, a + 0.07 + 0.07 * v);
        const lift = 1.02 + flash * 0.05;
        const s0 = project([p0[0] * lift, p0[1] * lift, p0[2] * lift], bellHand);
        const s1 = project([p1[0] * lift, p1[1] * lift, p1[2] * lift], bellHand);
        const front = s0.z > -0.05 ? 1 : 0.3;
        const col = mix(iris(v * 1.7 + time * 0.18 + c * 0.04), PEARL, flash * 0.25);
        const alpha = (0.24 + 0.95 * flash) * front * (0.55 + 0.45 * hash(c, k, dseed)) * dense;
        const mid = { x: (s0.x + s1.x) / 2, y: (s0.y + s1.y) / 2 + R * 0.012 * (1 + flash * 2) };
        buf.line(
          [
            { x: s0.x, y: s0.y, w: R * 0.004, a: alpha * 0.5 },
            { x: mid.x, y: mid.y, w: R * (0.011 + 0.012 * flash), a: alpha },
            { x: s1.x, y: s1.y, w: R * 0.004, a: alpha * 0.5 },
          ],
          () => col,
        );
        if (flash > 0.55 && hash(c, k, dseed + 1) > 0.6) buf.dot(mid.x, mid.y, R * 0.06 * flash, col, 0.2 * front);
      }
    }
    organs.push({ stem: drums.id, x: cx + pose.split * Math.min(w * 0.24, R * 1.6), y: cy - R * 0.65, r: R * 0.45 });
  }

  // ── frills (any other stems) ──
  extras.slice(0, 4).forEach((s, ei) => {
    const col = FRILL[ei]!;
    const fs = seedOf(s.id, seed);
    for (let i = 0; i < 4; i++) {
      const a = ((i + ei * 0.31) / 4) * Math.PI * 2;
      const N = 70;
      const edge: { x: number; y: number; w: number; a: number }[] = [];
      let prev: { x: number; y: number; ix: number; iy: number; al: number } | null = null;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const past = hist(s, t * 0.8);
        const rad = 0.18 + ei * 0.14 + 0.34 * t * t + Math.sin(t * 26 - time * 3 + i) * (0.02 + 0.09 * past) * t;
        const aa = a + Math.sin(t * 5 + time * 0.8 + hash(i, ei, fs) * 6) * 0.35;
        const y = 0.15 - t * (1.55 + ei * 0.22);
        const outer = project([Math.cos(aa) * rad, y, Math.sin(aa) * rad], bellHand);
        const inner = project([Math.cos(aa) * rad * 0.35, y + 0.05, Math.sin(aa) * rad * 0.35], bellHand);
        const al = (0.14 + 0.5 * past) * (1 - t * 0.85) * dense;
        edge.push({ x: outer.x, y: outer.y, w: R * 0.005, a: al * 2.2 });
        if (prev) {
          buf.v(prev.x, prev.y, col, prev.al, 0.15);
          buf.v(prev.ix, prev.iy, col, 0, 0.15);
          buf.v(outer.x, outer.y, col, al, 0.15);
          buf.v(outer.x, outer.y, col, al, 0.15);
          buf.v(prev.ix, prev.iy, col, 0, 0.15);
          buf.v(inner.x, inner.y, col, 0, 0.15);
        }
        prev = { x: outer.x, y: outer.y, ix: inner.x, iy: inner.y, al };
      }
      buf.line(edge, () => col);
    }
    organs.push({ stem: s.id, x: cx + (ei - 1.5) * R * 0.2, y: cy + R * (0.5 + ei * 0.15), r: R * 0.3 });
  });

  // ── the heart (voice) ──
  let heartAt = { x: cx - pose.split * Math.min(w * 0.24, R * 1.6), y: cy - R * 0.1 };
  if (voice) {
    const vs = seedOf(voice.id, seed);
    const rise = (voice.pitch >= 0 ? voice.pitch - 0.45 : 0) * 0.42;
    const own = 1 + pose.split * 0.6;
    const c0 = project([0, 0.18 + rise, 0], voiceHand);
    heartAt = { x: c0.x, y: c0.y };
    const loud = voice.level;
    // four folded ribbons round a mouth, the way a moon jelly carries its own
    for (let g = 0; g < 4; g++) {
      const a0 = (g / 4) * Math.PI * 2 + 0.4;
      const N = 120;
      const edge: { x: number; y: number; w: number; a: number }[] = [];
      let prev: { o: { x: number; y: number }; i: { x: number; y: number }; c: RGB; al: number } | null = null;
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const past = hist(voice, Math.abs(t - 0.5) * 1.1);
        const th = a0 + Math.PI + (t - 0.5) * 5.1;
        const size = own * (0.13 + 0.17 * past);
        const ruffle = (noise1(t * 11 + time * 2.2, vs + g) - 0.5) * (0.04 + 0.2 * past);
        const at = (scale: number, drop: number): { x: number; y: number } =>
          project(
            [
              Math.cos(a0) * 0.2 * own + Math.cos(th) * (size * scale + ruffle * scale),
              0.2 + rise + Math.sin(t * Math.PI) * 0.1 - drop + ruffle * 0.9,
              Math.sin(a0) * 0.2 * own + Math.sin(th) * (size * scale + ruffle * scale),
            ],
            voiceHand,
          );
        const o = at(1, 0);
        const inner = at(0.45, 0.06 + 0.12 * past);
        const hot = clamp(past * 1.7 - 0.6);
        const c = mix(HEART, HEART_HOT, hot);
        const al = (0.07 + 0.3 * past) * dense * Math.sin(Math.PI * (0.06 + 0.88 * t));
        edge.push({ x: o.x, y: o.y, w: R * (0.004 + 0.008 * past), a: al * 2.4 });
        if (prev) {
          buf.v(prev.o.x, prev.o.y, prev.c, prev.al, 0.12);
          buf.v(prev.i.x, prev.i.y, HEART, prev.al * 0.25, 0.12);
          buf.v(o.x, o.y, c, al, 0.12);
          buf.v(o.x, o.y, c, al, 0.12);
          buf.v(prev.i.x, prev.i.y, HEART, prev.al * 0.25, 0.12);
          buf.v(inner.x, inner.y, HEART, al * 0.25, 0.12);
        }
        prev = { o, i: inner, c, al };
      }
      buf.line(edge, (k) => mix(HEART, HEART_HOT, clamp(hist(voice, Math.abs(k / N - 0.5) * 1.1) * 1.8 - 0.8)));
    }
    // and the threads of the voice itself, rising off it
    for (let i = 0; i < 16; i++) {
      const pts: { x: number; y: number; w: number; a: number }[] = [];
      const N = 34;
      const a = hash(i, 1, vs) * 6.283;
      const len = 0.25 + 0.5 * hash(i, 2, vs);
      for (let k = 0; k <= N; k++) {
        const t = k / N;
        const past = hist(voice, t * 0.6);
        const curl = (noise1(t * 4 - time * 1.3, vs + i * 7) - 0.5) * (0.15 + 0.5 * past) * t;
        const r = own * (0.06 + Math.sin(t * Math.PI * 0.8) * 0.16 * (0.4 + past) + curl);
        const s = project([Math.cos(a + curl * 4) * r, 0.16 + rise + t * len * (0.35 + loud), Math.sin(a + curl * 4) * r], voiceHand);
        pts.push({ x: s.x, y: s.y, w: R * 0.0045 * (1 - t * 0.6), a: (0.05 + 0.75 * past) * (1 - t) * dense });
      }
      buf.line(pts, (k) => mix(HEART_HOT, HEART, k / N));
    }
    buf.dot(c0.x, c0.y, R * own * (0.3 + 0.55 * loud), HEART, 0.28 + 0.3 * loud);
    buf.dot(c0.x, c0.y, R * own * (0.05 + 0.16 * loud), HEART_HOT, 0.3 + 0.6 * loud);
    organs.push({ stem: voice.id, x: heartAt.x, y: heartAt.y, r: R * 0.45 });
  }

  // ── pulled apart: the strands that still join the two hands ──
  if (pose.split > 0.02 && voice && (bass || drums || music)) {
    const other = project([0, 0.2, 0], bellHand);
    const thin = 1 - pose.split * 0.55;
    for (let i = 0; i < 14; i++) {
      const sag = (hash(i, 5, seed) - 0.3) * R * 0.9;
      const pts = [];
      for (let k = 0; k <= 40; k++) {
        const t = k / 40;
        const belly = Math.sin(t * Math.PI);
        pts.push({
          x: lerp(heartAt.x, other.x, t),
          y: lerp(heartAt.y, other.y, t) + sag * belly + Math.sin(t * 9 + time * 3 + i) * R * 0.02 * belly + (hash(i, 6, seed) - 0.5) * R * 0.4 * (1 - belly),
          w: R * 0.006 * thin,
          a: 0.75 * thin * (0.35 + voice.level),
        });
      }
      buf.line(pts, (k) => mix(HEART_HOT, PEARL, k / 40));
    }
  }

  // ── motes, and the fragments it sheds when shaken: they fly out and are back on the beat ──
  const sound = live.reduce((s, x) => s + x.level, 0) / Math.max(1, input.stems.length);
  for (let i = 0; i < 260; i++) {
    const drift = (hash(i, 1, seed) + time * 0.006 * (0.4 + hash(i, 2, seed))) % 1;
    const x = hash(i, 3, seed) * w + Math.sin(time * 0.3 + i) * 8;
    const y = (1 - drift) * h * 0.92;
    const d = Math.hypot(x - cx, y - cy) / (R * 2.6);
    const lit = Math.exp(-d * d) * (0.1 + sound);
    buf.dot(x, y, R * (0.004 + 0.009 * hash(i, 4, seed) ** 3), PEARL, lit * (0.5 + 0.5 * noise1(time * 2 + i, seed)) * (live.length ? 1 : 0));
  }
  if (pose.shake > 0.01 && live.length) {
    const phase = beat - Math.floor(beat);
    const out = Math.sin(Math.PI * Math.pow(phase, 0.7));
    for (let i = 0; i < 260; i++) {
      const stem = live[i % live.length]!;
      const col = stem === voice ? HEART_HOT : stem === bass ? BELL_WARM : stem === drums ? iris(i * 0.07) : stem === music ? JADE : FRILL[i % 4]!;
      const a = hash(i, 11, seed) * 6.283;
      const from = project(bell(0.25 + 0.75 * hash(i, 12, seed), a), stem === voice ? voiceHand : bellHand);
      const far = R * pose.shake * (0.3 + 1.2 * hash(i, 13, seed)) * out;
      const dir = Math.atan2(from.y - cy, from.x - cx) + (hash(i, 14, seed) - 0.5);
      const x = from.x + Math.cos(dir) * far;
      const y = from.y + Math.sin(dir) * far + far * phase * 0.35;
      const len = R * 0.11 * hash(i, 15, seed) * pose.shake;
      buf.line(
        [
          { x, y, w: R * 0.016, a: 0.95 * (0.35 + stem.level) },
          { x: x - Math.cos(dir) * len, y: y - Math.sin(dir) * len, w: R * 0.002, a: 0 },
        ],
        () => col,
      );
    }
  }

  // the light it throws is the sum of what glows
  let color: RGB = [0, 0, 0];
  let weight = 0;
  for (const s of live) {
    const c = s === voice ? HEART : s === bass ? mix(BELL_DEEP, BELL_WARM, 0.35) : s === music ? JADE : s === drums ? PEARL : FRILL[0]!;
    const k = 0.15 + s.level + s.hit * 0.3;
    color = [color[0] + c[0] * k, color[1] + c[1] * k, color[2] + c[2] * k];
    weight += k;
  }
  if (weight) color = [color[0] / weight, color[1] / weight, color[2] / weight];
  return { data: buf.data, count: buf.n, light: { x: cx, y: cy, r: R, color, power: live.length ? clamp(0.18 + weight / (live.length * 1.4) + pose.impact * 0.6 + pose.squeeze * 0.2) : 0 }, organs };
}

export function hitBody(mesh: BodyMesh, x: number, y: number): string | null {
  let best: string | null = null;
  let score = 1;
  for (const o of mesh.organs) {
    const d = Math.hypot(x - o.x, y - o.y) / o.r;
    if (d < score) {
      score = d;
      best = o.stem;
    }
  }
  return best;
}
