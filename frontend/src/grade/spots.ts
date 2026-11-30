/**
 * Selective Color (docs/specs/selective-color.md): up to three selections ("spots") per picture, each with its own
 * treatment on top of the look. Go (modules/grade/spots.go) owns the geometry: it makes the object masks, the colour
 * pieces and the RGB spot map (R, G, B = selections 0..2). This file owns the shapes, their normalisation and
 * `compileGrade`, which wraps a compiled look with the selections' passes:
 *
 *   [stash "spots"]  look…  [restore colour]  [restore pixels]  [gradelook: each selection's balance/hsl rows]
 *
 * The restores bring back the original (the stashed picture before the look) where a selection keeps it: "color"
 * keeps the look's light and shade with the original colour, "shot" the original pixels. Engine-level: never
 * imports a tool.
 */
import { compileRecipe, MAX_POSTS } from "./compile";
import { type GradeTable, type TableOp } from "./pack";
import type { GradeAuxState, GradeRecipe } from "./types";
import type { EditPost } from "@/viz/edit/types";

export const SPOTS_VERSION = 1;
export const MAX_SPOTS = 3;
export const MAX_PIECES = 64;
export const MAX_POINTS = 16;
export const MAX_SPOT_NAME = 40;

export type SpotKeep = "" | "color" | "shot";

export interface SpotPoint {
  /** 0..1 of the upright picture, y down. */
  x: number;
  y: number;
  pos: boolean;
}

export interface SpotPiece {
  id: string;
  kind: "object" | "color";
  minus: boolean;
  // object
  points: SpotPoint[];
  /** Set by Go: the mask PNG ("" = not made yet) and the crop it covers (x, y, w, h; 0..1). */
  mask: string;
  crop: number[];
  // color
  x: number;
  y: number;
  /** The colour (Go samples it at x, y when empty). */
  hex: string;
  tol: number;
  connected: boolean;
}

export interface SpotLimit {
  on: boolean;
  tol: number;
  /** The colour kept ("" = the colour Go finds inside the selection: `auto`). */
  hex: string;
  /** Set by Go: the colour it found when `hex` is empty. */
  auto: string;
}

export interface Spot {
  id: string;
  name: string;
  on: boolean;
  keep: SpotKeep;
  pop: number;
  bright: number;
  warm: number;
  hue: number;
  soft: number;
  limit: SpotLimit;
  pieces: SpotPiece[];
}

export interface SpotSet {
  v: number;
  spots: Spot[];
  /** Set by Go: the spot map PNG ("" = none yet), one grey overlay PNG per selection, the map size. */
  map: string;
  overlays: string[];
  w: number;
  h: number;
}

const clamp = (v: unknown, lo: number, hi: number, d: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const ID_RE = /^[A-Za-z0-9_-]{6}$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export const emptySpots = (): SpotSet => ({ v: SPOTS_VERSION, spots: [], map: "", overlays: [], w: 0, h: 0 });

export function newSpot(id: string, name: string): Spot {
  return { id, name, on: true, keep: "color", pop: 0.4, bright: 0, warm: 0, hue: 0, soft: 0.15, limit: { on: false, tol: 0.3, hex: "", auto: "" }, pieces: [] };
}

export function objectPiece(id: string, points: SpotPoint[], minus = false): SpotPiece {
  return { id, kind: "object", minus, points, mask: "", crop: [], x: 0, y: 0, hex: "", tol: 0, connected: false };
}

export function colorPiece(id: string, x: number, y: number, tol: number, connected: boolean, minus = false, hex = ""): SpotPiece {
  return { id, kind: "color", minus, points: [], mask: "", crop: [], x, y, hex, tol, connected };
}

function normPiece(raw: unknown): SpotPiece | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const id = str(p.id);
  if (!ID_RE.test(id)) return null;
  const kind = p.kind === "color" ? "color" : p.kind === "object" ? "object" : null;
  if (!kind) return null;
  const points = (Array.isArray(p.points) ? p.points : [])
    .slice(0, MAX_POINTS)
    .filter((q): q is Record<string, unknown> => !!q && typeof q === "object")
    .map((q) => ({ x: clamp(q.x, 0, 1, 0.5), y: clamp(q.y, 0, 1, 0.5), pos: q.pos !== false }));
  const crop = Array.isArray(p.crop) && p.crop.length === 4 ? p.crop.map((v) => clamp(v, 0, 1, 0)) : [];
  const hex = str(p.hex);
  return {
    id,
    kind,
    minus: p.minus === true,
    points: kind === "object" ? points : [],
    mask: kind === "object" ? str(p.mask) : "",
    crop: kind === "object" ? crop : [],
    x: clamp(p.x, 0, 1, 0.5),
    y: clamp(p.y, 0, 1, 0.5),
    hex: HEX_RE.test(hex) ? hex.toLowerCase() : "",
    tol: clamp(p.tol, 0, 1, 0.25),
    connected: p.connected === true,
  };
}

