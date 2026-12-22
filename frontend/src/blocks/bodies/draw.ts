/**
 * drawBody: a sound's body on any 2D canvas, the same everywhere. Outline is
 * the envelope, grain is noise, colour is brightness, height is pitch and gait
 * (the drops round the edge) is rhythm. Deterministic: the same body draws the
 * same strokes.
 */
import { grey, mix, pigment, rgba, type BodyTheme, type RGB } from "./colour";
import { traits, type BodyData, type Traits } from "./model";
import { random, sample, shapeOf, type Shape } from "./shape";

export interface DrawOptions {
  /** Side of the square box in canvas units (CSS px when the ctx is scaled by the DPR). */
  size: number;
  x?: number;
  y?: number;
  theme?: BodyTheme;
  playing?: boolean;
  /** Where playback is, 0..1 of the file. */
  position?: number;
  /** How loud it is right now, 0..1. */
  level?: number;
  muted?: boolean;
  missing?: boolean;
  /** 0..1 while the sound is being prepared: the pigment soaks in. */
  progress?: number;
}

interface Made {
  shape: Shape;
  traits: Traits;
}

const made = new WeakMap<BodyData, Map<number, Made>>();

function prepare(body: BodyData, points: number): Made {
  let bySize = made.get(body);
  if (!bySize) made.set(body, (bySize = new Map()));
  let m = bySize.get(points);
  if (!m) {
    const t = traits(body);
    m = { traits: t, shape: shapeOf(body, t, points) };
    bySize.set(points, m);
  }
  return m;
}

