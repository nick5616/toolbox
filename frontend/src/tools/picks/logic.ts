/**
 * Pure logic of Picks (Phase 23 SPEC §1.3, §4.4): state transitions, the
 * counter, bursts and setups as the loupe walks them, the narrow tournament
 * (mirrors modules/picks/narrow.go), suggestions and merging the server's
 * analysis into a local document. No React, no services.
 */
import { PickState, type PicksDoc, type PicksFunnel, type PicksFunnelEvent, type PicksGroup, type PicksItem, type PicksLabel, type PicksRound } from "@/lib/api";
import { normalizeElim, type Elim } from "./elim";
import { normalizeRank, type Rank } from "./rank";

export const MODULE_ID = "picks";
export const MAX_NOTE = 500;
export const DEFAULT_TARGET = 20;

/** A picture with the nullable wire fields filled in. */
export type Item = Omit<PicksItem, "faces" | "labels"> & {
  faces: FaceRect[];
  /** Label ids on the picture ("fav" = Favorite, else a Doc.labels id); absent = none (labels.ts). */
  labels?: string[];
};
/** A label the user made (labels.ts; "fav" is built in and never listed). */
export type Label = PicksLabel;
/** A group (setup or burst) with its items never null. */
export type Group = Omit<PicksGroup, "items"> & { items: number[] };
/** A document whose lists are never null (`normalizeDoc`); `toWire` goes back. */
/** The Rounds funnel with its lists never null (SPEC Phase 27 §3.1; rounds.ts replays it). */
export type Funnel = Omit<PicksFunnel, "events" | "visited2" | "visited3" | "cap3"> & { events: PicksFunnelEvent[]; visited2: number[]; visited3: number[] };
export type Doc = Omit<PicksDoc, "items" | "setups" | "bursts" | "rounds" | "signals" | "rank" | "known" | "elim" | "order" | "labels" | "funnel"> & {
  /** The Rounds funnel (null or absent = never started). */
  funnel?: Funnel | null;
  /** "Your order": every picture, best first, as the user arranged it (absent or empty = not arranged yet; order.ts). */
  order?: number[];
  /** The session's own labels (labels.ts). */
  labels?: Label[];
  /** The latest elimination (null or absent = never started). */
  elim?: Elim | null;
  /** The "This or this?" ranking (null or absent = not started). */
  rank?: Rank | null;
  /** Orders earlier sessions' rankings settled about these pictures (best first); a new ranking starts from them. */
  known?: number[][];
  items: Item[];
  setups: Group[];
  bursts: Group[];
  rounds: PicksRound[];
  signals: string[];
};

export const PICKED = PickState.StatePicked;
export const NONE = PickState.StateNone;
export const REJECTED = PickState.StateRejected;
export const NOT_THIS = PickState.StateNotThis;
export const SUGGESTED = PickState.StateSuggested;

export interface FaceRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---- document helpers ----

/** A copy of the document with `patch` applied to item `i` (the same object when nothing changes). */
export function withItem(doc: Doc, i: number, patch: Partial<Item>): Doc {
  const it = doc.items[i];
  if (!it) return doc;
  const cur = it as unknown as Record<string, unknown>;
  const p = patch as Record<string, unknown>;
  if (Object.keys(p).every((k) => cur[k] === p[k])) return doc;
  const items = doc.items.slice();
  items[i] = { ...it, ...patch };
  return { ...doc, items };
}

/** How many pictures are picked. */
export function pickedCount(doc: Doc): number {
  let n = 0;
  for (const it of doc.items) if (it.state === PICKED) n++;
  return n;
}

export function suggestedCount(doc: Doc): number {
  let n = 0;
  for (const it of doc.items) if (it.state === SUGGESTED) n++;
  return n;
}

/** Indexes of the picked pictures, in session order. */
export function pickedIndexes(doc: Doc): number[] {
  const out: number[] = [];
  doc.items.forEach((it, i) => {
    if (it.state === PICKED) out.push(i);
  });
  return out;
}

export interface CounterInfo {
  picked: number;
  target: number;
  label: string;
  /** "narrow" when over, "suggest" when under, "" when exactly there. */
  action: "narrow" | "suggest" | "";
}

