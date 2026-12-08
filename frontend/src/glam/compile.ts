/**
 * compileGlam (SPEC §5.2): a look at an Amount, with a photo's faces, → editor effects (glam passes in compile
 * order plus the colour look's gradelook posts). Pure and deterministic.
 *
 * Face geometry is baked into each pass's `layer` payload (DECISIONS: Phase 25 Wave 0): glamshape gets the
 * original points and the warps, every later pass the points moved by the same warps (`forwardPoints`). The Amount
 * is applied to the look here, so every pass gets `amount: 1`.
 */
import { builtInLook as gradeBuiltIn } from "@/grade/builtins";
import { compileRecipe } from "@/grade/compile";
import type { EditPost } from "@/viz/edit/types";
import { MAX_STORED_EFFECTS } from "@/viz/edit/schema";
import { applyAmount } from "./amount";
import { EYE_OUTER_LEFT, EYE_OUTER_RIGHT, IRIS_LEFT, IRIS_RIGHT, interEye, pointsBox, poseAngles, xyOf } from "./face/geom";
import { buildWarps, forwardPoints } from "./face/warp";
import { encodeF32, payloadString } from "./payload";
import { moodsOn } from "./track/moods";
import {
  MAX_FACES,
  PAYLOAD_VERSION,
  type EyesPayload,
  type Face,
  type FaceData,
  type FacePick,
  type FramePayload,
  type FxItem,
  type FxPayload,
  type GlamLook,
  type GlamPass,
  type HairPayload,
  type MakeupPayload,
  type PaintPayload,
  type PassFace,
  type PayloadBase,
  type ShapeLayer,
  type ShapePayload,
  type SkinPayload,
  type StickerItem,
  type StickersPayload,
  type Warp,
} from "./types";

export interface CompileOptions {
  /** Seeds per-face randomness (the look's own seeds add to it). */
  seed: number;
  /** Which faces get the face layers. */
  pick: FacePick;
  /** A frame's {date} ("2026-12-07"); "" leaves it empty. */
  date: string;
  /** The clip carries a parts map (EditFiles image `g:<clip id>`). */
  hasParts: boolean;
}

export interface CompiledGlam {
  posts: EditPost[];
  /** Layers left out because the photo lacks what they need ("No face found — face layers are off"). */
  dropped: string[];
}

/** The colour look gets at most this many posts (a full look is 9 glam passes + these, ≤ MAX_STORED_EFFECTS). */
const COLOR_POSTS = 4;
/** The most a pass's `layer` string may hold (viz/edit/schema.ts parsePosts). */
const MAX_LAYER_CHARS = 64 * 1024;

const r5 = (x: number) => Math.round(x * 1e5) / 1e5;
const r3 = (x: number) => Math.round(x * 1e3) / 1e3;

function pickIndices(pick: FacePick, n: number): number[] {
  if (n === 0) return [];
  if (pick.mode === "largest") return [0];
  if (pick.mode === "picked") return [...new Set(pick.ids)].filter((i) => Number.isInteger(i) && i >= 0 && i < n).sort((a, b) => a - b);
  return Array.from({ length: n }, (_, i) => i);
}

function shapeActive(look: GlamLook): boolean {
  const s = look.shape;
  if (s) {
    for (const [k, v] of Object.entries(s)) {
      if (k === "mirror" ? v !== "off" && v !== undefined : typeof v === "number" && v !== 0) return true;
    }
  }
  return (look.makeup?.brows?.lift ?? 0) !== 0;
}

function skinActive(look: GlamLook): boolean {
  return !!look.skin || !!look.makeup?.contour || !!look.makeup?.highlight;
}

function makeupBody(look: GlamLook): MakeupPayload["makeup"] | null {
  const m = look.makeup;
  if (!m) return null;
  const out: MakeupPayload["makeup"] = {};
  if (m.lips) out.lips = m.lips;
  if (m.blush) out.blush = m.blush;
  if (m.shadow) out.shadow = m.shadow;
  if (m.liner) out.liner = m.liner;
  if (m.lashes) out.lashes = m.lashes;
  if (m.brows && (m.brows.fill > 0 || m.brows.color)) out.brows = m.brows;
  return Object.keys(out).length ? out : null;
}

const FACE_FREE_EMITTERS: ReadonlySet<string> = new Set(["screen", "highlights"]);

function withSeed<T extends { seed?: number }>(item: T, base: number): T {
  return { ...item, seed: ((item.seed ?? 0) + base) >>> 0 };
}

