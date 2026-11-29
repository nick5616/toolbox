/**
 * Pure helpers over the flipbook document: normalising what the service
 * returns, the view (`FlipDoc.view`), frame operations, layout and zoom maths.
 * No React and no engine here, so they table-test directly.
 */
import type { FlipDoc as BoundDoc } from "@/lib/api";
import { DOC_VERSION, MAX_FRAMES, type FlipDoc, type FlipFrame, type FlipView, type LayerId, type Tip } from "@/flipbook/types";
import { totalMs } from "@/flipbook/timing";

// ── ids ──

const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";
/** A fresh 8-character [a-z0-9] id (frames), like the backend's `NewID`. */
export function newId(): string {
  const b = new Uint8Array(8);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(b);
  else for (let i = 0; i < 8; i++) b[i] = Math.floor(Math.random() * 256);
  let s = "";
  for (const v of b) s += ID_CHARS[v % ID_CHARS.length];
  return s;
}

// ── the view ──

export const TIP_SIZES = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32] as const;

export const DEFAULT_TIP: Tip = { size: 4, shape: "round", pattern: "solid", pressure: false };

export function defaultView(): FlipView {
  return {
    layout: "side",
    swapped: false,
    onion: { before: 1, after: 0, opacity: 0.4, tint: true, photos: false },
    newFrame: "blank",
    layer: "a",
    ink: 1,
    tool: "pen",
    tip: { ...DEFAULT_TIP },
    fillSees: "all",
    steady: 0,
    guideOpacity: 0.4,
    shoot: { deviceId: "", mirror: false, grid: false, ghost: 0.4, ghostInk: false, hold: 1, intervalS: 5, intervalMax: 20 },
    mutedLanes: [false, false, false, false],
  };
}

const clampNum = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);

/** Parses `FlipDoc.view`; anything missing or invalid falls back to the defaults. */
export function parseView(json: string): { view: FlipView; layoutChosen: boolean } {
  const d = defaultView();
  let o: Partial<FlipView> = {};
  try {
    const p: unknown = json ? JSON.parse(json) : {};
    if (p && typeof p === "object") o = p as Partial<FlipView>;
  } catch {
    o = {};
  }
  const layoutChosen = o.layout === "side" || o.layout === "stacked" || o.layout === "desk";
  const tip: Partial<Tip> = o.tip ?? {};
  const on: Partial<FlipView["onion"]> = o.onion ?? {};
  const sh: Partial<FlipView["shoot"]> = o.shoot ?? {};
  const view: FlipView = {
    layout: layoutChosen ? (o.layout as FlipView["layout"]) : d.layout,
    swapped: o.swapped === true,
    onion: {
      before: clampNum(on.before, 0, 3, d.onion.before) as 0 | 1 | 2 | 3,
      after: clampNum(on.after, 0, 2, d.onion.after) as 0 | 1 | 2,
      opacity: clampNum(on.opacity, 0.05, 1, d.onion.opacity),
      tint: on.tint !== false,
      photos: on.photos === true,
    },
    newFrame: o.newFrame === "copy" || o.newFrame === "copy-top" ? o.newFrame : "blank",
    layer: o.layer === "a" || o.layer === "b" || o.layer === "c" ? o.layer : "a",
    ink: clampNum(o.ink, 1, 16, 1),
    tool: (["pen", "eraser", "line", "fill", "select", "stamp", "eyedropper", "hand"] as const).includes(o.tool as never) ? (o.tool as FlipView["tool"]) : "pen",
    tip: {
      size: (TIP_SIZES as readonly number[]).includes(tip.size as number) ? (tip.size as number) : d.tip.size,
      shape: tip.shape === "square" ? "square" : "round",
      pattern: tip.pattern ?? "solid",
      pressure: tip.pressure === true,
    },
    fillSees: o.fillSees === "layer" ? "layer" : "all",
    steady: Math.round(clampNum(o.steady, 0, 10, 0)),
    guideOpacity: clampNum(o.guideOpacity, 0, 1, d.guideOpacity),
    shoot: {
      deviceId: typeof sh.deviceId === "string" ? sh.deviceId : "",
      mirror: sh.mirror === true,
      grid: sh.grid === true,
      ghost: clampNum(sh.ghost, 0, 1, d.shoot.ghost),
      ghostInk: sh.ghostInk === true,
      hold: Math.round(clampNum(sh.hold, 1, 60, 1)),
      intervalS: Math.round(clampNum(sh.intervalS, 1, 60, d.shoot.intervalS)),
      intervalMax: Math.round(clampNum(sh.intervalMax, 1, 999, d.shoot.intervalMax)),
    },
    mutedLanes: Array.isArray(o.mutedLanes) ? [0, 1, 2, 3].map((i) => (o.mutedLanes as boolean[])[i] === true) : d.mutedLanes,
  };
  return { view, layoutChosen };
}