function normSpot(raw: unknown): Spot | null {
  if (!raw || typeof raw !== "object") return null;
  const s = raw as Record<string, unknown>;
  const id = str(s.id);
  if (!ID_RE.test(id)) return null;
  const keep: SpotKeep = s.keep === "color" || s.keep === "shot" ? s.keep : "";
  const lim = (s.limit && typeof s.limit === "object" ? s.limit : {}) as Record<string, unknown>;
  const lhex = str(lim.hex);
  const lauto = str(lim.auto);
  const pieces: SpotPiece[] = [];
  const seen = new Set<string>();
  for (const r of Array.isArray(s.pieces) ? s.pieces : []) {
    const p = normPiece(r);
    if (p && !seen.has(p.id) && pieces.length < MAX_PIECES) {
      seen.add(p.id);
      pieces.push(p);
    }
  }
  return {
    id,
    name: [...str(s.name).trim()].slice(0, MAX_SPOT_NAME).join("") || "Selection",
    on: s.on !== false,
    keep,
    pop: clamp(s.pop, 0, 1, 0),
    bright: clamp(s.bright, -1, 1, 0),
    warm: clamp(s.warm, -1, 1, 0),
    hue: clamp(s.hue, -180, 180, 0),
    soft: clamp(s.soft, 0, 1, 0.15),
    limit: { on: lim.on === true, tol: clamp(lim.tol, 0, 1, 0.3), hex: HEX_RE.test(lhex) ? lhex.toLowerCase() : "", auto: HEX_RE.test(lauto) ? lauto.toLowerCase() : "" },
    pieces,
  };
}

/** A spot set from anything (JSON from Go, a plan, the store); unreadable parts are dropped. */
export function normalizeSpots(raw: unknown): SpotSet {
  if (!raw || typeof raw !== "object") return emptySpots();
  const r = raw as Record<string, unknown>;
  const spots: Spot[] = [];
  const seen = new Set<string>();
  for (const x of Array.isArray(r.spots) ? r.spots : []) {
    const s = normSpot(x);
    if (s && !seen.has(s.id) && spots.length < MAX_SPOTS) {
      seen.add(s.id);
      spots.push(s);
    }
  }
  const overlays = (Array.isArray(r.overlays) ? r.overlays : []).slice(0, MAX_SPOTS).map((o) => str(o));
  return { v: SPOTS_VERSION, spots, map: str(r.map), overlays, w: clamp(r.w, 0, 1 << 16, 0), h: clamp(r.h, 0, 1 << 16, 0) };
}

/** Parses a plan's spotsJson ("" or unreadable = no selections). */
export function parseSpots(json: string | undefined | null): SpotSet {
  if (!json) return emptySpots();
  try {
    return normalizeSpots(JSON.parse(json) as unknown);
  } catch {
    return emptySpots();
  }
}