function trace(ctx: CanvasRenderingContext2D, s: Shape, size: number, grow = 1, jitter?: () => number) {
  ctx.beginPath();
  const n = s.xs.length;
  for (let i = 0; i < n; i++) {
    const k = grow * (jitter ? 1 + (jitter() - 0.5) * 0.07 : 1);
    const x = (s.cx + ((s.xs[i] ?? 0) - s.cx) * k) * size;
    const y = (s.cy + ((s.ys[i] ?? 0) - s.cy) * k) * size;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

/** The colour round the body: brightness at each moment. */
function paint(ctx: CanvasRenderingContext2D, body: BodyData, m: Made, size: number, colour: (b: number) => RGB, alpha: number): string | CanvasGradient {
  const flat = rgba(colour(m.traits.brightness), alpha);
  if (typeof ctx.createConicGradient !== "function" || size < 40) return flat;
  const g = ctx.createConicGradient(-Math.PI / 2, m.shape.cx * size, m.shape.cy * size);
  if (!g) return flat;
  const n = 24;
  const at = (i: number) => {
    let sum = 0;
    for (let k = -2; k <= 2; k++) {
      const turn = ((i + k / 3) / n + 1) % 1;
      // silence has no colour of its own
      sum += sample(body.envelope, turn) > 0.08 ? sample(body.brightness, turn) : m.traits.brightness;
    }
    // mostly the sound's own colour, so it stays one object
    return (sum / 5) * 0.65 + m.traits.brightness * 0.35;
  };
  for (let i = 0; i <= n; i++) g.addColorStop(i / n, rgba(colour(at(i % n)), alpha));
  return g;
}

/** A blob for a sound nothing is known about yet. */
function unknown(seed: number, size: number): BodyData {
  const r = random(seed || 7);
  const env = Array.from({ length: 64 }, () => 0.82 + 0.12 * r());
  const flat = (v: number) => Array.from({ length: 16 }, () => v);
  return {
    version: 1, durationMs: 1000, envelope: env, brightness: flat(0.3), noise: flat(0.2), pitch: flat(-1), low: flat(0.3),
    high: flat(0.1), onsets: [], strengths: [], gait: [], hue: 0.3, bestMs: 0, loudness: -20, seed: seed || size,
  };
}

const blanks = new Map<number, BodyData>();

export function drawBody(ctx: CanvasRenderingContext2D, body: BodyData | null, opts: DrawOptions): void {
  const { size, theme = "dark", muted = false, missing = false, playing = false } = opts;
  if (size <= 0) return;
  let b = body;
  if (!b) {
    b = blanks.get(Math.round(size)) ?? unknown(11, Math.round(size));
    blanks.set(Math.round(size), b);
  }
  const points = size <= 32 ? 64 : size <= 128 ? 180 : size <= 320 ? 360 : 720;
  const m = prepare(b, points);
  const { shape: s, traits: t } = m;
  const px = size / 100;
  const ink: RGB = theme === "dark" ? [236, 232, 222] : [28, 24, 30];
  const shade: RGB = theme === "dark" ? [6, 8, 16] : [16, 8, 36];
  const colour = (v: number) => {
    const c = pigment(v, theme);
    return muted || missing ? grey(c, theme) : c;
  };
  const main = colour(t.brightness);

  ctx.save();
  ctx.translate(opts.x ?? 0, opts.y ?? 0);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  if (missing || (body && t.silent)) {
    // nothing to hear: only the pencil outline of where it was
    ctx.strokeStyle = rgba(ink, 0.45);
    ctx.lineWidth = Math.max(1, 0.9 * px);
    ctx.setLineDash([Math.max(2, 4 * px), Math.max(2, 3.5 * px)]);
    if (missing && body) trace(ctx, s, size);
    else {
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, size * 0.3, 0, Math.PI * 2);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    if (missing) {
      ctx.fillStyle = rgba(ink, 0.8);
      ctx.font = `600 ${Math.max(10, 26 * px)}px serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("?", size / 2, size / 2);
    }
    ctx.restore();
    return;
  }

  const preparing = opts.progress !== undefined && opts.progress < 1;
  const level = playing ? Math.min(1, Math.max(0, opts.level ?? 0)) : 0;
  if (level > 0) {
    const cx = s.cx * size;
    const cy = s.cy * size;
    ctx.translate(cx, cy);
    ctx.scale(1 + 0.05 * level, 1 + 0.05 * level);
    ctx.translate(-cx, -cy);
  }

  // the ground it stands on or floats over
  if (size >= 56 && !preparing) {
    const lift = Math.max(0, 0.93 - s.bottom);
    ctx.fillStyle = rgba(theme === "dark" ? [0, 0, 0] : [60, 44, 30], (theme === "dark" ? 0.45 : 0.16) * Math.max(0.3, 1 - lift * 3));
    ctx.beginPath();
    ctx.ellipse(s.cx * size, 0.945 * size, (s.right - s.left) * size * 0.36 * Math.max(0.45, 1 - lift * 2.2), 1.6 * px, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  if (preparing) {
    const p = Math.max(0, opts.progress ?? 0);
    ctx.strokeStyle = rgba(ink, 0.25);
    ctx.lineWidth = Math.max(1, 0.6 * px);
    trace(ctx, s, size);
    ctx.stroke();
    ctx.save();
    trace(ctx, s, size);
    ctx.clip();
    const r = size * (0.04 + 0.62 * p);
    const cx = s.cx * size;
    const cy = s.cy * size;
    ctx.beginPath();
    const wet = random(b.seed ^ 77);
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const rr = r * (0.88 + 0.24 * wet());
      if (i === 0) ctx.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
      else ctx.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fillStyle = rgba(main, 0.55);
    ctx.fill();
    ctx.strokeStyle = rgba(mix(main, shade, 0.3), 0.85);
    ctx.lineWidth = Math.max(1, 2.2 * px);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
    return;
  }

  const fade = muted ? 0.42 : 1;
  const bleed = random(b.seed ^ 0x51);
  // wet edges: the pigment creeping into the paper
  if (size >= 40) {
    for (const [grow, alpha] of [[1.045, 0.16], [1.1, 0.07]] as const) {
      ctx.fillStyle = rgba(main, alpha * fade * (1 - t.noise * 0.5));
      trace(ctx, s, size, grow, bleed);
      ctx.fill();
    }
  }

  // the wash: solid for a tone, thinner for noise, whose grain supplies the rest
  const solid = size <= 32 ? 0.95 : 0.9 - 0.42 * t.noise;
  ctx.fillStyle = paint(ctx, b, m, size, colour, solid * fade);
  trace(ctx, s, size);
  ctx.fill();

  ctx.save();
  trace(ctx, s, size);
  ctx.clip();
  // pigment pools at the edge as it dries
  ctx.strokeStyle = rgba(mix(main, shade, theme === "dark" ? 0.55 : 0.4), (0.55 - 0.3 * t.noise) * fade);
  ctx.lineWidth = Math.max(1.5, 7 * px);
  trace(ctx, s, size);
  ctx.stroke();
  // weight: low end settles into a dark heart
  if (size >= 40 && t.low > 0.12) {
    const cx = s.cx * size;
    const cy = s.cy * size + 4 * px;
    const r = size * (0.1 + 0.2 * t.low);
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g?.addColorStop(0, rgba(shade, 0.7 * t.low * fade));
    g?.addColorStop(1, rgba(shade, 0));
    ctx.fillStyle = g ?? rgba(shade, 0.3);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // light falls on it from above left
  if (size >= 56) {
    const lx = (s.cx - (s.right - s.left) * 0.18) * size;
    const ly = (s.cy - (s.bottom - s.top) * 0.22) * size;
    const g = ctx.createRadialGradient(lx, ly, 0, lx, ly, size * 0.34);
    g?.addColorStop(0, rgba([255, 250, 232], (theme === "dark" ? 0.2 : 0.26) * fade));
    g?.addColorStop(1, rgba([255, 250, 232], 0));
    if (g) {
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, size, size);
    }
  }
  // a held tone leaves tide lines, like a stone cut through
  if (size >= 80 && t.noise < 0.3) {
    ctx.lineWidth = Math.max(0.8, 0.35 * px);
    const tide = random(b.seed ^ 0xa1);
    const rings = size >= 280 ? 6 : 3;
    for (let k = 1; k <= rings; k++) {
      ctx.strokeStyle = rgba(k % 2 ? [255, 248, 230] : shade, (k % 2 ? 0.3 : 0.22) * (1 - t.noise * 2.5) * fade);
      trace(ctx, s, size, 1 - k / (rings + 1.3), () => 0.5 + (tide() - 0.5) * 0.25);
      ctx.stroke();
    }
  }
  ctx.restore();

  grain(ctx, b, m, size, colour, ink, fade);
  if (size >= 80) thread(ctx, b, m, size, theme, fade);
  if (size >= 44) gait(ctx, b, m, size, colour, fade);

  if (size >= 28 && t.noise < 0.5) {
    ctx.strokeStyle = rgba(mix(main, shade, theme === "dark" ? 0.2 : 0.5), 0.8 * (1 - t.noise) * fade);
    ctx.lineWidth = Math.max(0.8, 0.55 * px);
    trace(ctx, s, size);
    ctx.stroke();
  }

  if (muted) {
    // never colour alone: a brush stroke through it
    ctx.strokeStyle = rgba(ink, 0.75);
    ctx.lineWidth = Math.max(1.5, 3 * px);
    ctx.beginPath();
    ctx.moveTo(size * 0.2, size * 0.8);
    ctx.quadraticCurveTo(size * 0.55, size * 0.55, size * 0.8, size * 0.2);
    ctx.stroke();
  }

  if (playing && opts.position !== undefined) playhead(ctx, s, size, opts.position, level, main, ink);
  ctx.restore();
}

/** Noise is grain: stipple and spray. */
function grain(ctx: CanvasRenderingContext2D, b: BodyData, m: Made, size: number, colour: (v: number) => RGB, ink: RGB, fade: number) {
  const { shape: s, traits: t } = m;
  if (t.noise < 0.08) return;
  const count = Math.min(2600, Math.round(t.noise * (size <= 32 ? 22 : Math.pow(size, 1.55) * 0.3)));
  const r = random(b.seed ^ 0xbeef);
  const n = s.xs.length;
  for (let k = 0; k < count; k++) {
    const i = Math.floor(r() * n);
    const u = r();
    const v = r();
    const turn = i / n;
    if (r() > sample(b.noise, turn) * 1.3) continue;
    // most grains near the edge, a few thrown clear of it
    const reach = u < 0.86 ? 0.35 + 0.68 * Math.sqrt(v) : 1.02 + 0.22 * v * v;
    const x = (s.cx + ((s.xs[i] ?? 0) - s.cx) * reach) * size;
    const y = (s.cy + ((s.ys[i] ?? 0) - s.cy) * reach) * size;
    const dot = Math.max(0.45, size * 0.0042 * (0.4 + 1.6 * r() * r()));
    const c = colour(sample(b.brightness, turn));
    ctx.fillStyle = rgba(r() < 0.22 && reach < 0.95 ? mix(c, ink, 0.55) : c, (0.45 + 0.5 * r()) * fade);
    ctx.beginPath();
    ctx.arc(x, y, dot, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** A tune draws itself as one thread inside the body: further out is higher. */
function thread(ctx: CanvasRenderingContext2D, b: BodyData, m: Made, size: number, theme: BodyTheme, fade: number) {
  const { shape: s, traits: t } = m;
  const p = b.pitch ?? [];
  // a hit has no tune, and minutes of one are only scribble
  if (t.voiced < 0.3 || t.noise > 0.4 || p.length < 8 || b.durationMs < 1500 || b.durationMs > 60_000) return;
  const heard = p.filter((v) => v >= 0).sort((a, c) => a - c);
  const lo = heard[Math.floor(heard.length * 0.05)] ?? 0;
  const hi = heard[Math.floor(heard.length * 0.95)] ?? 1;
  if (hi - lo < 0.05) return; // one note has no tune
  const colour: RGB = theme === "dark" ? [255, 236, 200] : [156, 28, 24];
  ctx.strokeStyle = rgba(colour, 0.85 * fade);
  ctx.lineWidth = Math.max(1, size * 0.006);
  const n = s.rs.length;
  let run: [number, number][] = [];
  const flush = () => {
    if (run.length > 2) {
      ctx.beginPath();
      ctx.moveTo(run[0]?.[0] ?? 0, run[0]?.[1] ?? 0);
      // through the midpoints, so it flows like a brush line
      for (let k = 1; k < run.length - 1; k++) {
        const [x, y] = run[k] as [number, number];
        const [nx, ny] = run[k + 1] as [number, number];
        ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
      }
      ctx.stroke();
    }
    run = [];
  };
  for (let k = 0; k < p.length; k++) {
    if ((p[k] ?? -1) < 0) {
      flush();
      continue;
    }
    let sum = 0;
    let count = 0;
    for (let j = k - 2; j <= k + 2; j++) {
      const v = p[j] ?? -1;
      if (v >= 0) {
        sum += v;
        count++;
      }
    }
    const turn = (k + 0.5) / p.length;
    const a = turn * Math.PI * 2;
    const rise = Math.min(1, Math.max(0, (sum / count - lo) / (hi - lo)));
    const r = (s.rs[Math.floor(turn * n)] ?? 0) * (0.36 + 0.4 * rise);
    run.push([(s.cx + Math.sin(a) * r * s.sx) * size, (s.cy - Math.cos(a) * r * s.sy) * size]);
  }
  flush();
}

/** Rhythm: a drop beside every hit, heavier when harder. */
function gait(ctx: CanvasRenderingContext2D, b: BodyData, m: Made, size: number, colour: (v: number) => RGB, fade: number) {
  const on = b.onsets ?? [];
  const amt = b.strengths ?? [];
  // a whole song has too many to count, and a tone has none worth counting
  if (on.length < 3 || on.length > 72 || b.durationMs < 1500 || (m.traits.sustain > 0.75 && m.traits.noise < 0.2)) return;
  const s = m.shape;
  const n = s.xs.length;
  for (let k = 0; k < on.length; k++) {
    const turn = Math.min(0.999, Math.max(0, (on[k] ?? 0) / b.durationMs));
    const strength = amt[k] ?? 0.5;
    // the outline just after the hit is its peak
    let i = Math.floor(turn * n);
    for (let j = 1; j <= Math.ceil(n * 0.015); j++) {
      const c = (Math.floor(turn * n) + j) % n;
      if ((s.rs[c] ?? 0) > (s.rs[i] ?? 0)) i = c;
    }
    const a = (i / n) * Math.PI * 2;
    const dot = size * (0.006 + 0.012 * strength);
    const r = (s.rs[i] ?? 0) + 0.028 + dot / size;
    ctx.fillStyle = rgba(colour(sample(b.brightness, turn)), (0.55 + 0.45 * strength) * fade);
    ctx.beginPath();
    ctx.arc((s.cx + Math.sin(a) * r * s.sx) * size, (s.cy - Math.cos(a) * r * s.sy) * size, dot, 0, Math.PI * 2);
    ctx.fill();
  }
}

function playhead(ctx: CanvasRenderingContext2D, s: Shape, size: number, position: number, level: number, main: RGB, ink: RGB) {
  const n = s.xs.length;
  const at = Math.floor((((position % 1) + 1) % 1) * n) % n;
  const trail = Math.round(n * 0.12);
  for (let k = trail; k > 0; k--) {
    const i = (at - k + n) % n;
    const j = (i + 1) % n;
    ctx.strokeStyle = rgba(ink, 0.8 * (1 - k / trail));
    ctx.lineWidth = Math.max(1, size * 0.014 * (1 - k / trail));
    ctx.beginPath();
    ctx.moveTo((s.xs[i] ?? 0) * size, (s.ys[i] ?? 0) * size);
    ctx.lineTo((s.xs[j] ?? 0) * size, (s.ys[j] ?? 0) * size);
    ctx.stroke();
  }
  const x = (s.xs[at] ?? 0) * size;
  const y = (s.ys[at] ?? 0) * size;
  // a hair from the heart to now
  ctx.strokeStyle = rgba(ink, 0.35);
  ctx.lineWidth = Math.max(1, size * 0.004);
  ctx.beginPath();
  ctx.moveTo(s.cx * size, s.cy * size);
  ctx.lineTo(x, y);
  ctx.stroke();
  const r = Math.max(2, size * (0.022 + 0.022 * level));
  ctx.fillStyle = rgba(main, 0.35);
  ctx.beginPath();
  ctx.arc(x, y, r * 2.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = rgba(ink, 1);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}