export function counter(doc: Doc): CounterInfo {
  const picked = pickedCount(doc);
  const target = doc.target;
  return { picked, target, label: `${picked} / ${target} picked`, action: picked > target ? "narrow" : picked < target ? "suggest" : "" };
}

export function clampIndex(doc: Doc, i: number): number {
  return Math.max(0, Math.min(doc.items.length - 1, i));
}

// ---- marks ----

/** Sets one picture's state. Picking or rejecting a suggestion decides it; "none" dismisses it. */
export function mark(doc: Doc, i: number, state: PickState): Doc {
  return withItem(doc, i, { state });
}

export function setStars(doc: Doc, i: number, stars: number): Doc {
  return withItem(doc, i, { stars: Math.max(0, Math.min(5, Math.round(stars))) });
}

export function setItemNote(doc: Doc, i: number, note: string): Doc {
  return withItem(doc, i, { note: note.slice(0, MAX_NOTE) });
}

export function setSessionNote(doc: Doc, note: string): Doc {
  return note === doc.note ? doc : { ...doc, note: note.slice(0, MAX_NOTE) };
}

/**
 * Picking one picture of a compare: it is picked and the others in the
 * compare become "not this one" (rejected pictures stay rejected). Undo with U on each.
 */
export function compareChoose(doc: Doc, members: readonly number[], winner: number): Doc {
  let next = mark(doc, winner, PICKED);
  for (const m of members) {
    if (m === winner) continue;
    const it = next.items[m];
    if (it && it.state !== REJECTED) next = mark(next, m, NOT_THIS);
  }
  return next;
}

/** Every suggestion becomes a pick. */
export function acceptAllSuggestions(doc: Doc): Doc {
  if (suggestedCount(doc) === 0) return doc;
  return { ...doc, items: doc.items.map((it) => (it.state === SUGGESTED ? { ...it, state: PICKED } : it)) };
}

export function clearSuggestions(doc: Doc): Doc {
  if (suggestedCount(doc) === 0) return doc;
  return { ...doc, items: doc.items.map((it) => (it.state === SUGGESTED ? { ...it, state: NONE } : it)) };
}

/**
 * Takes the server's suggestions into the local document: only pictures the
 * user hasn't decided (state none) become suggested; picks and rejects stand.
 */
export function applySuggestions(local: Doc, server: Doc): Doc {
  let changed = false;
  const items = local.items.map((it, i) => {
    const s = server.items[i];
    if (it.state === NONE && s?.state === SUGGESTED && s.path === it.path) {
      changed = true;
      return { ...it, state: SUGGESTED };
    }
    return it;
  });
  return changed ? { ...local, items } : local;
}

// ---- the next picture to decide ----

/** Not picked, rejected or "not this one" yet (a suggestion still waits for P). */
export function isUndecided(it: Item | undefined): boolean {
  return !!it && (it.state === NONE || it.state === SUGGESTED);
}

/** How many pictures still wait for a decision. */
export function undecidedCount(doc: Doc): number {
  let n = 0;
  for (const it of doc.items) if (isUndecided(it)) n++;
  return n;
}

/**
 * The next undecided picture after `from` in shooting order, wrapping round to
 * the start; -1 when every other picture is decided.
 */
export function nextUndecided(doc: Doc, from: number): number {
  const n = doc.items.length;
  for (let k = 1; k < n; k++) {
    const j = (from + k) % n;
    if (isUndecided(doc.items[j])) return j;
  }
  return -1;
}

// ---- walking: bursts and setups ----

function burstKey(doc: Doc, i: number): string {
  const b = doc.items[i]?.burst ?? -1;
  return b >= 0 ? `b${b}` : `s${i}`;
}

/** The burst of picture `i` as item indexes in shooting order (just `i` before grouping). */
export function burstMembers(doc: Doc, i: number): number[] {
  const it = doc.items[i];
  if (!it) return [];
  const g = it.burst >= 0 ? doc.bursts.find((b) => b.id === it.burst) : undefined;
  if (g && g.items.length > 0) return g.items.slice();
  return [i];
}