function eyePoints(xy: Float32Array): [number, number, number, number] {
  const [a, b] = xy.length >= (IRIS_LEFT + 1) * 2 ? [IRIS_RIGHT, IRIS_LEFT] : [EYE_OUTER_RIGHT, EYE_OUTER_LEFT];
  return [xy[a * 2] as number, xy[a * 2 + 1] as number, xy[b * 2] as number, xy[b * 2 + 1] as number];
}

/** The midline of a face as a point and a unit normal across it, in isotropic units (x × aspect). */
function midline(xy: Float32Array, aspect: number): { p: [number, number]; n: [number, number] } {
  const [rx, ry, lx, ly] = eyePoints(xy);
  const dx = (lx - rx) * aspect;
  const dy = ly - ry;
  const len = Math.hypot(dx, dy) || 1;
  return { p: [r5(((rx + lx) / 2) * aspect), r5((ry + ly) / 2)], n: [r5(dx / len), r5(dy / len)] };
}

function passFace(n: number, face: Face, pts: Float32Array, aspect: number): PassFace {
  const { yaw, pitch, roll } = poseAngles(face.pose);
  return {
    n,
    pts: encodeF32(pts),
    pose: Array.from(face.pose, r5),
    box: pointsBox(pts, 2).map(r5) as [number, number, number, number],
    yaw: r3(yaw),
    pitch: r3(pitch),
    roll: r3(roll),
    ipd: r5(interEye(pts, 2, aspect)),
  };
}

function roundWarp(w: Warp): Warp {
  return { kind: w.kind, c: [r5(w.c[0]), r5(w.c[1])], r: r5(w.r), d: [r5(w.d[0]), r5(w.d[1])], s: r5(w.s), ph: r5(w.ph), wob: r5(w.wob) };
}

