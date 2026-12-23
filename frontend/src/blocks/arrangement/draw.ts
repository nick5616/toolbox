/**
 * The drawing: lanes, blocks with the sound's real envelope, curves, strips and
 * marks, on canvas. Colours are the CSS variables `--_*` of the blueprint.
 */
import type * as Arrange from "@bindings/core/arrange";
import {
  DIAL_BLOOM, MOVE_NAMES, OFF_DIAL, STAGE_NAMES, isLocked, levelAt, loopOf, oneShotEvery, readingAt, speedOf, valueAt,
  type Block, type Break, type Source,
} from "./model";
import { BLOCK_PAD, bloomY, gainY, partLabel, xOf, type Lane, type LineMode, type View } from "./geometry";
import { formatDb, formatLength, formatSemitones } from "./fmt";

export interface Ink {
  paper: string;
  ink: string;
  soft: string;
  grid: string;
  major: string;
  accent: string;
  level: string;
  bloom: string;
  mark: string;
  mono: string;
}

export function readInk(el: Element): Ink {
  const s = getComputedStyle(el);
  const v = (name: string, none: string) => s.getPropertyValue(name).trim() || none;
  return {
    paper: v("--_paper", "#0e2a4e"),
    ink: v("--_ink", "#e3efff"),
    soft: v("--_soft", "#9db8da"),
    grid: v("--_grid", "#1d3d66"),
    major: v("--_major", "#335681"),
    accent: v("--_accent", "#ffc75a"),
    level: v("--_level", "#7fe3d0"),
    bloom: v("--_bloom", "#d3b4ff"),
    mark: v("--_mark", "#ff8d7d"),
    mono: v("--_mono", "ui-monospace, monospace"),
  };
}

export interface Scene {
  lanes: readonly Lane[];
  sources: ReadonlyMap<string, Source>;
  bodies: Record<string, Arrange.Body | undefined>;
  tempo: number;
  bars: number;
  view: View;
  width: number;
  laneH: number;
  /** First visible y (from the top of lane 0) and the height to draw. */
  top: number;
  height: number;
  selected: ReadonlySet<string>;
  locked: ReadonlySet<string>;
  cursor: string;
  focused: boolean;
  mode: LineMode;
  breaks: readonly Break[];
  stagesOf?: (sourceId: string) => readonly string[] | undefined;
  names?: Record<string, string>;
  marquee: { x0: number; y0: number; x1: number; y1: number } | null;
  dpr: number;
  /** Sounds are kept as pictures (while dragging: only places change). */
  keep: boolean;
}

/** A one-shot's length in score bars (0: not known yet). */
export function oneShotBars(src: Source | undefined, body: Arrange.Body | undefined, tempo: number): number {
  if (!src || src.bars > 0 || !body) return 0;
  return (body.durationMs * tempo) / 240000;
}

/** Where in the file (ms) a source bar falls. */
function fileMs(src: Source, tempo: number, pos: number): number {
  const g = src.grid;
  if (src.bars > 0 && g && !g.steady && g.barsMs && g.barsMs.length > 1) {
    const bm = g.barsMs;
    const i = Math.min(Math.max(0, Math.floor(pos)), bm.length - 2);
    return bm[i]! + (pos - i) * (bm[i + 1]! - bm[i]!);
  }
  const bpm = g?.bpm > 0 ? g.bpm : tempo;
  return (src.bars > 0 ? g?.firstMs ?? 0 : 0) + (pos * 240000) / bpm;
}

/** The loudest the body is between two times of its file. */
function loudest(env: ArrayLike<number>, duration: number, aMs: number, bMs: number): number {
  const n = env.length;
  if (!n || duration <= 0) return 0;
  const lo = Math.min(aMs, bMs);
  const hi = Math.max(aMs, bMs);
  if (hi < 0 || lo > duration) return 0;
  const i0 = Math.max(0, Math.floor((lo / duration) * n));
  const i1 = Math.min(n - 1, Math.max(i0, Math.ceil((hi / duration) * n) - 1));
  let top = 0;
  for (let i = i0; i <= i1; i++) if (env[i]! > top) top = env[i]!;
  return top;
}