function burstStart(doc: Doc, i: number): number {
  const key = burstKey(doc, i);
  let s = i;
  while (s > 0 && burstKey(doc, s - 1) === key) s--;
  return s;
}

/** First picture of the next burst, or `i` itself at the end. */
export function nextBurst(doc: Doc, i: number): number {
  const key = burstKey(doc, i);
  for (let j = i + 1; j < doc.items.length; j++) if (burstKey(doc, j) !== key) return j;
  return i;
}

/** First picture of the previous burst, or `i` itself at the start. */
export function prevBurst(doc: Doc, i: number): number {
  const s = burstStart(doc, i);
  if (s === 0) return i;
  return burstStart(doc, s - 1);
}

export interface SetupRow {
  /** Setup id; -1 for "not grouped yet". */
  id: number;
  name: string;
  items: number[];
  picked: number;
}

/** One row per setup; before grouping a single row with every picture. */
export function setupRows(doc: Doc): SetupRow[] {
  const count = (items: number[]) => items.reduce((n, i) => n + (doc.items[i]?.state === PICKED ? 1 : 0), 0);
  if (doc.setups.length === 0) {
    const all = doc.items.map((_, i) => i);
    return [{ id: -1, name: "All pictures", items: all, picked: count(all) }];
  }
  return doc.setups.map((s) => ({ id: s.id, name: s.name || `Setup ${s.id + 1}`, items: s.items, picked: count(s.items) }));
}

export function setupLabel(row: SetupRow): string {
  const n = row.items.length;
  return `${row.name} · ${n} ${n === 1 ? "picture" : "pictures"} · ${row.picked} picked`;
}

/** The pictures of the setup picture `i` belongs to (all of them before grouping). */
export function setupOf(doc: Doc, i: number): number[] {
  const s = doc.items[i]?.setup ?? -1;
  const g = s >= 0 ? doc.setups.find((x) => x.id === s) : undefined;
  return g ? g.items : doc.items.map((_, k) => k);
}

// ---- zoom ----

export interface View {
  zoom: number;
  /** The point of the picture (0..1) at the pane's centre. */
  cx: number;
  cy: number;
}

export const FIT: View = { zoom: 1, cx: 0.5, cy: 0.5 };
export const MAX_ZOOM = 8;

/** Zooms to the largest face (normalised boxes); without faces, the centre at 2x. */
export function faceView(it: Item | undefined): View {
  const faces = it?.faces ?? [];
  let best: FaceRect | undefined;
  for (const f of faces) if (!best || f.w * f.h > best.w * best.h) best = f;
  if (!best || best.w <= 0 || best.h <= 0) return { zoom: 2, cx: 0.5, cy: 0.5 };
  const zoom = Math.max(1.5, Math.min(MAX_ZOOM, 0.35 / Math.max(best.w, best.h)));
  return { zoom, cx: best.x + best.w / 2, cy: best.y + best.h / 2 };
}

export function clampView(v: View): View {
  const zoom = Math.max(1, Math.min(MAX_ZOOM, v.zoom));
  return { zoom, cx: Math.max(0, Math.min(1, v.cx)), cy: Math.max(0, Math.min(1, v.cy)) };
}

// ---- narrow (mirrors modules/picks/narrow.go) ----

export interface Pair {
  a: number;
  b: number;
  ok: boolean;
}

/**
 * The next narrow question: while more are picked than the target, the two
 * most similar picks: same burst, then same setup, then the nearest in
 * shooting order. `ok` is false when nothing is left to ask.
 */
export function nextPair(doc: Doc): Pair {
  const c = pickedIndexes(doc);
  if (c.length <= doc.target || c.length < 2) return { a: 0, b: 0, ok: false };
  let best: Pair = { a: 0, b: 0, ok: false };
  let bestRank = Infinity;
  let bestDist = Infinity;
  for (let x = 0; x < c.length; x++) {
    const i = c[x] as number;
    const it = doc.items[i] as Item;
    for (let y = x + 1; y < c.length; y++) {
      const j = c[y] as number;
      const jt = doc.items[j] as Item;
      const rank = it.burst >= 0 && it.burst === jt.burst ? 0 : it.setup >= 0 && it.setup === jt.setup ? 1 : 2;
      const dist = j - i;
      if (rank < bestRank || (rank === bestRank && dist < bestDist)) {
        best = { a: i, b: j, ok: true };
        bestRank = rank;
        bestDist = dist;
      }
    }
  }
  return best;
}