/** Whether a selection draws anything (it is on, has pieces and changes something). */
export function spotActive(s: Spot): boolean {
  return s.on && s.pieces.some((p) => !p.minus) && (s.keep !== "" || s.pop > 0.001 || Math.abs(s.bright) > 0.001 || Math.abs(s.warm) > 0.001 || Math.abs(s.hue) > 0.05);
}

/** The geometry of a set (what Go's map depends on), to know when the map must be made again. */
export function spotsGeometry(set: SpotSet): string {
  return JSON.stringify(
    set.spots.map((s) => [s.id, s.soft, s.limit.on, s.limit.tol, s.limit.hex, s.pieces.map((p) => [p.id, p.kind, p.minus, p.points, p.x, p.y, p.hex, p.tol, p.connected])]),
  );
}

const post = (id: string, params: EditPost["params"]): EditPost => ({ id, type: "gradelook", enabled: true, params });
const STASH = "spots";

/** The rows of one selection's treatment (pop, brightness, warmth: balance; hue: hsl), on its own slot. */
function treatmentRows(s: Spot, slot: number): TableOp[] {
  const region = { kind: "spot" as const, slots: 1 << slot };
  const rows: TableOp[] = [];
  if (s.pop > 0.001 || Math.abs(s.bright) > 0.001 || Math.abs(s.warm) > 0.001) {
    rows.push({ kind: "balance", amount: 1, region, params: { saturation: 1 + 1.5 * s.pop, vibrance: 0.6 * s.pop, exposure: s.bright, temp: 0.6 * s.warm } });
  }
  if (Math.abs(s.hue) > 0.05) rows.push({ kind: "hsl", amount: 1, region, params: { hue: new Array<number>(6).fill(s.hue) } });
  return rows;
}

/** The selections' passes around a look: `before` goes first, `after` last. Empty without a map. */
export function spotPosts(set: SpotSet | null, hasMap: boolean): { before: EditPost[]; after: EditPost[] } {
  const none = { before: [], after: [] };
  if (!set || !hasMap) return none;
  const active = set.spots.map((s, slot) => ({ s, slot })).filter((x) => x.slot < MAX_SPOTS && spotActive(x.s));
  if (active.length === 0) return none;
  const bits = (keep: SpotKeep) => active.filter((x) => x.s.keep === keep).reduce((b, x) => b | (1 << x.slot), 0);
  const after: EditPost[] = [];
  for (const [keep, mode] of [["color", "color"], ["shot", "pixels"]] as const) {
    const slots = bits(keep);
    if (slots === 0) continue;
    const table: GradeTable = { ops: [{ kind: "gate", amount: 1, region: { kind: "spot", slots, invert: true }, params: {} }] };
    after.push(post(`spots-${keep}`, { table: JSON.stringify(table), restore: STASH, restoreMode: mode }));
  }
  const rows = active.flatMap((x) => treatmentRows(x.s, x.slot)).slice(0, 16);
  if (rows.length > 0) after.push(post("spots-look", { table: JSON.stringify({ ops: rows } satisfies GradeTable) }));
  const before = after.some((p) => p.params.restore) ? [post("spots-stash", { stash: STASH })] : [];
  return { before, after };
}

/**
 * A look plus the picture's selections, as the clip's effects. Without selections (or without their map) it is
 * exactly `compileRecipe`. The look gets the posts the selections leave (a clip holds MAX_POSTS).
 */
export function compileGrade(recipe: GradeRecipe, wild: number, aux: GradeAuxState, spots: SpotSet | null, hasMap: boolean): EditPost[] {
  const { before, after } = spotPosts(spots, hasMap);
  if (before.length + after.length === 0) return compileRecipe(recipe, wild, aux);
  return [...before, ...compileRecipe(recipe, wild, aux, MAX_POSTS - before.length - after.length), ...after];
}