export const parseViewMuted = (json: string): boolean[] => parseView(json).view.mutedLanes;

// ── the document ──

/** The service's document as the frontend's `FlipDoc` (no nulls, layers in order). */
export function normalizeDoc(b: BoundDoc): FlipDoc {
  const layers = (["c", "b", "a"] as const).map((id, i) => {
    const l = b.layers?.find((x) => x.id === id) ?? b.layers?.[i];
    return { id, name: l?.name || (id === "a" ? "Top" : id === "b" ? "Middle" : "Bottom"), hidden: !!l?.hidden, locked: !!l?.locked };
  });
  return {
    version: b.version || DOC_VERSION,
    width: b.width,
    height: b.height,
    fps: b.fps,
    loop: b.loop,
    paper: b.paper,
    inks: [...b.inks],
    shown: b.shown === 16 ? 16 : 8,
    layers,
    frames: (b.frames ?? []).map((f) => ({
      id: f.id,
      hold: f.hold || 1,
      ...(f.paper ? { paper: f.paper } : {}),
      ...(f.photo ? { photo: f.photo } : {}),
      ...(f.guide ? { guide: f.guide } : {}),
      inked: (f.inked ?? []).filter((x): x is LayerId => x === "a" || x === "b" || x === "c"),
      rev: f.rev || 0,
    })),
    sounds: (b.sounds ?? []).map((s) => ({ ...s, kind: s.kind as "kit" | "recorded" | "imported" })),
    cues: [...(b.cues ?? [])],
    music: b.music ?? null,
    cover: b.cover,
    view: b.view,
  };
}

export const holdsOf = (doc: FlipDoc): number[] => doc.frames.map((f) => f.hold);
export const lengthMs = (doc: Pick<FlipDoc, "frames" | "fps">): number => totalMs(doc.frames.map((f) => f.hold), doc.fps);

/** "48 frames · 6.0 s". */
export function summaryLine(frames: number, ms: number | null): string {
  const n = `${frames} frame${frames === 1 ? "" : "s"}`;
  return ms === null ? n : `${n} · ${(ms / 1000).toFixed(1)} s`;
}

export function layerName(doc: FlipDoc, id: LayerId): string {
  return doc.layers.find((l) => l.id === id)?.name ?? id;
}

// ── frame operations (pure; ink copies are the caller's job via `copies`) ──

export interface FrameRange {
  from: number;
  to: number;
}
export interface Copy {
  from: string;
  to: string;
}
export interface FrameResult {
  frames: FlipFrame[];
  /** Index to make current. */
  current: number;
  copies: Copy[];
}

export const rangeOf = (a: number, b: number): FrameRange => ({ from: Math.min(a, b), to: Math.max(a, b) });

export function newFrameAfter(frames: readonly FlipFrame[], at: number, id = newId()): FrameResult {
  const out = [...frames];
  out.splice(at + 1, 0, { id, hold: 1, inked: [], rev: 0 });
  return { frames: out, current: at + 1, copies: [] };
}

/** A new frame that starts as a copy of frame `at` (`layers`: which ink layers carry over). */
export function copyFrameAfter(frames: readonly FlipFrame[], at: number, layers: readonly LayerId[], id = newId()): FrameResult {
  const src = frames[at];
  if (!src) return newFrameAfter(frames, at, id);
  const out = [...frames];
  const copy: FlipFrame = { id, hold: src.hold, ...(src.paper ? { paper: src.paper } : {}), inked: src.inked.filter((l) => layers.includes(l)), rev: 0 };
  out.splice(at + 1, 0, copy);
  return { frames: out, current: at + 1, copies: [{ from: src.id, to: id }] };
}

/** Copies of frames[from..to] placed after `after` (reversed order when `reverse`). */
export function copyRangeAfter(frames: readonly FlipFrame[], r: FrameRange, after: number, reverse = false): FrameResult {
  const src = frames.slice(r.from, r.to + 1);
  if (reverse) src.reverse();
  const copies: Copy[] = [];
  const made = src.map((f) => {
    const id = newId();
    copies.push({ from: f.id, to: id });
    const { photo, guide, paper, hold, inked } = f;
    return { id, hold, ...(paper ? { paper } : {}), ...(photo ? { photo } : {}), ...(guide ? { guide } : {}), inked: [...inked], rev: 0 } as FlipFrame;
  });
  const out = [...frames];
  out.splice(after + 1, 0, ...made);
  return { frames: out, current: after + 1, copies };
}