/** The loser of a round becomes "not this one"; the round is kept for Undo. */
export function choose(doc: Doc, a: number, b: number, winner: number, now: number): Doc {
  if (winner !== a && winner !== b) return doc;
  const loser = winner === a ? b : a;
  const w = doc.items[winner];
  const l = doc.items[loser];
  if (!w || !l || w.state !== PICKED || l.state !== PICKED) return doc;
  const round: PicksRound = { a, b, winner, at: now };
  return { ...mark(doc, loser, NOT_THIS), rounds: [...doc.rounds, round] };
}

/** Undo pops the last round: both pictures are picks again. */
export function undo(doc: Doc): Doc {
  const r = doc.rounds[doc.rounds.length - 1];
  if (!r) return doc;
  const loser = r.winner === r.a ? r.b : r.a;
  return { ...mark(doc, loser, PICKED), rounds: doc.rounds.slice(0, -1) };
}

/** Rounds still to ask to reach the target. */
export function roundsLeft(doc: Doc): number {
  return Math.max(0, pickedCount(doc) - doc.target);
}

// ---- merging the server's document ----

/**
 * Takes the server's analysis (groups, quality, faces, sizes, signals,
 * `analyzed`) and keeps the user's decisions (state, stars, notes, target,
 * session note, rounds, name) from `local`. Items are matched by position
 * and path; pictures whose paths differ keep their local fields.
 */
export function mergeAnalysis(local: Doc, server: Doc): Doc {
  const items = local.items.map((it, i) => {
    const s = server.items[i];
    if (!s || s.path !== it.path) return it;
    return { ...it, camera: s.camera || it.camera, setup: s.setup, burst: s.burst, focus: s.focus, exposure: s.exposure, faces: s.faces, w: s.w, h: s.h };
  });
  return { ...local, items, setups: server.setups, bursts: server.bursts, analyzed: server.analyzed, signals: server.signals };
}

/** Takes decisions (states, stars, notes, rounds) from a server document that answered a narrow call. */
export function adoptDecisions(local: Doc, server: Doc): Doc {
  const items = local.items.map((it, i) => {
    const s = server.items[i];
    return s && s.path === it.path ? { ...it, state: s.state, stars: s.stars, note: s.note } : it;
  });
  return { ...local, items, rounds: server.rounds };
}

/** Fills what the wire may send as null so the rest of the code can rely on arrays. */
export function normalizeDoc(d: PicksDoc): Doc {
  return {
    ...d,
    items: (d.items ?? []).map((it) => ({ ...it, faces: it.faces ?? [], state: it.state || NONE, labels: it.labels ?? [] })),
    setups: (d.setups ?? []).map((g) => ({ ...g, items: g.items ?? [] })),
    bursts: (d.bursts ?? []).map((g) => ({ ...g, items: g.items ?? [] })),
    rounds: d.rounds ?? [],
    signals: d.signals ?? [],
    rank: normalizeRank(d.rank),
    known: (d.known ?? []).map((c) => c ?? []),
    elim: normalizeElim(d.elim),
    order: d.order ?? [],
    labels: d.labels ?? [],
    funnel: d.funnel ? { ...d.funnel, events: d.funnel.events ?? [], visited2: d.funnel.visited2 ?? [], visited3: d.funnel.visited3 ?? [] } : null,
  };
}

/** The document as the service takes it. */
export function toWire(d: Doc): PicksDoc {
  return d;
}

/** The file name without its folder. */
export function baseName(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i >= 0 ? path.slice(i + 1) : path;
}

// ---- the story of the shoot (Story bar, Shoot panel) ----

export interface Story {
  /** Position of the current setup among the setups (0-based), its count and size. */
  setupAt: number;
  setups: number;
  setupName: string;
  /** 1-based position of the picture in its setup. */
  inSetup: number;
  setupSize: number;
  pickedHere: number;
  picked: number;
  target: number;
  /** Setups with at least one pick, and without. */
  setupsPicked: number;
  setupsBare: number;
  decided: number;
  total: number;
  grouped: boolean;
}

