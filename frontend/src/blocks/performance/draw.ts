/**
 * The long exposure: time runs left to right, each family of controls has its
 * own stretch of the frame, and every move leaves a line of light over the
 * recording's own picture. Where the hand lingered the light piles up; where a
 * knob was left turned, a thread of it stays. The same drawing makes the map,
 * the little pictures in the session list and the print.
 */
import { playingPath, valueAt } from "./path";
import { FAMILIES, type Describe, type Family, type Move } from "./types";

export interface Palette {
  ground: string;
  groundDeep: string;
  cloud: string;
  rule: string;
  ink: string;
}

export interface Lane {
  id: Family;
  label: string;
  y: number;
  h: number;
}

export interface Scene {
  width: number;
  height: number;
  /** The stretch of session time across the width. */
  fromMs: number;
  toMs: number;
  lengthMs: number;
  peaks: ArrayLike<number>;
  moves: readonly Move[];
  cuts?: ReadonlyArray<{ startMs: number; endMs: number }>;
  describe: Describe;
  palette: Palette;
  lanes?: Lane[];
  selected?: ReadonlySet<string>;
  /** Bar lines: session times. */
  bars?: ReadonlyArray<{ ms: number; bar: number }>;
  playheadMs?: number | null;
  /** 0..1 of the frame that has developed (a render in progress). */
  developed?: number;
  /** Line weight and glow, 1 on screen; larger for a print. */
  scale?: number;
}

/**
 * Starting and ending the take are logged like any control, so the map can be
 * rendered again; they aren't moves anyone made.
 */
export const bookend = (m: Move, lengthMs: number): boolean => m.control === "play" && (m.startMs < 20 || (m.to < 0.5 && m.startMs > lengthMs - 500));

/** Which families a performance used, sharing the height; never fewer than three bands. */
export function lanesFor(moves: readonly Move[], describe: Describe, height: number, top = 0): Lane[] {
  const used = new Set<Family>();
  for (const m of moves) {
    const c = describe(m.target, m.control);
    if (!c.hidden && !(m.control === "play" && m.startMs < 20)) used.add(c.family);
  }
  for (const f of ["filter", "level", "time"] as Family[]) if (used.size < 3) used.add(f);
  const list = FAMILIES.filter((f) => used.has(f.id));
  const h = (height - top) / list.length;
  return list.map((f, i) => ({ id: f.id, label: f.label, y: top + i * h, h }));
}

export const xOf = (s: Pick<Scene, "fromMs" | "toMs" | "width">, ms: number): number => ((ms - s.fromMs) / Math.max(1, s.toMs - s.fromMs)) * s.width;
export const msOf = (s: Pick<Scene, "fromMs" | "toMs" | "width">, x: number): number => s.fromMs + (x / Math.max(1, s.width)) * (s.toMs - s.fromMs);
export const yOf = (lane: Lane, v: number): number => lane.y + lane.h * (0.86 - 0.72 * v);
export const vOf = (lane: Lane, y: number): number => Math.max(0, Math.min(1, (0.86 - (y - lane.y) / lane.h) / 0.72));

/** The part of the frame a move occupies (for pointing at it). */
export function moveBox(s: Scene, lane: Lane, m: Move): { x: number; y: number; w: number; h: number } {
  const path = playingPath(m);
  let lo = Math.min(m.from, m.to);
  let hi = Math.max(m.from, m.to);
  for (const p of path) {
    lo = Math.min(lo, p.v);
    hi = Math.max(hi, p.v);
  }
  const x0 = xOf(s, m.startMs);
  const w = Math.max(14, xOf(s, m.startMs + m.durationMs) - x0);
  const y0 = yOf(lane, hi);
  const h = Math.max(16, yOf(lane, lo) - y0);
  return { x: x0 - (w === 14 ? 7 : 0), y: y0 - (h === 16 ? 8 : 0), w, h };
}

/** A deterministic 0..1 from an integer (the grain of the picture). */
const hash = (n: number): number => {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function ground(ctx: Ctx, s: Scene): void {
  const g = ctx.createLinearGradient(0, 0, 0, s.height);
  g.addColorStop(0, s.palette.groundDeep);
  g.addColorStop(0.55, s.palette.ground);
  g.addColorStop(1, s.palette.groundDeep);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s.width, s.height);
}