/** Silences and repeats the block's moves make, in block bars. */
function moveMap(b: Block): { at: (x: number) => number; silent: (x: number) => boolean } {
  const moves = b.moves ?? [];
  if (!moves.length) return { at: (x) => x, silent: () => false };
  const spans = moves.map((m) => ({ m, from: Math.max(0, m.at), to: Math.min(b.bars, m.bars > 0 ? m.at + m.bars : b.bars) }));
  return {
    at: (x) => {
      for (const { m, from, to } of spans) {
        if (m.kind === "stutter" && x >= from && x < to) return from + ((x - from) % (1 / Math.max(1, m.params?.div ?? 8)));
      }
      return x;
    },
    silent: (x) => {
      for (const { m, from, to } of spans) {
        if (x < from || x >= to) continue;
        if (m.kind === "drop-out") return true;
        if (m.kind === "call-response" && (Math.floor(x - from) + (m.params?.phase ?? 0)) % 2 === 1) return true;
        if (m.kind === "gate") {
          const div = Math.max(1, m.params?.div ?? 8);
          if ((((x - from) * div) % 1) > 1 - 0.7 * Math.min(1, Math.max(0, m.amount))) return true;
        }
      }
      return false;
    },
  };
}

function hatch(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, gap: number, colour: string, alpha: number, cross = false): void {
  if (w <= 0 || h <= 0) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.strokeStyle = colour;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let d = -h; d < w; d += gap) {
    ctx.moveTo(x + d, y + h);
    ctx.lineTo(x + d + h, y);
    if (cross) {
      ctx.moveTo(x + d, y);
      ctx.lineTo(x + d + h, y + h);
    }
  }
  ctx.stroke();
  ctx.restore();
}

type Flat = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const line = (ctx: Flat, x0: number, y0: number, x1: number, y1: number): void => {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.stroke();
};

function fit(ctx: CanvasRenderingContext2D, text: string, width: number): string {
  if (ctx.measureText(text).width <= width) return text;
  let n = text.length;
  while (n > 1 && ctx.measureText(`${text.slice(0, n)}…`).width > width) n -= Math.max(1, n >> 3);
  return n > 1 ? `${text.slice(0, n)}…` : "";
}

/** Text on a patch of paper, so it reads over the envelope. */
function tag(ctx: CanvasRenderingContext2D, ink: Ink, text: string, x: number, y: number, colour: string, alpha = 0.85): void {
  const w = ctx.measureText(text).width;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = ink.paper;
  ctx.fillRect(x - 2, y - 5.5, w + 4, 11);
  ctx.globalAlpha = 1;
  ctx.fillStyle = colour;
  ctx.fillText(text, x, y + 0.5);
}