export function compileGlam(look: GlamLook, amount: number, faces: FaceData | null, opts: CompileOptions): CompiledGlam {
  if (!(amount > 0)) return { posts: [], dropped: [] };
  const L = applyAmount(look, amount);
  const dropped = new Set<string>();

  const found = faces ? faces.faces.slice(0, MAX_FACES) : [];
  const picked = pickIndices(opts.pick, found.length);
  const hasFaces = picked.length > 0;
  const aspect = faces && faces.h > 0 && faces.w > 0 ? faces.w / faces.h : 1;

  const wantShape = shapeActive(L);
  const wantSkin = skinActive(L);
  const wantHair = !!L.hair;
  const makeup = makeupBody(L);
  const wantEyes = !!L.eyes && (!!L.eyes.iris || L.eyes.sparkle > 0 || L.eyes.brighten > 0);
  const wantPaint = !!L.paint?.length;
  const lookFx = L.fx ?? [];
  const reactions = L.reactions ?? [];
  const faceFx = lookFx.some((f) => !FACE_FREE_EMITTERS.has(f.emit));

  // What the photo lacks.
  if (!hasFaces) {
    if (wantShape) dropped.add("reshaping");
    if (wantSkin) dropped.add("skin");
    if (wantHair) dropped.add("hair");
    if (makeup) dropped.add("makeup");
    if (wantEyes) dropped.add("eyes");
    if (wantPaint) dropped.add("face paint");
    if (L.stickers?.length) dropped.add("stickers");
    if (reactions.length) dropped.add("reactions");
    if (faceFx) dropped.add("face effects");
  } else if (!opts.hasParts) {
    if (wantSkin) dropped.add("skin");
    if (wantHair) dropped.add("hair");
  }
  const parts = opts.hasParts;

  // Faces, as the passes see them.
  const moods = picked.map((i) => moodsOn(found[i] as Face));
  const origFaces: PassFace[] = [];
  const warpedFaces: PassFace[] = [];
  const warps: Warp[][] = [];
  const mirror: ShapePayload["mirror"] = [];
  picked.forEach((fi) => {
    const f = found[fi] as Face;
    const xy = xyOf(f.pts);
    let w: Warp[] = [];
    let moved = xy;
    if (wantShape) {
      w = buildWarps(f, (L.shape ?? {}) as ShapeLayer, aspect, L.makeup?.brows?.lift ?? 0);
      moved = forwardPoints(xy, w, aspect, 0);
    }
    warps.push(w.map(roundWarp));
    origFaces.push(passFace(fi, f, xy, aspect));
    warpedFaces.push(passFace(fi, f, moved, aspect));
    const side = L.shape?.mirror;
    mirror.push(side === "left" || side === "right" ? { ...midline(xy, aspect), keep: side } : null);
  });

  const posts: EditPost[] = [];
  const add = (pass: GlamPass, label: string, payload: PayloadBase) => {
    const layer = payloadString(payload);
    if (layer.length > MAX_LAYER_CHARS) {
      dropped.add(label);
      return;
    }
    posts.push({ id: `glam-${pass.slice(4)}`, type: pass, enabled: true, params: { layer, amount: 1, rate: 1 } });
  };
  const base = (faces: PassFace[]): PayloadBase => ({ v: PAYLOAD_VERSION, aspect: r5(aspect), faces });

  // 1. shape
  if (hasFaces && wantShape) {
    const p: ShapePayload = { ...base(origFaces), warps, mirror };
    add("glamshape", "reshaping", p);
  }
  // 2. skin (+ contour, highlight)
  if (hasFaces && parts && wantSkin) {
    const p: SkinPayload = {
      ...base(warpedFaces),
      skin: L.skin ?? null,
      contour: L.makeup?.contour?.amount ?? 0,
      highlight: L.makeup?.highlight ?? null,
    };
    add("glamskin", "skin", p);
  }
  // 3. hair
  if (hasFaces && parts && L.hair) {
    const p: HairPayload = { ...base(warpedFaces), hair: L.hair };
    add("glamhair", "hair", p);
  }
  // 4. makeup
  if (hasFaces && makeup) {
    const p: MakeupPayload = { ...base(warpedFaces), makeup };
    add("glammakeup", "makeup", p);
  }
  // 5. eyes
  if (hasFaces && wantEyes && L.eyes) {
    const p: EyesPayload = { ...base(warpedFaces), eyes: L.eyes, closed: moods.map((m) => m.has("eyes-closed")) };
    add("glameyes", "eyes", p);
  }
  // 6. paint
  if (hasFaces && wantPaint && L.paint) {
    const p: PaintPayload = { ...base(warpedFaces), paint: L.paint.map((x) => withSeed(x, opts.seed)) };
    add("glampaint", "face paint", p);
  }
  // 7. colour (the Color Grader's posts)
  if (L.color) {
    const recipe = L.color.recipe ?? (L.color.look ? gradeBuiltIn(L.color.look)?.recipe : undefined);
    if (recipe) posts.push(...compileRecipe(recipe, L.color.wild, { depth: false, subject: false, people: false }, COLOR_POSTS).slice(0, COLOR_POSTS));
  }
  // 8. stickers (the look's on every picked face, reaction stickers on faces whose mood is on)
  if (hasFaces) {
    const entries: StickersPayload["stickers"] = [];
    picked.forEach((_, pi) => {
      const seen = new Set<string>();
      const push = (item: StickerItem) => {
        const key = JSON.stringify(item);
        if (seen.has(key)) return;
        seen.add(key);
        entries.push({ face: pi, item });
      };
      for (const s of L.stickers ?? []) push(s);
      for (const r of reactions) if (r.sticker && (moods[pi] as Set<string>).has(r.when)) push(r.sticker);
    });
    if (entries.length) {
      const p: StickersPayload = { ...base(warpedFaces), stickers: entries };
      add("glamstickers", "stickers", p);
    }
  }
  // 9. fx (screen and highlight items once; face emitters per face; reaction fx per face)
  {
    const entries: FxPayload["fx"] = [];
    for (const f of lookFx) {
      const item = withSeed(f, opts.seed);
      if (FACE_FREE_EMITTERS.has(f.emit)) entries.push({ face: -1, item });
      else picked.forEach((_, pi) => entries.push({ face: pi, item }));
    }
    picked.forEach((_, pi) => {
      const seen = new Set<string>();
      for (const r of reactions) {
        if (!r.fx || !(moods[pi] as Set<string>).has(r.when)) continue;
        const item: FxItem = withSeed(r.fx, opts.seed);
        const key = JSON.stringify(item);
        if (seen.has(key)) continue;
        seen.add(key);
        entries.push({ face: pi, item });
      }
    });
    if (entries.length) {
      const p: FxPayload = { ...base(warpedFaces), fx: entries };
      add("glamfx", "effects", p);
    }
  }
  // 10. frame
  if (L.frame) {
    const p: FramePayload = { ...base([]), frame: L.frame, text: (L.frame.text ?? "").split("{date}").join(opts.date) };
    add("glamframe", "frame", p);
  }

  return { posts: posts.slice(0, MAX_STORED_EFFECTS), dropped: [...dropped] };
}