/** The recording itself: a soft cloud of light as loud as the sound was. */
function cloud(ctx: Ctx, s: Scene): void {
  const n = s.peaks.length;
  if (!n || s.lengthMs <= 0) return;
  const k = s.scale ?? 1;
  const mid = s.height / 2;
  const at = (x: number) => {
    const ms = msOf(s, x);
    if (ms < 0 || ms > s.lengthMs) return 0;
    const f = (ms / s.lengthMs) * (n - 1);
    const i = Math.floor(f);
    return (s.peaks[i] ?? 0) * (1 - (f - i)) + (s.peaks[Math.min(n - 1, i + 1)] ?? 0) * (f - i);
  };
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = s.palette.cloud;
  const step = Math.max(2, Math.round(3 * k));
  // Loud against quiet, so the song's shape shows: a mix never gets near full scale's difference.
  let top = 0;
  for (let i = 0; i < n; i++) top = Math.max(top, s.peaks[i] ?? 0);
  const shape = (x: number) => (top > 0 ? (at(x) / top) ** 1.6 : 0);
  // many faint skins, one inside the other, so the cloud has no edge
  ctx.globalAlpha = 0.019;
  for (let skin = 1; skin <= 10; skin++) {
    const reach = 0.035 * skin;
    ctx.beginPath();
    ctx.moveTo(0, mid);
    for (let x = 0; x <= s.width; x += step) ctx.lineTo(x, mid - shape(x) * reach * s.height);
    for (let x = s.width; x >= 0; x -= step) ctx.lineTo(x, mid + shape(x) * reach * s.height);
    ctx.closePath();
    ctx.fill();
  }
  // grain: thin threads, the same for the same recording
  ctx.strokeStyle = s.palette.cloud;
  ctx.lineWidth = Math.max(0.5, 0.8 * k);
  for (let x = 0, i = 0; x < s.width; x += step, i++) {
    const v = shape(x);
    if (v <= 0.02) continue;
    const r = hash(i);
    const len = v * s.height * (0.08 + 0.4 * r);
    const off = (hash(i + 7919) - 0.5) * v * s.height * 0.3;
    ctx.globalAlpha = 0.07 + 0.16 * hash(i + 104729);
    ctx.beginPath();
    ctx.moveTo(x, mid + off - len / 2);
    ctx.lineTo(x, mid + off + len / 2);
    ctx.stroke();
  }
}

function light(ctx: Ctx, color: string, path: () => void, k: number, strength: number): void {
  ctx.strokeStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const [w, a] of [
    [22, 0.035],
    [11, 0.08],
    [5, 0.22],
    [1.8, 0.95],
  ] as const) {
    ctx.lineWidth = w * k;
    ctx.globalAlpha = Math.min(1, a * strength);
    path();
    ctx.stroke();
  }
}