export function paintGrid(ctx: CanvasRenderingContext2D, s: Pick<Scene, "view" | "width" | "height" | "bars">, ink: Ink): void {
  const barPx = s.width / (s.view.to - s.view.from);
  const every = barPx < 5 ? 16 : barPx < 14 ? 4 : 1;
  ctx.lineWidth = 1;
  if (barPx >= 40) {
    const six = barPx >= 320 ? 16 : 4;
    ctx.strokeStyle = ink.grid;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    for (let q = Math.floor(s.view.from * six); q <= s.view.to * six; q++) {
      if (q % six === 0) continue;
      const x = Math.round(xOf(s.view, s.width, q / six)) + 0.5;
      ctx.moveTo(x, 0);
      ctx.lineTo(x, s.height);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (let bar = Math.ceil(s.view.from / every) * every; bar <= s.view.to; bar += every) {
    ctx.strokeStyle = bar % (every * 4) === 0 ? ink.major : ink.grid;
    const x = Math.round(xOf(s.view, s.width, bar)) + 0.5;
    line(ctx, x, 0, x, s.height);
  }
  // Past the end of the song.
  const end = xOf(s.view, s.width, s.bars);
  if (end < s.width) {
    hatch(ctx, end, 0, s.width - end, s.height, 9, ink.soft, 0.14);
    ctx.strokeStyle = ink.soft;
    line(ctx, Math.round(end) + 0.5, 0, Math.round(end) + 0.5, s.height);
  }
}

/** The sound between `a` and `z` (px from the block's left edge), about the line `mid`. */
function traceSound(ctx: Flat, s: Scene, ink: Ink, b: Block, src: Source, body: Arrange.Body, a: number, z: number, mid: number, amp: number): void {
  const env = body.envelope!;
  const osb = oneShotBars(src, body, s.tempo);
  const map = moveMap(b);
  const n = Math.max(1, Math.ceil(z - a));
  const hs = new Float32Array(n + 1);
  const perPx = (s.view.to - s.view.from) / s.width;
  for (let i = 0; i <= n; i++) {
    const x = Math.min(b.bars - 1e-6, Math.max(0, Math.min(z, a + i) * perPx));
    if (map.silent(x)) continue;
    const p0 = readingAt(b, src, map.at(x), osb);
    if (p0 === null) continue;
    const p1 = p0 + (b.reverse ? -1 : 1) * perPx * speedOf(b);
    hs[i] = loudest(env, body.durationMs, fileMs(src, s.tempo, p0), fileMs(src, s.tempo, p1)) * Math.min(1.25, levelAt(b, x)) * amp;
  }
  ctx.beginPath();
  ctx.moveTo(a, mid - hs[0]!);
  for (let i = 1; i <= n; i++) ctx.lineTo(Math.min(z, a + i), mid - hs[i]!);
  for (let i = n; i >= 0; i--) ctx.lineTo(Math.min(z, a + i), mid + hs[i]!);
  ctx.closePath();
  ctx.fillStyle = ink.ink;
  ctx.globalAlpha = b.muted ? 0.08 : 0.3;
  ctx.fill();
  ctx.globalAlpha = b.muted ? 0.25 : 0.78;
  ctx.strokeStyle = ink.ink;
  ctx.lineWidth = 0.75;
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.globalAlpha = 0.5;
  line(ctx, a, mid + 0.5, z, mid + 0.5);
  ctx.globalAlpha = 1;
}

/** Widest block whose sound is kept as a picture. */
const KEEP_W = 1600;
const KEEP_PIXELS = 12_000_000;
const kept = new Map<string, OffscreenCanvas>();
let keptPixels = 0;
const bodyIds = new WeakMap<object, number>();
let lastBody = 0;

/** Draws the sound, from a kept picture while only the block's place changes. */
function drawSound(ctx: Flat, s: Scene, ink: Ink, b: Block, src: Source, body: Arrange.Body, x0: number, w: number, mid: number, amp: number): void {
  if (!s.keep || w > KEEP_W || typeof OffscreenCanvas === "undefined") {
    ctx.save();
    ctx.translate(x0, 0);
    traceSound(ctx, s, ink, b, src, body, Math.max(0, -2 - x0), Math.min(w, s.width + 2 - x0), mid, amp);
    ctx.restore();
    return;
  }
  let id = bodyIds.get(body);
  if (id === undefined) bodyIds.set(body, (id = ++lastBody));
  const pw = Math.ceil(w * s.dpr);
  const half = Math.ceil(amp * 1.25) + 1;
  const ph = Math.ceil(half * 2 * s.dpr);
  const key = [
    id, pw, ph, (w / s.width) * (s.view.to - s.view.from), ink.ink, b.muted, b.bars, b.offset, b.loop, b.loopBars, b.speed, b.reverse,
    b.gainDb, b.fadeIn, b.fadeOut, s.tempo, src.bars, src.grid?.bpm, src.grid?.firstMs,
    b.gain?.length ? JSON.stringify(b.gain) : "", b.moves?.length ? JSON.stringify(b.moves) : "",
  ].join("|");
  let pic = kept.get(key);
  if (pic) {
    kept.delete(key);
    kept.set(key, pic);
  } else {
    pic = new OffscreenCanvas(pw, ph);
    const c = pic.getContext("2d");
    if (!c) return;
    c.scale(s.dpr, s.dpr);
    traceSound(c, s, ink, b, src, body, 0, w, half, amp);
    kept.set(key, pic);
    keptPixels += pw * ph;
    for (const [k, old] of kept) {
      if (keptPixels <= KEEP_PIXELS) break;
      kept.delete(k);
      keptPixels -= old.width * old.height;
    }
  }
  ctx.drawImage(pic, Math.round(x0 * s.dpr) / s.dpr, Math.round((mid - half) * s.dpr) / s.dpr, pw / s.dpr, ph / s.dpr);
}

function paintBlock(ctx: CanvasRenderingContext2D, s: Scene, ink: Ink, b: Block, lane: Lane, y: number, h: number): void {
  const src = lane.source ?? undefined;
  const x0 = xOf(s.view, s.width, b.bar);
  const x1 = xOf(s.view, s.width, b.bar + b.bars);
  if (x1 < -2 || x0 > s.width + 2) return;
  const w = Math.max(1, x1 - x0);
  const body = s.bodies[b.source];
  const selected = s.selected.has(b.id);
  const locked = isLocked(b, s.locked);
  const osb = oneShotBars(src, body, s.tempo);
  const vis0 = Math.max(x0, -2);
  const vis1 = Math.min(x1, s.width + 2);
  const barPx = s.width / (s.view.to - s.view.from);

  ctx.globalAlpha = 0.82;
  ctx.fillStyle = ink.paper;
  ctx.fillRect(x0, y, w, h);
  ctx.globalAlpha = selected ? 0.13 : 0.06;
  ctx.fillStyle = selected ? ink.accent : ink.ink;
  ctx.fillRect(x0, y, w, h);
  ctx.globalAlpha = 1;

  const stripRows = Math.min(2, (b.moves?.length ? 1 : 0) + (b.effects?.length ? 1 : 0));
  const strips = h > 30 ? stripRows * 11 : stripRows * 4;
  const mid = y + (h - strips) / 2;
  const amp = Math.max(2, (h - strips) / 2 - 2);

  // The sound.
  const env = body?.envelope;
  if (!src) {
    hatch(ctx, vis0, y, vis1 - vis0, h, 10, ink.mark, 0.4, true);
  } else if (!env || !body) {
    ctx.strokeStyle = ink.soft;
    ctx.setLineDash([2, 4]);
    line(ctx, vis0, mid + 0.5, vis1, mid + 0.5);
    ctx.setLineDash([]);
  } else if (w >= 3) {
    drawSound(ctx, s, ink, b, src, body, x0, w, mid, amp);
  }

  // Off the dial, or a stage that hasn't been grown.
  const wanted = b.stage && b.stage !== "bloom" ? String(b.stage) : "";
  const grown = s.stagesOf?.(b.source);
  if (wanted) hatch(ctx, vis0, y, vis1 - vis0, h, (OFF_DIAL as readonly string[]).indexOf(wanted) === 1 ? 5 : 8, ink.bloom, 0.45);
  const ungrown = !!grown && (wanted ? !grown.includes(wanted) : (b.bloom ?? []).some((p) => Math.abs(p.v - DIAL_BLOOM) > 1e-6 && !grown.includes(STAGE_NAMES[Math.round(p.v)] ?? "bloom")));

  // Loop seams.
  const loop = loopOf(b, src);
  const every = loop ? loop.len / speedOf(b) : b.loop && osb > 0 ? oneShotEvery(b, osb) : 0;
  if (every > 0 && every * barPx >= 6) {
    ctx.strokeStyle = ink.ink;
    ctx.fillStyle = ink.ink;
    ctx.globalAlpha = 0.7;
    ctx.setLineDash([1, 3]);
    for (let k = Math.max(1, Math.floor((s.view.from - b.bar) / every)); k * every < b.bars - 1e-6; k++) {
      const x = Math.round(x0 + k * every * barPx) + 0.5;
      if (x > s.width) break;
      line(ctx, x, y, x, y + h);
      ctx.beginPath();
      ctx.moveTo(x - 3.5, y);
      ctx.lineTo(x + 3.5, y);
      ctx.lineTo(x, y + 4);
      ctx.fill();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // Fades: the equal-power curve, with what it takes away shaded.
  for (const side of [0, 1] as const) {
    const len = side ? b.fadeOut : b.fadeIn;
    if (len <= 0) continue;
    const from = side ? x1 : x0;
    const dir = side ? -1 : 1;
    const fw = len * barPx;
    const curve = () => {
      for (let i = 0; i <= 16; i++) {
        const px = from + (dir * fw * i) / 16;
        const py = y + h - Math.sin((i / 16) * (Math.PI / 2)) * h;
        ctx.lineTo(px, py);
      }
    };
    ctx.beginPath();
    ctx.moveTo(from, y);
    curve();
    ctx.closePath();
    ctx.fillStyle = ink.paper;
    ctx.globalAlpha = 0.65;
    ctx.fill();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = ink.soft;
    ctx.beginPath();
    curve();
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ctx.font = `9.5px ${ink.mono}`;
  ctx.textBaseline = "middle";

  // The level line and the Bloom curve.
  const curveLine = (kind: LineMode) => {
    const points = (kind === "level" ? b.gain : b.bloom) ?? [];
    const editing = selected && s.mode === kind;
    const still = kind === "level" ? b.gainDb === 0 : true;
    if (!points.length && still && !editing) return;
    const colour = kind === "level" ? ink.level : ink.bloom;
    const at = (x: number) => y + (kind === "level" ? gainY(b.gainDb + valueAt(points, x, 0), h) : bloomY(valueAt(points, x, DIAL_BLOOM), h));
    if (editing && kind === "bloom" && h >= 44) {
      ctx.strokeStyle = colour;
      ctx.globalAlpha = 0.28;
      ctx.setLineDash([1, 4]);
      for (let v = 0; v <= 4; v++) line(ctx, vis0, Math.round(y + bloomY(v, h)) + 0.5, vis1, Math.round(y + bloomY(v, h)) + 0.5);
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }
    ctx.strokeStyle = colour;
    ctx.lineWidth = editing ? 1.75 : 1.25;
    ctx.globalAlpha = editing || points.length ? 1 : 0.7;
    if (kind === "bloom") ctx.setLineDash([5, 3]);
    ctx.beginPath();
    ctx.moveTo(x0, at(0));
    for (const p of points) if (p.at > 0 && p.at < b.bars) ctx.lineTo(x0 + p.at * barPx, at(p.at));
    ctx.lineTo(x1, at(b.bars));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
    ctx.globalAlpha = 1;
    let free = -Infinity;
    for (const p of points) {
      if (p.at < -1e-9 || p.at > b.bars + 1e-9) continue;
      const px = x0 + p.at * barPx;
      if (px < -8 || px > s.width + 8) continue;
      const py = at(p.at);
      ctx.fillStyle = editing ? colour : ink.paper;
      ctx.strokeStyle = colour;
      ctx.beginPath();
      if (kind === "level") ctx.rect(px - 2.5, py - 2.5, 5, 5);
      else ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      const text = kind === "level" ? (editing ? formatDb(b.gainDb + p.v) : "") : STAGE_NAMES[Math.round(p.v)] ?? "";
      if (!text || h < 34) continue;
      const tw = ctx.measureText(text).width;
      const tx = Math.min(x1 - tw - 3, Math.max(x0 + 3, px + 6));
      if (tx < free || tw + 6 > w) continue;
      tag(ctx, ink, text, tx, Math.min(y + h - 7, Math.max(y + 7, py + (py < y + h / 2 ? 8 : -8))), colour);
      free = tx + tw + 8;
    }
  };
  curveLine("level");
  curveLine("bloom");

  // Moves and effects as strips along the foot.
  if (stripRows) {
    const rowH = h > 30 ? 11 : 4;
    let sy = y + h - stripRows * rowH;
    const strip = (items: Array<{ at: number; bars: number; name: string }>, colour: string) => {
      for (const it of items) {
        const sx = x0 + Math.max(0, it.at) * barPx;
        const ex = x0 + Math.min(b.bars, it.bars > 0 ? it.at + it.bars : b.bars) * barPx;
        if (ex < 0 || sx > s.width) continue;
        ctx.fillStyle = ink.paper;
        ctx.fillRect(sx + 1, sy, ex - sx - 2, rowH - 1);
        ctx.fillStyle = colour;
        ctx.globalAlpha = 0.2;
        ctx.fillRect(sx + 1, sy, ex - sx - 2, rowH - 1);
        ctx.globalAlpha = 1;
        ctx.fillRect(sx + 1, sy, 2, rowH - 1);
        ctx.fillRect(ex - 3, sy, 2, rowH - 1);
        const tx = Math.max(sx + 6, 3);
        if (rowH > 8 && ex - tx > 24) ctx.fillText(fit(ctx, it.name, ex - tx - 5), tx, sy + rowH / 2);
      }
      sy += rowH;
    };
    if (b.moves?.length) strip(b.moves.map((m) => ({ at: m.at, bars: m.bars, name: MOVE_NAMES[m.kind] ?? m.kind })), ink.level);
    if (b.effects?.length) strip(b.effects.map((e) => ({ at: e.at, bars: e.bars, name: partLabel(e.effect, s.names) })), ink.bloom);
  }

  // Outline, with a drafting tick at each corner.
  ctx.strokeStyle = selected ? ink.accent : ink.ink;
  ctx.lineWidth = selected ? 2 : 1;
  ctx.globalAlpha = b.muted && !selected ? 0.55 : 1;
  if (b.muted) ctx.setLineDash([4, 3]);
  const rx = Math.round(x0) + 0.5;
  const rw = Math.max(1, Math.round(x1) - Math.round(x0) - 1);
  ctx.strokeRect(rx, y + 0.5, rw, h - 1);
  ctx.setLineDash([]);
  ctx.lineWidth = 1;
  if (!selected && !b.muted && rw > 10) {
    ctx.globalAlpha = 0.6;
    for (const cx of [rx, rx + rw]) {
      line(ctx, cx, y - 2, cx, y);
      line(ctx, cx, y + h, cx, y + h + 2);
    }
  }
  ctx.globalAlpha = 1;
  if (locked) {
    ctx.strokeStyle = ink.soft;
    ctx.strokeRect(rx + 2.5, y + 3, Math.max(0, rw - 5), h - 6);
  }

  // Handles.
  if (selected && w > 24) {
    ctx.fillStyle = ink.accent;
    ctx.fillRect(x0, mid - 7, 3, 14);
    ctx.fillRect(x1 - 3, mid - 7, 3, 14);
    if (w > 36) {
      for (const fx of [Math.max(x0 + b.fadeIn * barPx, x0 + 12), Math.min(x1 - b.fadeOut * barPx, x1 - 12)]) {
        ctx.beginPath();
        ctx.moveTo(fx - 4, y);
        ctx.lineTo(fx + 4, y);
        ctx.lineTo(fx, y + 6);
        ctx.fill();
      }
    }
  }

  // What has been done to it, in words.
  const flags: string[] = [];
  if (!src) flags.push("missing sound");
  if (locked) flags.push("locked");
  if (b.muted) flags.push("muted");
  if (b.speed > 0 && b.speed !== 1) flags.push(`×${b.speed}`);
  if (b.reverse) flags.push("◂ reversed");
  if (b.shift) flags.push(formatSemitones(b.shift));
  if (wanted) flags.push(wanted.replace(/-/g, " "));
  if (ungrown) flags.push("not grown yet");
  if (b.onPurpose?.length) flags.push("on purpose");
  if (b.gainDb && !(b.gain?.length || (selected && s.mode === "level"))) flags.push(formatDb(b.gainDb));
  const left = Math.max(x0, 0) + 5;
  const room = x1 - left - 5;
  if (flags.length && room > 20) {
    const text = fit(ctx, flags.join(" · "), room);
    if (text && (text === flags.join(" · ") || text.length > 5)) tag(ctx, ink, text, left, y + (selected && w > 36 ? 13 : 8), !src ? ink.mark : ink.ink);
  }
  if (selected && w > 70 && h > 34) {
    // A dimension line: how long it is.
    const text = formatLength(b.bars);
    const tw = ctx.measureText(text).width;
    const cx = (Math.max(x0, 0) + Math.min(x1, s.width)) / 2;
    const dy = y + h - strips - 7;
    ctx.strokeStyle = ink.accent;
    ctx.globalAlpha = 0.85;
    line(ctx, Math.max(x0 + 6, 0), dy + 0.5, cx - tw / 2 - 5, dy + 0.5);
    line(ctx, cx + tw / 2 + 5, dy + 0.5, Math.min(x1 - 6, s.width), dy + 0.5);
    for (const [ax, d] of [[x0 + 6, 1], [x1 - 6, -1]] as const) {
      line(ctx, ax, dy + 0.5, ax + 4 * d, dy - 2);
      line(ctx, ax, dy + 0.5, ax + 4 * d, dy + 3);
    }
    ctx.globalAlpha = 1;
    tag(ctx, ink, text, cx - tw / 2, dy, ink.accent);
  }

  if (s.focused && s.cursor === b.id) {
    ctx.strokeStyle = ink.accent;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 2]);
    ctx.strokeRect(x0 - 3, y - 2.5, w + 6, h + 5);
    ctx.setLineDash([]);
    ctx.lineWidth = 1;
  }
}

/** A numbered revision triangle. */
export function mark(ctx: CanvasRenderingContext2D, ink: Ink, x: number, y: number, n: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - 7);
  ctx.lineTo(x + 7.5, y + 5.5);
  ctx.lineTo(x - 7.5, y + 5.5);
  ctx.closePath();
  ctx.fillStyle = ink.paper;
  ctx.fill();
  ctx.strokeStyle = ink.mark;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.lineWidth = 1;
  ctx.fillStyle = ink.mark;
  ctx.font = `bold 8px ${ink.mono}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), x, y + 1.5);
  ctx.textAlign = "left";
}

export function paint(ctx: CanvasRenderingContext2D, s: Scene, ink: Ink): void {
  ctx.clearRect(0, 0, s.width, s.height);
  ctx.fillStyle = ink.paper;
  ctx.fillRect(0, 0, s.width, s.height);
  paintGrid(ctx, s, ink);

  const first = Math.max(0, Math.floor(s.top / s.laneH));
  const last = Math.min(s.lanes.length - 1, Math.floor((s.top + s.height) / s.laneH));
  const h = s.laneH - BLOCK_PAD * 2;
  for (let i = first; i <= last; i++) {
    const lane = s.lanes[i]!;
    const y = i * s.laneH - s.top;
    ctx.strokeStyle = lane.first ? ink.major : ink.grid;
    line(ctx, 0, Math.round(y) + 0.5, s.width, Math.round(y) + 0.5);
    for (const b of lane.blocks) {
      if (b.bar + b.bars < s.view.from || b.bar > s.view.to) continue;
      paintBlock(ctx, s, ink, b, lane, Math.round(y) + BLOCK_PAD, h);
    }
  }
  const end = Math.round(s.lanes.length * s.laneH - s.top) + 0.5;
  if (end < s.height) {
    ctx.strokeStyle = ink.major;
    line(ctx, 0, end, s.width, end);
  }

  // Broken promises, where they happen, with their sentence.
  if (s.breaks.length) {
    const where = new Map<string, number>();
    s.lanes.forEach((l, i) => l.blocks.forEach((b) => where.set(b.id, i)));
    const taken = new Map<number, number>();
    const order = s.breaks.map((b, i) => ({ b, n: i + 1 })).sort((a, z) => a.b.bar - z.b.bar);
    for (const { b: br, n } of order) {
      const x = xOf(s.view, s.width, br.bar);
      if (x < -200 || x > s.width + 10) continue;
      const rows = [...new Set((br.blocks ?? []).map((id) => where.get(id)).filter((v): v is number => v !== undefined))].sort((a, z) => a - z);
      for (const i of rows) {
        const y = i * s.laneH - s.top;
        if (y > s.height || y + s.laneH < 0) continue;
        ctx.strokeStyle = ink.mark;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        line(ctx, x, y + 1, x, y + s.laneH - 1);
        ctx.setLineDash([]);
        ctx.lineWidth = 1;
      }
      const row = rows.find((i) => (i + 1) * s.laneH - s.top > 12) ?? rows[0];
      if (row === undefined) continue;
      const y = row * s.laneH - s.top + s.laneH - 12;
      mark(ctx, ink, x, y, n);
      ctx.font = `10px ${ink.mono}`;
      ctx.textBaseline = "middle";
      if (x + 12 < (taken.get(row) ?? -Infinity)) continue;
      const text = fit(ctx, br.message, Math.min(360, s.width - x - 16));
      if (text.length > 8) {
        const tw = ctx.measureText(text).width;
        ctx.fillStyle = ink.paper;
        ctx.fillRect(x + 10, y - 7, tw + 8, 14);
        ctx.strokeStyle = ink.mark;
        ctx.strokeRect(Math.round(x + 10) + 0.5, Math.round(y - 7) + 0.5, Math.round(tw + 8), 13);
        ctx.fillStyle = ink.mark;
        ctx.fillText(text, x + 14, y + 0.5);
        taken.set(row, x + tw + 22);
      }
    }
  }

  if (s.marquee) {
    const { x0, y0, x1, y1 } = s.marquee;
    const x = Math.min(x0, x1);
    const y = Math.min(y0, y1) - s.top;
    ctx.fillStyle = ink.accent;
    ctx.globalAlpha = 0.1;
    ctx.fillRect(x, y, Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.globalAlpha = 1;
    ctx.strokeStyle = ink.accent;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(x + 0.5, y + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0));
    ctx.setLineDash([]);
  }
}

export const RULER_H = 40;

/** Sections as dimension lines, then bar numbers over their ticks. */
export function paintRuler(
  ctx: CanvasRenderingContext2D,
  s: Pick<Scene, "view" | "width" | "bars" | "breaks"> & { sections: readonly Arrange.Section[] },
  ink: Ink,
): void {
  const h = RULER_H;
  ctx.clearRect(0, 0, s.width, h);
  ctx.fillStyle = ink.paper;
  ctx.fillRect(0, 0, s.width, h);
  const barPx = s.width / (s.view.to - s.view.from);
  ctx.textBaseline = "middle";
  ctx.lineWidth = 1;

  ctx.font = `600 10px ${ink.mono}`;
  for (const sec of s.sections) {
    const x0 = xOf(s.view, s.width, sec.bar);
    const x1 = xOf(s.view, s.width, sec.bar + sec.bars);
    if (x1 < 0 || x0 > s.width) continue;
    ctx.strokeStyle = ink.soft;
    const rx0 = Math.round(x0) + 0.5;
    const rx1 = Math.round(x1) - 0.5;
    line(ctx, rx0, 3, rx0, 17);
    line(ctx, rx1, 3, rx1, 17);
    const name = sec.name.toUpperCase();
    const long = `${name}  ${formatLength(sec.bars)}`;
    const room = Math.min(x1, s.width) - Math.max(x0, 0) - 16;
    const text = ctx.measureText(long).width <= room ? long : fit(ctx, name, room);
    const tw = ctx.measureText(text).width;
    const cx = (Math.max(x0, 0) + Math.min(x1, s.width)) / 2;
    ctx.globalAlpha = 0.6;
    line(ctx, rx0, 10.5, text ? cx - tw / 2 - 6 : rx1, 10.5);
    if (text) line(ctx, cx + tw / 2 + 6, 10.5, rx1, 10.5);
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink.ink;
    if (text) ctx.fillText(text, cx - tw / 2, 11);
  }

  ctx.font = `10px ${ink.mono}`;
  let every = 1;
  while (every * barPx < 30) every *= 2;
  for (let bar = Math.floor(s.view.from); bar <= s.view.to; bar++) {
    const x = Math.round(xOf(s.view, s.width, bar)) + 0.5;
    const numbered = bar % every === 0;
    if (!numbered && barPx < 5) continue;
    ctx.strokeStyle = numbered ? ink.ink : ink.major;
    line(ctx, x, numbered ? 27 : 34, x, h);
    if (numbered) {
      ctx.fillStyle = bar < s.bars ? ink.ink : ink.soft;
      ctx.fillText(String(bar + 1), x + 3, 28);
    }
    if (barPx >= 40) {
      ctx.strokeStyle = ink.major;
      for (let q = 1; q < 4; q++) {
        const bx = Math.round(x - 0.5 + (q * barPx) / 4) + 0.5;
        line(ctx, bx, 35, bx, h);
        if (barPx >= 200) {
          ctx.fillStyle = ink.soft;
          ctx.fillText(`${bar + 1}.${q + 1}`, bx + 3, 30);
        }
      }
    }
  }
  s.breaks.forEach((b, i) => {
    const x = xOf(s.view, s.width, b.bar);
    if (x > -8 && x < s.width + 8) mark(ctx, ink, x, h - 8, i + 1);
  });
  ctx.strokeStyle = ink.ink;
  line(ctx, 0, h - 0.5, s.width, h - 0.5);
}

/** The whole piece in one thin strip, with the view as a window on it. */
export function paintOverview(ctx: CanvasRenderingContext2D, lanes: readonly Lane[], total: number, view: View, width: number, height: number, ink: Ink, head: number): void {
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = ink.paper;
  ctx.fillRect(0, 0, width, height);
  const k = width / total;
  const row = (height - 4) / Math.max(1, lanes.length);
  ctx.fillStyle = ink.soft;
  lanes.forEach((l, i) => {
    for (const b of l.blocks) {
      ctx.globalAlpha = b.muted ? 0.25 : 0.7;
      ctx.fillRect(b.bar * k, 2 + i * row, Math.max(1, b.bars * k - 1), Math.max(0.75, row - 0.75));
    }
  });
  ctx.globalAlpha = 1;
  ctx.fillStyle = ink.accent;
  ctx.fillRect(Math.min(width - 1, head * k), 0, 1, height);
  ctx.globalAlpha = 0.16;
  ctx.fillRect(view.from * k, 0, (view.to - view.from) * k, height);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = ink.accent;
  ctx.strokeRect(Math.round(view.from * k) + 0.5, 0.5, Math.max(8, Math.round((view.to - view.from) * k) - 1), height - 1);
}