export const duplicateRange = (frames: readonly FlipFrame[], r: FrameRange): FrameResult => copyRangeAfter(frames, r, r.to);
export const pingPongRange = (frames: readonly FlipFrame[], r: FrameRange): FrameResult => copyRangeAfter(frames, r, r.to, true);

/** Removes frames[from..to]; a flipbook always keeps at least one frame (null = refused). */
export function deleteRange(frames: readonly FlipFrame[], r: FrameRange): FrameResult | null {
  const n = r.to - r.from + 1;
  if (n >= frames.length) return null;
  const out = [...frames];
  out.splice(r.from, n);
  return { frames: out, current: Math.min(r.from, out.length - 1), copies: [] };
}

/** Moves frames[from..to] so the first lands at index `toIndex` of the remaining frames. */
export function moveRange(frames: readonly FlipFrame[], r: FrameRange, toIndex: number): FrameResult {
  const out = [...frames];
  const moved = out.splice(r.from, r.to - r.from + 1);
  const at = Math.max(0, Math.min(out.length, toIndex));
  out.splice(at, 0, ...moved);
  return { frames: out, current: at, copies: [] };
}

export function reverseRange(frames: readonly FlipFrame[], r: FrameRange): FrameResult {
  const out = [...frames];
  const part = out.slice(r.from, r.to + 1).reverse();
  out.splice(r.from, part.length, ...part);
  return { frames: out, current: r.from, copies: [] };
}

export function setHolds(frames: readonly FlipFrame[], r: FrameRange, hold: number): FlipFrame[] {
  const h = Math.max(1, Math.min(60, Math.round(hold)));
  return frames.map((f, i) => (i >= r.from && i <= r.to ? { ...f, hold: h } : f));
}

export const canAddFrames = (frames: readonly unknown[], n = 1): boolean => frames.length + n <= MAX_FRAMES;

/** Marks a layer of a frame as having ink and bumps its revision (thumbnail and cache key). */
export function touchFrame(frames: readonly FlipFrame[], frameId: string, layer: LayerId): FlipFrame[] {
  return frames.map((f) => (f.id === frameId ? { ...f, inked: f.inked.includes(layer) ? f.inked : [...f.inked, layer], rev: f.rev + 1 } : f));
}

// ── layout and zoom ──

export type Layout = FlipView["layout"];

/** Side by side when the area is at least 1.3:1, else stacked. */
export function autoLayout(w: number, h: number): "side" | "stacked" {
  return h > 0 && w / h >= 1.3 ? "side" : "stacked";
}

export const ZOOM_STEPS = [1, 2, 3, 4, 6, 8, 12, 16] as const;
export type Zoom = "fit" | (typeof ZOOM_STEPS)[number];

/** Fit: the largest whole-pixel zoom that fits, else the largest fraction that fits. */
export function fitZoom(areaW: number, areaH: number, w: number, h: number): number {
  if (areaW <= 0 || areaH <= 0 || w <= 0 || h <= 0) return 1;
  const r = Math.min(areaW / w, areaH / h);
  return r >= 1 ? Math.floor(r) : r;
}

export function resolveZoom(z: Zoom, areaW: number, areaH: number, w: number, h: number): number {
  return z === "fit" ? fitZoom(areaW, areaH, w, h) : z;
}

/** The next zoom step up or down from `z` (Fit counts as the step it resolves to). */
export function stepZoom(z: Zoom, dir: 1 | -1, fit: number): Zoom {
  const cur = z === "fit" ? fit : z;
  if (dir > 0) return ZOOM_STEPS.find((s) => s > cur) ?? 16;
  const lower = [...ZOOM_STEPS].reverse().find((s) => s < cur);
  return lower ?? 1;
}

/** Snaps an angle to 15° steps (the line tool with Shift). */
export function snapLine(from: { x: number; y: number }, to: { x: number; y: number }): { x: number; y: number } {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return to;
  const step = Math.PI / 12;
  const a = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: Math.round(from.x + Math.cos(a) * len), y: Math.round(from.y + Math.sin(a) * len) };
}