function dot(ctx: Ctx, color: string, x: number, y: number, r: number, alpha: number): void {
  ctx.fillStyle = color;
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

export function drawExposure(ctx: Ctx, s: Scene): void {
  const k = s.scale ?? 1;
  const lanes = s.lanes ?? lanesFor(s.moves, s.describe, s.height);
  const laneOf = new Map(lanes.map((l) => [l.id, l]));
  ground(ctx, s);
  cloud(ctx, s);

  ctx.globalCompositeOperation = "source-over";
  ctx.strokeStyle = s.palette.rule;
  ctx.lineWidth = Math.max(1, k);
  for (const b of s.bars ?? []) {
    const x = Math.round(xOf(s, b.ms)) + 0.5;
    ctx.globalAlpha = (b.bar - 1) % 4 === 0 ? 0.32 : 0.12;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, s.height);
    ctx.stroke();
  }

  ctx.globalCompositeOperation = "lighter";
  const byKey = new Map<string, Move[]>();
  for (const m of [...s.moves].sort((a, b) => a.startMs - b.startMs)) {
    const key = `${m.target}/${m.control}`;
    const list = byKey.get(key);
    if (list) list.push(m);
    else byKey.set(key, [m]);
  }
  for (const list of byKey.values()) {
    const info = s.describe(list[0]!.target, list[0]!.control);
    const lane = laneOf.get(info.family);
    if (info.hidden || !lane) continue;
    list.forEach((m, i) => {
      if (bookend(m, s.lengthMs)) return;
      const selected = s.selected?.has(m.id) ?? false;
      const strength = m.off ? 0.22 : selected ? 1.7 : 1;
      const x0 = xOf(s, m.startMs);
      const x1 = xOf(s, m.startMs + m.durationMs);
      const path = playingPath(m);
      const seed = m.startMs + i;
      if (info.kind === "switch" && Math.abs(m.to - info.neutral) > 1e-9) {
        // held: a bar of light for as long as it was held, frayed at both ends
        const y = yOf(lane, 0.25 + 0.5 * hash(info.target.length * 31 + info.label.charCodeAt(0)));
        const end = Math.max(x1, x0 + 3 * k);
        const glow = ctx.createLinearGradient(x0, 0, end, 0);
        glow.addColorStop(0, info.color);
        glow.addColorStop(1, info.color);
        ctx.fillStyle = glow;
        for (const [h, a] of [
          [lane.h * 0.3, 0.05],
          [lane.h * 0.14, 0.11],
          [3 * k, 0.8],
        ] as const) {
          ctx.globalAlpha = a * strength;
          ctx.beginPath();
          ctx.roundRect(x0, y - h / 2, end - x0, h, h / 2);
          ctx.fill();
        }
        dot(ctx, info.color, x0, y, 3.4 * k, 0.9 * strength);
        return;
      }
      if (info.kind === "jump" || info.kind === "step" || info.kind === "switch") {
        // an instant: a flash up the band
        const h = info.kind === "jump" ? lane.h * 0.7 : lane.h * 0.4;
        const cy = lane.y + lane.h / 2;
        light(
          ctx,
          info.color,
          () => {
            ctx.beginPath();
            ctx.moveTo(x0, cy + h / 2);
            ctx.bezierCurveTo(x0 + 9 * k, cy + h / 6, x0 - 9 * k, cy - h / 6, x0, cy - h / 2);
          },
          k,
          0.75 * strength,
        );
        dot(ctx, info.color, x0, cy, 2.6 * k, 0.9 * strength);
        return;
      }
      // where a knob rests between moves, a thread of its light stays
      const next = list[i + 1];
      if (!m.off && Math.abs(m.to - info.neutral) > 0.004) {
        const until = Math.min(next ? next.startMs : s.lengthMs, s.lengthMs);
        const xe = xOf(s, until);
        const y = yOf(lane, m.to);
        if (xe > x1 + 1) {
          const fade = ctx.createLinearGradient(x1, 0, Math.max(xe, x1 + 1), 0);
          fade.addColorStop(0, info.color);
          fade.addColorStop(1, "transparent");
          ctx.strokeStyle = fade;
          ctx.lineWidth = 6 * k;
          ctx.globalAlpha = 0.09;
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(xe, y);
          ctx.stroke();
          ctx.lineWidth = 1.2 * k;
          ctx.globalAlpha = 0.45;
          ctx.stroke();
        }
      }
      if (m.durationMs <= 0 || x1 - x0 < 2) {
        light(
          ctx,
          info.color,
          () => {
            ctx.beginPath();
            ctx.moveTo(x0, yOf(lane, m.from));
            ctx.lineTo(x0 + 2 * k, yOf(lane, m.to));
          },
          k,
          0.8 * strength,
        );
        dot(ctx, info.color, x0, yOf(lane, m.to), 3 * k, 0.9 * strength);
        return;
      }
      const trace = () => {
        ctx.beginPath();
        ctx.moveTo(x0, yOf(lane, m.from));
        for (const p of path) ctx.lineTo(x0 + p.t * (x1 - x0), yOf(lane, p.v));
      };
      if (m.off) ctx.setLineDash([5 * k, 6 * k]);
      light(ctx, info.color, trace, k, strength);
      ctx.setLineDash([]);
      // exposure: one spot every 25 ms, so a slow hand burns brighter
      const spots = Math.min(400, Math.max(2, Math.round(m.durationMs / 25)));
      for (let n = 0; n <= spots; n++) {
        const t = n / spots;
        const jitter = (hash(seed + n) - 0.5) * 7 * k;
        dot(ctx, info.color, x0 + t * (x1 - x0) + jitter * 0.4, yOf(lane, valueAt(path, t)) + jitter, (0.7 + hash(seed + n * 3) * 1.1) * k, 0.3 * strength);
      }
      dot(ctx, info.color, x0, yOf(lane, m.from), 3.2 * k, 0.9 * strength);
      dot(ctx, s.palette.ink, x1, yOf(lane, m.to), 1.8 * k, 0.9 * strength);
      dot(ctx, info.color, x1, yOf(lane, m.to), 7 * k, 0.18 * strength);
    });
  }

  ctx.globalCompositeOperation = "source-over";
  for (const c of s.cuts ?? []) {
    const x0 = xOf(s, c.startMs);
    const x1 = xOf(s, c.endMs);
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = s.palette.groundDeep;
    ctx.fillRect(x0, 0, x1 - x0, s.height);
    ctx.globalAlpha = 0.5;
    ctx.strokeStyle = s.palette.ink;
    ctx.lineWidth = k;
    ctx.setLineDash([3 * k, 5 * k]);
    ctx.strokeRect(x0 + 0.5, 0.5, x1 - x0 - 1, s.height - 1);
    ctx.setLineDash([]);
  }
  if (s.developed !== undefined && s.developed < 1) {
    const x = s.width * s.developed;
    ctx.globalAlpha = 0.82;
    ctx.fillStyle = s.palette.groundDeep;
    ctx.fillRect(x, 0, s.width - x, s.height);
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = s.palette.ink;
    ctx.fillRect(x, 0, 1.5 * k, s.height);
  }
  if (s.playheadMs !== null && s.playheadMs !== undefined) {
    const x = xOf(s, s.playheadMs);
    ctx.globalCompositeOperation = "lighter";
    light(
      ctx,
      s.palette.ink,
      () => {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, s.height);
      },
      k * 0.6,
      0.8,
    );
    ctx.globalCompositeOperation = "source-over";
  }
  ctx.globalAlpha = 1;
}