/** Where the loupe is in the whole shoot, and what has been chosen so far. */
export function storyOf(doc: Doc, cursor: number): Story {
  const rows = setupRows(doc);
  const grouped = doc.setups.length > 0;
  const sid = doc.items[cursor]?.setup ?? -1;
  let at = grouped ? rows.findIndex((r) => r.id === sid) : 0;
  if (at < 0) at = 0;
  const row = rows[at];
  const items = row?.items ?? [];
  let decided = 0;
  for (const it of doc.items) if (!isUndecided(it)) decided++;
  const setupsPicked = rows.filter((r) => r.picked > 0).length;
  return {
    setupAt: at,
    setups: rows.length,
    setupName: row?.name ?? "",
    inSetup: Math.max(0, items.indexOf(cursor)) + 1,
    setupSize: items.length,
    pickedHere: row?.picked ?? 0,
    picked: pickedCount(doc),
    target: doc.target,
    setupsPicked,
    setupsBare: rows.length - setupsPicked,
    decided,
    total: doc.items.length,
    grouped,
  };
}

const num = (n: number) => n.toLocaleString("en-US");

/** The story as two short lines: where you are, and how the edit is going. */
export function storyText(s: Story): { here: string; overall: string } {
  const here = s.grouped
    ? `Setup ${s.setupAt + 1} of ${s.setups}${/^Setup \d+$/.test(s.setupName) ? "" : ` (${s.setupName})`} · picture ${num(s.inSetup)} of ${num(s.setupSize)} · ${s.pickedHere === 0 ? "nothing picked here yet" : `${s.pickedHere} picked here`}`
    : `Picture ${num(s.inSetup)} of ${num(s.total)}`;
  const progress =
    s.picked > s.target
      ? `${s.picked} picked, ${s.picked - s.target} over ${s.target}`
      : s.picked === s.target
        ? `${s.picked} of ${s.target} picked: ready to send`
        : `${s.picked} of ${s.target} picked`;
  const spread = s.grouped && s.picked > 0 ? ` from ${s.setupsPicked} of ${s.setups} setups` : "";
  const overall = `${progress}${spread} · ${num(s.decided)} of ${num(s.total)} decided`;
  return { here, overall };
}

export interface Segment {
  row: SetupRow;
  x: number;
  w: number;
}

/** The setups laid along a timeline `width` px wide, each as wide as its share of the pictures. */
export function timelineSegments(doc: Doc, width: number, gap = 3): Segment[] {
  const rows = setupRows(doc).filter((r) => r.items.length > 0);
  const total = rows.reduce((n, r) => n + r.items.length, 0);
  if (rows.length === 0 || total === 0 || width <= 0) return [];
  const avail = Math.max(1, width - gap * (rows.length - 1));
  const raw = rows.map((r) => Math.max(2, (avail * r.items.length) / total));
  const scale = Math.min(1, avail / raw.reduce((a, b) => a + b, 0));
  let x = 0;
  return rows.map((row, k) => {
    const w = (raw[k] as number) * scale;
    const seg = { row, x, w };
    x += w + gap;
    return seg;
  });
}

/** The picture under x on the timeline (the nearest setup in a gap), or -1. */
export function pictureAtX(segs: readonly Segment[], x: number): number {
  if (segs.length === 0) return -1;
  let seg = segs[0] as Segment;
  for (const s of segs) if (x >= s.x) seg = s;
  const n = seg.row.items.length;
  const k = Math.max(0, Math.min(n - 1, Math.floor(((x - seg.x) / Math.max(1e-6, seg.w)) * n)));
  return seg.row.items[k] ?? -1;
}

/** The x centre of picture i on the timeline, or -1. */
export function xOfPicture(segs: readonly Segment[], i: number): number {
  for (const s of segs) {
    const k = s.row.items.indexOf(i);
    if (k >= 0) return s.x + ((k + 0.5) / s.row.items.length) * s.w;
  }
  return -1;
}
