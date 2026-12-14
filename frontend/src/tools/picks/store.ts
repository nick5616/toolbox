/**
 * The Picks store (Phase 23): the open session's document, where the loupe is,
 * compare and narrow state, and the keyboard map. Panels and the stage read it
 * (Phase 11 workspace pattern); the window with the tool hosts it and part
 * windows hold replicas whose listed actions run on the host. Saving lives in
 * `save.ts` and never runs in a replica.
 */
import { create } from "zustand";
import { engine } from "./adapter";
import {
  applyResult,
  canGoToFinal,
  canSkipToMerge,
  elimState,
  goToFinal,
  judgeHeat,
  judgeProblem,
  nextHeat,
  pendingBreak,
  setHeatSize,
  setTarget as setElimTargetOf,
  skipToMerge,
  startElim,
  undoEntry,
  winners,
  type Elim,
  type ElimOptions,
  type ElimState,
  type Heat,
} from "./elim";
import {
  answer as rankAnswerRun,
  answerRound,
  carriedFor,
  dropLastAnswer,
  isDone,
  liveRank,
  MAX_POOL,
  pickBestOfEach,
  pickTop,
  poolOf,
  questionOf,
  replay,
  roundToken,
  switchToken,
  switchSetup,
  canSwitchSetup,
  defaultEach,
  setupGroups,
  setupProgress,
  startRanking,
  type Answer,
  type Question,
  type Rank,
  type Run,
  type SetupProgress,
} from "./rank";
import {
  FIT,
  NONE,
  PICKED,
  REJECTED,
  acceptAllSuggestions,
  applySuggestions,
  burstMembers,
  clampIndex,
  clampView,
  clearSuggestions,
  compareChoose,
  mark,
  mergeAnalysis,
  nextBurst,
  nextUndecided,
  pickedCount,
  prevBurst,
  setItemNote,
  setSessionNote,
  setStars,
  setupOf,
  type Doc,
  type Label,
  type Pair,
  type View,
} from "./logic";
import {
  FAV,
  addLabel as addLabelOf,
  deleteLabel as deleteLabelOf,
  editLabel as editLabelOf,
  hasLabel,
  setLabel,
  toggleLabel,
  type LabelColor,
} from "./labels";
import {
  clearOrder,
  effectiveOrder,
  moveBy as moveByOf,
  moveItems as moveItemsOf,
  moveToEdge as moveToEdgeOf,
  moveToPlace as moveToPlaceOf,
  sortByOrder,
} from "./order";

import { dismissToast, toast } from "@/components/toast";
import type { PicksFunnelEvent } from "@/lib/api";
import { fillSizes, finishRoundsCall, saveNow } from "./actions";
import { MAX_ROWS } from "./wall/layout";
import { nextBatch, redoVote, replayRounds, rotateItems, startFunnel, undoVote, vote, voteMany, type RoundNo, type Screen, type Vote } from "./rounds";
import { markOf, voteForAct } from "./rounds/marks";

export { MODULE_ID } from "./logic";

export type Mode = "start" | "loupe" | "grid" | "compare" | "narrow" | "rank" | "elim" | "lineup" | "rounds";

/** Lineup filter (docs/specs/picks-free.md §5): "picks", "all" (everything but rejected), "rejected", or `label:<id>` ("label:fav" = Favorites). */
export type LineupFilter = "picks" | "all" | "rejected" | `label:${string}`;
/** Lineup card sizes (px), S M L XL. */
export const LINEUP_SIZES = [120, 180, 260, 360] as const;
/** The inspector's view: zoom 0 = fit, else screen px per picture px (1 = 100%); cx, cy = the picture point at the centre (0..1). */
export interface InspectView {
  zoom: number;
  cx: number;
  cy: number;
}
/** The inspector's most zoom (screen px per picture px). */
export const INSPECT_MAX_ZOOM = 16;
export const MAX_COMPARE = 4;
/** Where "show the whole shoot" is remembered. */
const SHOOT_KEY = "picks.shootPanel";

function readShootPref(): boolean {
  try {
    return localStorage.getItem(SHOOT_KEY) !== "0";
  } catch {
    return true;
  }
}

const PEEK_KEY = "picks.elimPeek";
const PEEK_ZOOM_KEY = "picks.elimPeekZoom";

function readPeekPref(): boolean {
  try {
    return localStorage.getItem(PEEK_KEY) !== "0";
  } catch {
    return true;
  }
}

function clampZoom(z: number): number {
  return Number.isFinite(z) ? Math.min(8, Math.max(1, z)) : 3;
}

function readPeekZoom(): number {
  try {
    const v = localStorage.getItem(PEEK_ZOOM_KEY);
    return v === null ? 3 : clampZoom(Number(v));
  } catch {
    return 3;
  }
}

function writePref(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // not remembered
  }
}

/** Rows per screen and Fit, remembered per session per round (localStorage "picks.rounds.<session>"). */
interface RoundsPrefs {
  rows: Record<number, number>;
  fit: Record<number, boolean>;
  /** The mode the session was in when it was last left (absent = never left). */
  mode?: string;
}
const roundsKey = (id: string) => `picks.rounds.${id}`;
function readRoundsPrefs(id: string): RoundsPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(roundsKey(id)) ?? "null") as Partial<RoundsPrefs> | null;
    const out: RoundsPrefs = { rows: { ...(raw?.rows ?? {}) }, fit: { ...(raw?.fit ?? {}) } };
    if (typeof raw?.mode === "string") out.mode = raw.mode;
    return out;
  } catch {
    return { rows: {}, fit: {} };
  }
}
function writeRoundsPrefs(id: string, patch: Partial<RoundsPrefs>) {
  writePref(roundsKey(id), JSON.stringify({ ...readRoundsPrefs(id), ...patch }));
}

/** The mode a session should open in: what it was last left in, else Rounds (the wall is where Picks opens). */
export function modeToOpen(id: string): "rounds" | "loupe" | "grid" {
  const m = readRoundsPrefs(id).mode;
  return m === "grid" ? "grid" : m === undefined || m === "rounds" ? "rounds" : "loupe";
}

const LINEUP_SIZE_KEY = "picks.lineupSize";

/** The nearest of LINEUP_SIZES to `px` (180 for anything that isn't a number). */
function snapSize(px: number): number {
  if (!Number.isFinite(px)) return 180;
  return LINEUP_SIZES.reduce((best: number, v) => (Math.abs(v - px) < Math.abs(best - px) ? v : best), 180);
}

function readLineupSize(): number {
  try {
    const v = localStorage.getItem(LINEUP_SIZE_KEY);
    return v === null ? 180 : snapSize(Number(v));
  } catch {
    return 180;
  }
}

/**
 * The cards a heat starts with: all kept when its quota is half or more of them (the sets stage keeps half), else none; the final starts with none.
 * Cards that are picked in `doc` are kept too.
 */
export function defaultKept(h: Heat, doc?: Doc | null): number[] {
  const all = h.stage !== "final" && (h.stage === "sets" || h.quota * 2 >= h.items.length);
  if (all) return h.items.slice();
  if (!doc) return [];
  return h.items.filter((i) => doc.items[i]?.state === PICKED);
}

const lineupCache = new WeakMap<Doc, Map<string, number[]>>();

/** What Lineup shows for `filter`, in your order. The same array comes back for the same document and filter. */
export function lineupItemsOf(doc: Doc, filter: LineupFilter): number[] {
  let per = lineupCache.get(doc);
  if (!per) {
    per = new Map();
    lineupCache.set(doc, per);
  }
  let out = per.get(filter);
  if (!out) {
    const label = filter.startsWith("label:") ? filter.slice(6) : "";
    out = effectiveOrder(doc).filter((i) => {
      const it = doc.items[i];
      if (!it) return false;
      if (filter === "picks") return it.state === PICKED;
      if (filter === "rejected") return it.state === REJECTED;
      if (filter === "all") return it.state !== REJECTED;
      return hasLabel(it, label);
    });
    per.set(filter, out);
  }
  return out;
}

/** The heat's cards in your order (the stored elimShown when it matches the heat, else computed). */
function elimCards(s: Pick<PicksState, "doc" | "elimHeat" | "elimShown">): number[] {
  const h = s.elimHeat;
  if (!h) return [];
  if (s.elimShown.length === h.items.length && s.elimShown.every((i) => h.items.includes(i))) return s.elimShown;
  return s.doc ? sortByOrder(s.doc, h.items) : h.items;
}

/** What Lineup shows now (its filter, in your order). */
function lineupList(s: Pick<PicksState, "doc" | "lineupFilter">): number[] {
  return s.doc ? lineupItemsOf(s.doc, s.lineupFilter) : [];
}

/** The picture the mode's own focus is on (-1 = none); hover and the inspector aren't considered. */
function focusedItem(s: PicksState): number {
  switch (s.mode) {
    case "loupe":
    case "grid":
      return s.cursor;
    case "compare":
      return s.compareSet[s.compareFocus] ?? -1;
    case "rank": {
      const q = s.rankQ;
      if (!q) return -1;
      return q.round ? (q.round.cards[s.roundSel]?.item ?? -1) : q.item;
    }
    case "elim":
      return s.elimNew ? -1 : (elimCards(s)[s.elimFocus] ?? -1);
    case "lineup": {
      const items = lineupList(s);
      return items.includes(s.lineupFocus) ? s.lineupFocus : (items[0] ?? -1);
    }
    case "rounds":
      return s.roundsFocus;
    default:
      return -1;
  }
}

/** The pictures the mode shows, in the order its arrows walk them. */
function shownOf(s: PicksState): number[] {
  const doc = s.doc;
  if (!doc) return [];
  switch (s.mode) {
    case "loupe":
    case "grid":
      return setupOf(doc, s.cursor);
    case "compare":
      return s.compareSet;
    case "narrow":
      return s.pair?.ok ? [s.pair.a, s.pair.b] : [];
    case "rank": {
      const q = s.rankQ;
      if (!q) return [];
      if (!q.round) return [q.item, q.against];
      const cards = q.round.cards;
      return (s.roundOrder ?? cards.map((_, c) => c)).flatMap((c) => (cards[c] ? [cards[c].item] : []));
    }
    case "elim":
      return s.elimNew ? [] : elimCards(s);
    case "lineup":
      return lineupList(s);
    default:
      return [];
  }
}

/** Which of Ctrl+Z's two targets on the rank screen was used last. */
let lastRankAct: "mark" | "answer" = "answer";
/** Lineup's selection anchor (a click or a plain arrow sets it; Shift extends from it). */
let lineupAnchor = -1;

/** Decisions Ctrl+Z can take back. */
export const MAX_UNDO = 200;

/** One decision as Ctrl+Z restores it: the states (and labels) it changed, your order or the label list before it, and where the loupe was. */
export interface MarkUndo {
  changes: { i: number; path: string; state: Doc["items"][number]["state"]; labels?: string[] }[];
  /** doc.order before a move (set only for moves; [] = it wasn't arranged). */
  order?: number[];
  /** doc.labels before the session's labels changed (add, edit, delete). */
  labelDefs?: Label[];
  cursor: number;
  mode: Mode;
  compareSet: number[];
  compareFocus: number;
}

export interface PicksState {
  /** The open session's project id ("" = none: the Start screen). */
  id: string;
  doc: Doc | null;
  /** Edits not saved yet. */
  dirty: boolean;
  mode: Mode;
  /** The picture in the loupe (item index). */
  cursor: number;
  /** Compare: the item indexes shown and which one the keys act on. */
  compareSet: number[];
  compareFocus: number;
  /** Shared zoom and pan (loupe and compare). */
  view: View;
  /** Each pane shows its picture's face instead of the shared view. */
  zoomFace: boolean;
  /** The inline note field is open. */
  noting: boolean;
  /** Narrow: the current question. */
  pair: Pair | null;
  /** Narrow rounds asked since it started (for "Question 3 of 11"). */
  narrowAsked: number;
  narrowTotal: number;
  /** The last export job (Export panel). */
  exportJobId: string;
  /** Last `Suggest` found nothing new. */
  suggestEmpty: boolean;
  /** Picks and rejects Ctrl+Z can take back (newest last). Host only. */
  undoMarks: MarkUndo[];
  /** The whole shoot shows beside the loupe (S; remembered). */
  shootOpen: boolean;
  toggleShoot: () => void;
  /** Rank: the current "This or this?" question (null when every picture is ranked). */
  rankQ: Question | null;
  /** Rank: every picture of the ranking is placed. */
  rankDone: boolean;
  /** Rank: how many pictures a question shows (2 = "This or this?"; 3..6 = a round to put in order). */
  rankPool: number;
  /** Rank, a round: the round's card indexes as they stand now, best first, and the selected card. */
  roundOrder: number[] | null;
  roundSel: number;

  openDoc: (id: string, doc: Doc) => void;
  closeSession: () => void;
  /** Replaces the document with an edit (marks it unsaved). */
  edit: (next: Doc) => void;
  /** The server's analysis arrived: keep the user's decisions, take the groups. Not an edit. */
  adoptAnalysis: (server: Doc) => void;
  /** The server's suggestions arrived (an edit). */
  adoptSuggestions: (server: Doc) => void;
  markSaved: () => void;
  markDirty: () => void;
  setExportJob: (id: string) => void;

  setMode: (m: Mode) => void;
  setCursor: (i: number) => void;
  step: (d: number) => void;
  burst: (d: number) => void;
  goSetup: (setupId: number) => void;
  markAt: (i: number, state: Doc["items"][number]["state"]) => void;
  /**
   * Picks or rejects picture `i` and, with `advance`, moves to the next
   * undecided picture (the loupe and the grid). Ctrl+Z takes it back.
   */
  decide: (i: number, state: Doc["items"][number]["state"], advance?: boolean) => void;
  /** Takes back the last decision (its states and where the loupe was). */
  undoMark: () => boolean;
  starsAt: (i: number, n: number) => void;
  noteAt: (i: number, note: string) => void;
  sessionNote: (note: string) => void;
  setNoting: (on: boolean) => void;
  setTarget: (n: number) => void;
  acceptAll: () => void;
  dismissSuggestions: () => void;
  setSuggestEmpty: (b: boolean) => void;

  setView: (v: Partial<View>) => void;
  resetView: () => void;
  toggleFace: () => void;

  startCompare: (members?: number[]) => void;
  compareMove: (d: number) => void;
  pickInCompare: () => void;
  startNarrow: () => Promise<void>;
  narrowChoose: (side: "a" | "b") => Promise<void>;
  narrowUndo: () => Promise<void>;
  stopNarrow: () => void;
  /**
   * Opens "This or this?": resumes the ranking, or starts one with `exact`
   * (0 = every place exact; n = only the top n). Without a ranking and
   * without `exact` it shows the choice.
   */
  startRank: (exact?: number) => void;
  /** Answers the current question: the new picture is better, worse, or about the same. */
  rankAnswer: (a: Answer) => void;
  /** Takes back the last answer. */
  rankUndo: () => void;
  /** Sets how many pictures a question shows (kept with the ranking). */
  setRankPool: (n: number) => void;
  /** A round: moves a card that is still to place to `to` (a position in roundOrder). */
  moveRoundCard: (card: number, to: number) => void;
  /** A round: moves the selected card one place up (-1, better) or down (1). */
  nudgeRoundCard: (dir: -1 | 1) => void;
  selectRoundCard: (card: number) => void;
  /** A round: "These are in order" — answers with roundOrder. */
  submitRound: () => void;
  stopRank: () => void;
  /** Picks the top `n` of the ranking across setups (Ctrl+Z takes it back). */
  pickTopRanked: (n: number) => void;
  /** Picks the best `k` of every setup's ranking (Ctrl+Z takes it back). */
  pickBestOfEachSetup: (k?: number) => void;
  /** Throws the ranking away. */
  resetRank: () => void;
  /** Rank: every setup's progress (empty without a ranking). */
  rankSetups: SetupProgress[];
  /** Ranks setup `g` next (an unfinished setup, before the merge; Undo takes the switch back). */
  rankSetup: (g: number) => void;

  // ---- Elimination (docs/specs/picks-elimination.md §3) ----
  /** The heat on screen (nextHeat(doc.elim, elimPrefer)); null at the start screen, a break or when done. */
  elimHeat: Heat | null;
  elimState: ElimState | null;
  /** Kept cards of elimHeat (item indexes). */
  elimKept: number[];
  /** The focused card (index into elimHeat.items). */
  elimFocus: number;
  /** Grid columns, set by the UI (for ↑/↓). */
  elimCols: number;
  /** The chosen set (sets stage) or cohort (merge round); -1 = automatic. */
  elimPrefer: number;
  /** The start screen is showing. */
  elimNew: boolean;
  /** The break card's key last dismissed ("merge:<j>", "final"). */
  elimBreakSeen: string;
  /** Hover peek on (Z; localStorage "picks.elimPeek", default on). */
  peek: boolean;
  /** Peek zoom 1..8 (localStorage "picks.elimPeekZoom", default 3). */
  peekZoom: number;
  /** Mode "elim": resumes a going elimination, else shows the start screen. */
  startElimMode: () => void;
  /** Replaces doc.elim with a new elimination (an edit). */
  newElim: (o: ElimOptions) => void;
  elimToggle: (item: number) => void;
  elimAll: (keep: boolean) => void;
  /** ±1 / ±elimCols, clamped. */
  elimMoveFocus: (d: number) => void;
  /** Sets stage: a group; merge round: a cohort (only between heats). */
  elimChoose: (cohort: number) => void;
  /** Judges the heat on screen with elimKept; after the final also applies the result (Ctrl+Z takes it back). */
  submitHeat: () => void;
  /** Takes back the last entry; a heat brings back its kept cards. */
  elimUndo: () => void;
  /** Dismisses the break card. */
  elimContinue: () => void;
  elimSkipToMerge: () => void;
  elimToFinal: () => void;
  setElimTarget: (n: number) => void;
  setElimHeatSize: (n: number) => void;
  /** Back to the loupe (on the first winner when done); progress stays in the document. */
  stopElim: () => void;
  togglePeek: () => void;
  setPeekZoom: (z: number) => void;
  /** Handles one key of the keyboard map; true when it was used. */
  handleKey: (key: string, mods?: { ctrl?: boolean; shift?: boolean; anchor?: { cx: number; cy: number } }) => boolean;

  // ---- Free ranking, labels, the inspector (docs/specs/picks-free.md §4) ----
  /** The picture under the pointer (item index; -1 = none). Every card and pane sets it. Not bridged. */
  hover: number;
  setHover: (i: number) => void;
  /** The picture keys act on: hover, else the mode's focused picture (-1 = none). */
  actTarget: () => number;
  /** The pictures the mode shows, in the order the arrows walk them (the inspector's list). */
  shownList: () => number[];
  /** Picks (picked <-> none) every picture in `items`: all picked unless all already are, then all none. In elim, picking also keeps a card of the heat on screen. Ctrl+Z. */
  togglePick: (items: number[]) => void;
  /** Rejects (rejected <-> none) like togglePick; in elim rejecting also cuts the card. Ctrl+Z. */
  toggleReject: (items: number[]) => void;
  /** Toggles label `id` on `items` (labels.toggleLabel). Ctrl+Z. */
  toggleLabelOn: (items: number[], id: string) => void;
  /** Adds a label (and puts it on `applyTo`); returns its id ("" when it can't). Ctrl+Z. */
  addLabel: (name: string, color?: LabelColor, applyTo?: number[]) => string;
  editLabel: (id: string, patch: { name?: string; color?: LabelColor }) => void;
  /** Deletes a label of the session and takes it off every picture. Ctrl+Z. */
  deleteLabel: (id: string) => void;
  /** The label menu (T) is open for these pictures (null = closed). Not bridged. */
  labelMenu: { items: number[] } | null;
  openLabelMenu: (items: number[]) => void;
  closeLabelMenu: () => void;
  /** Your order (order.ts); every move is an edit and Ctrl+Z takes it back. */
  moveItems: (items: number[], before: number | null) => void;
  moveBy: (items: number[], dir: -1 | 1, within: number[]) => void;
  moveToEdge: (items: number[], edge: "top" | "bottom", within: number[]) => void;
  moveToPlace: (items: number[], place: number, within: number[]) => void;
  /** Forgets your order (back to the ranking's, then shooting order). Ctrl+Z. */
  useRankingOrder: () => void;

  // Lineup (mode "lineup", L)
  lineupFilter: LineupFilter;
  /** Card size in px, one of LINEUP_SIZES (localStorage "picks.lineupSize", default 180). */
  lineupSize: number;
  /** The focused card (item index; -1 = the first shown). */
  lineupFocus: number;
  /** Selected cards (item indexes); moves and marks act on all of them when the target is one of them. */
  lineupSel: number[];
  /** Grid columns, set by the UI (for up/down). */
  lineupCols: number;
  /** The "Move to place" field (#) is open. */
  lineupPlacing: boolean;
  /** Opens Lineup (with a filter; default "picks" when something is picked, else "all"). */
  startLineup: (filter?: LineupFilter) => void;
  setLineupFilter: (f: LineupFilter) => void;
  setLineupSize: (px: number) => void;
  /** Focuses a card; how "only" selects just it, "toggle" adds/removes it, "range" selects from the focused card to it. */
  lineupSelect: (item: number, how: "only" | "toggle" | "range") => void;
  /** +-1 / +-lineupCols within lineupItems, clamped; extend = grow the selection (Shift). */
  lineupMoveFocus: (d: number, extend?: boolean) => void;
  setLineupPlacing: (on: boolean) => void;
  /** The pictures Lineup shows for its filter, in your order (cached per document and filter). */
  lineupItems: () => number[];

  // The inspector ("Look closer", V)
  /** The inspected picture (item index; -1 = closed). */
  inspect: number;
  /** What the arrows walk in the inspector. */
  inspectList: number[];
  inspectView: InspectView;
  /** Opens the inspector on `item` (list default: shownList()). */
  openInspect: (item: number, list?: number[]) => void;
  closeInspect: () => void;
  /** Next / previous in inspectList (the view resets to fit). */
  inspectStep: (d: number) => void;
  setInspectView: (v: Partial<InspectView>) => void;

  // Elimination, freed
  /** The heat's cards in your order (elimFocus indexes into it); [] without a heat. */
  elimShown: number[];

  // ---- Rounds (SPEC Phase 27) ----
  /** Votes Redo can put back (in memory, cleared by a new vote). Host only. */
  roundsRedo: PicksFunnelEvent[][];
  /** The last item marked in each round (the anchor of Shift+click ranges); -1 / absent = none. */
  roundsAnchor: Record<number, number>;
  /** The photos at least half on screen (Round 2: the whole set), in wall order; set by the wall. */
  roundsVisible: number[];
  /** The last like the cap refused (the wall shakes that tile; the strip flashes). */
  roundsRefused: { item: number; at: number } | null;
  /** Rounds 2 and 3 use plain chunks instead of setups. (The set on screen is saved in funnel.set2 / set3.) */
  roundsChunks: boolean;
  /** Rows per screen chosen per round, and Fit on/off per round (absent = the round's default). */
  roundsRows: Record<number, number>;
  roundsFit: Record<number, boolean>;
  /** The rows per screen the wall on screen uses now (set by the screen; - and = start from it). */
  roundsEff: number;
  /** The wall's focused photo (item index; -1 none). */
  roundsFocus: number;
  /** A confirm dialog is open: the keys leave it alone. */
  roundsDialog: boolean;
  /** The funnel was finished at some point this session (for "Changed since you finished"). */
  roundsFinishedOnce: boolean;
  /** Opens Rounds (starts the funnel when there is none) and fills picture sizes. */
  startRounds: () => void;
  /** Back to the loupe. */
  stopRounds: () => void;
  /** One vote (`star`: a super like); false when it was refused (cap) or changed nothing. */
  roundsVote: (round: RoundNo, item: number, v: Vote, star?: boolean) => boolean;
  /**
   * One mass vote (one batch, one undo step). `anchor` is the item Shift+click ranges start from next (default: the
   * last item). Returns how many changed; at the cap shows one toast with the counts.
   */
  roundsVoteMany: (round: RoundNo, items: readonly number[], v: Vote, anchor?: number, star?: boolean) => number;
  /** Turns photos a quarter clockwise (1) or anticlockwise (−1) on screen; the files are never touched (R / Shift+R). */
  roundsRotate: (items: readonly number[], dir: 1 | -1) => void;
  /** Shift+A / D / S: like (good, keep), dislike (not, cut) or clear everything on screen (Rounds 2 and 3: the whole set). */
  roundsActVisible: (what: "like" | "dislike" | "clear") => void;
  setRoundsVisible: (items: number[]) => void;
  /** A, D or S on `item`: like/keep, dislike/cut, clear; Q super likes (sets the star, never toggles). */
  roundsAct: (item: number, what: "like" | "dislike" | "clear" | "super") => void;
  roundsUndo: () => boolean;
  roundsRedoVote: () => boolean;
  setRound: (n: Screen) => void;
  setRoundsCap1: (n: number) => void;
  roundsSeen: (pos: number) => void;
  /** Records that a set was opened in Round 2 or 3 (`round` defaults to the round on screen). */
  roundsVisit: (setKey: number, round?: 2 | 3) => void;
  /** Sets the set on screen in Round 2 or 3 (saved in funnel.set2 / set3; null = the first with something to show). */
  setRoundsSet: (key: number | null, round?: 2 | 3) => void;
  setRoundsChunks: (on: boolean) => void;
  setRoundsRows: (round: number, rows: number) => void;
  setRoundsFit: (round: number, on: boolean) => void;
  setRoundsEff: (rows: number) => void;
  setRoundsFocus: (item: number) => void;
  setRoundsDialog: (on: boolean) => void;
  /** Sizes from the server arrived: take w/h only (not an edit). */
  adoptSizes: (server: Doc) => void;
  /** Finish's document arrived: take it as it is and show the report. */
  adoptFinished: (server: Doc) => void;
  finishRounds: () => Promise<boolean>;
}

const initial = {
  id: "",
  doc: null as Doc | null,
  dirty: false,
  mode: "start" as Mode,
  cursor: 0,
  compareSet: [] as number[],
  compareFocus: 0,
  view: FIT,
  zoomFace: false,
  noting: false,
  pair: null as Pair | null,
  narrowAsked: 0,
  narrowTotal: 0,
  exportJobId: "",
  suggestEmpty: false,
  undoMarks: [] as MarkUndo[],
  rankQ: null as Question | null,
  rankDone: false,
  rankPool: 2,
  roundOrder: null as number[] | null,
  roundSel: 0,
  rankSetups: [] as SetupProgress[],
  elimHeat: null as Heat | null,
  elimState: null as ElimState | null,
  elimKept: [] as number[],
  elimFocus: 0,
  elimCols: 1,
  elimPrefer: -1,
  elimNew: false,
  elimBreakSeen: "",
  hover: -1,
  labelMenu: null as { items: number[] } | null,
  lineupFilter: "picks" as LineupFilter,
  lineupFocus: -1,
  lineupSel: [] as number[],
  lineupCols: 1,
  lineupPlacing: false,
  inspect: -1,
  inspectList: [] as number[],
  inspectView: { zoom: 0, cx: 0.5, cy: 0.5 } as InspectView,
  elimShown: [] as number[],
  roundsRedo: [] as PicksFunnelEvent[][],
  roundsAnchor: {} as Record<number, number>,
  roundsVisible: [] as number[],
  roundsRefused: null as { item: number; at: number } | null,
  roundsChunks: false,
  roundsRows: {} as Record<number, number>,
  roundsFit: {} as Record<number, boolean>,
  roundsEff: 3,
  roundsFocus: -1,
  roundsDialog: false,
  roundsFinishedOnce: false,
};

/** Where a round's cards start: the ranked ones in order, the picture being placed in the middle of them, the other new ones after it. */
export function initialRoundOrder(q: Question): number[] | null {
  const rd = q.round;
  if (!rd) return null;
  const anchors = rd.cards.map((_, i) => i).filter((i) => i > rd.free);
  const free = rd.cards.map((_, i) => i).filter((i) => i <= rd.free);
  const mid = anchors.length >> 1;
  return [...anchors.slice(0, mid), ...free, ...anchors.slice(mid)];
}

/** The replayed search of the ranking last seen (replaying 10,000 answers takes a few ms, so keep it). */
let rankCache: { rank: Rank; run: Run } | null = null;

export function rankRun(rank: Rank): Run {
  if (rankCache?.rank !== rank) rankCache = { rank, run: replay(rank) };
  return rankCache.run;
}

/** A window of up to MAX_COMPARE pictures around `i` taken from its burst (or the next picture when it is alone). */
function defaultCompare(doc: Doc, i: number): number[] {
  const burst = burstMembers(doc, i);
  if (burst.length >= 2) {
    const at = burst.indexOf(i);
    const start = Math.max(0, Math.min(at - 1, burst.length - MAX_COMPARE));
    return burst.slice(start, start + MAX_COMPARE);
  }
  const j = i + 1 < doc.items.length ? i + 1 : i - 1;
  return j >= 0 && j !== i ? [Math.min(i, j), Math.max(i, j)] : [i];
}

/** The keys of mode `elim` (k is the lowercased key). Only what the screen on show can use is taken. */
function elimKey(s: PicksState, k: string, shift: boolean): boolean {
  if (k === "z" && !s.elimNew) {
    s.togglePeek();
    return true;
  }
  if (k === "Escape") {
    s.stopElim();
    return true;
  }
  if (s.elimNew) return false; // the start screen's own fields
  const e = s.doc?.elim;
  if (!e) return false;
  if (k === "u" || k === "Backspace") {
    s.elimUndo();
    return true;
  }
  if (s.elimState?.stage === "done") {
    if (k === "Enter") {
      s.stopElim();
      return true;
    }
    return false;
  }
  if (k === "f" && shift && canGoToFinal(e)) {
    s.elimToFinal();
    return true;
  }
  if (!s.elimHeat) {
    // A break card.
    if (k === "Enter") {
      s.elimContinue();
      return true;
    }
    return false;
  }
  switch (k) {
    case "ArrowLeft":
      s.elimMoveFocus(-1);
      return true;
    case "ArrowRight":
      s.elimMoveFocus(1);
      return true;
    case "ArrowUp":
      s.elimMoveFocus(-Math.max(1, s.elimCols));
      return true;
    case "ArrowDown":
      s.elimMoveFocus(Math.max(1, s.elimCols));
      return true;
    case " ": {
      const item = elimCards(s)[s.elimFocus];
      if (item !== undefined) s.elimToggle(item);
      return true;
    }
    case "Enter":
      s.submitHeat();
      return true;
    case "i":
      s.elimAll(true);
      return true;
    case "o":
      s.elimAll(false);
      return true;
    case "m":
      if (!canSkipToMerge(e)) return false;
      s.elimSkipToMerge();
      return true;
    default:
      return false;
  }
}

/** What a mark acts on: the Lineup selection when the target is in it, else just the target. */
function targetsOf(s: PicksState, t: number): number[] {
  if (s.mode === "lineup" && s.inspect < 0 && s.doc && s.lineupSel.includes(t)) return sortByOrder(s.doc, s.lineupSel);
  return [t];
}

/** Moves `items` by key `k` ([ ] one place, { } to the edge) within `within`; false when `k` isn't a move key. */
function moveKey(s: PicksState, k: string, shift: boolean, items: number[], within: number[]): boolean {
  if (k === "[" && !shift) s.moveBy(items, -1, within);
  else if (k === "]" && !shift) s.moveBy(items, 1, within);
  else if (k === "{" || k === "[") s.moveToEdge(items, "top", within);
  else if (k === "}" || k === "]") s.moveToEdge(items, "bottom", within);
  else return false;
  return true;
}

/**
 * The keys that work in every mode (F, T, V, L and, where listed, P, X, 0-5,
 * [ ], { }, #) on the picture `actTarget` finds. undefined = not one of them
 * here (the mode's own map decides); false = one of them, but nothing to act on.
 */
function freeKey(s: PicksState, k: string, shift: boolean): boolean | undefined {
  const guided = s.mode === "elim" || s.mode === "rank" || s.mode === "lineup";
  const listed = s.mode === "elim" || s.mode === "lineup";
  const t = s.actTarget();
  switch (k) {
    case "f":
      if (shift && s.mode === "elim") return undefined; // Shift+F: go to the final
      if (t < 0) return false;
      s.toggleLabelOn(targetsOf(s, t), FAV);
      return true;
    case "t":
      if (t < 0) return false;
      s.openLabelMenu(targetsOf(s, t));
      return true;
    case "v":
      if (t < 0) return false;
      s.openInspect(t);
      return true;
    case "l": {
      if (s.mode === "narrow") return undefined;
      if (s.mode !== "lineup") {
        s.startLineup();
        return true;
      }
      const at = focusedItem(s);
      s.setMode("loupe");
      if (at >= 0) s.setCursor(at);
      return true;
    }
    case "p":
    case "x":
      if (!guided) return undefined;
      if (t < 0) return false;
      if (k === "p") s.togglePick(targetsOf(s, t));
      else s.toggleReject(targetsOf(s, t));
      return true;
    case "#":
      if (s.mode !== "lineup") return undefined;
      s.setLineupPlacing(true);
      return true;
    case "[":
    case "]":
    case "{":
    case "}": {
      if (!listed) return undefined;
      if (t < 0) return false;
      return moveKey(s, k, shift, targetsOf(s, t), s.mode === "elim" ? elimCards(s) : lineupList(s));
    }
    default:
      if (listed && /^[0-5]$/.test(k)) {
        if (t < 0) return false;
        for (const i of targetsOf(s, t)) s.starsAt(i, Number(k));
        return true;
      }
      return undefined;
  }
}

/** What Enter and Shift+Enter do on the Rounds screen on show (it registers them; null when none is open). */
let roundsHandlers: { main: () => void; prev: () => void } | null = null;
export function setRoundsHandlers(h: { main: () => void; prev: () => void } | null): void {
  roundsHandlers = h;
}

/** The keys of mode `rounds`: they come before every other map; what isn't listed does nothing here (arrows, PageUp/Down, Space and Esc-in-peek belong to the wall). */
function roundsKeys(s: PicksState, k: string, shift: boolean): boolean {
  if (s.roundsDialog) return false;
  const f = s.doc?.funnel;
  if (!f) return false;
  const round = f.round;
  const wall = round >= 1 && round <= 4;
  const t = s.actTarget();
  switch (k) {
    case "a":
    case "d":
    case "s":
      if (!wall) return false;
      if (shift) {
        s.roundsActVisible(k === "a" ? "like" : k === "d" ? "dislike" : "clear");
        return true;
      }
      if (t < 0) return false;
      s.roundsAct(t, k === "a" ? "like" : k === "d" ? "dislike" : "clear");
      return true;
    case "q":
      if (!wall || t < 0 || shift) return false;
      s.roundsAct(t, "super");
      return true;
    case "r":
      if (!wall || t < 0) return false;
      s.roundsRotate([t], shift ? -1 : 1);
      return true;
    case "-":
      if (!wall) return false;
      s.setRoundsRows(round, s.roundsEff + 1);
      return true;
    case "=":
    case "+":
      if (!wall) return false;
      s.setRoundsRows(round, s.roundsEff - 1);
      return true;
    case "Enter":
      if (!roundsHandlers) return false;
      if (shift) roundsHandlers.prev();
      else roundsHandlers.main();
      return true;
    case "Escape":
      s.stopRounds();
      return true;
    default:
      return false;
  }
}

/** Lineup's own keys (after the shared ones). */
function lineupKey(s: PicksState, k: string, shift: boolean): boolean {
  const cols = Math.max(1, s.lineupCols);
  switch (k) {
    case "ArrowLeft":
      s.lineupMoveFocus(-1, shift);
      return true;
    case "ArrowRight":
      s.lineupMoveFocus(1, shift);
      return true;
    case "ArrowUp":
      s.lineupMoveFocus(-cols, shift);
      return true;
    case "ArrowDown":
      s.lineupMoveFocus(cols, shift);
      return true;
    case " ": {
      const t = s.actTarget();
      if (t < 0) return false;
      s.openInspect(t, lineupList(s));
      return true;
    }
    case "Enter": {
      const at = focusedItem(s);
      if (at < 0) return false;
      s.setMode("loupe");
      s.setCursor(at);
      return true;
    }
    case "Escape": {
      if (s.lineupPlacing) {
        s.setLineupPlacing(false);
        return true;
      }
      if (s.lineupSel.length > 0) {
        usePicks.setState({ lineupSel: [] });
        return true;
      }
      const at = focusedItem(s);
      s.setMode("loupe");
      if (at >= 0) s.setCursor(at);
      return true;
    }
    default:
      return false;
  }
}

/** The inspector's keys (they come first while it is open). */
function inspectKey(s: PicksState, k: string, mods: { shift?: boolean; anchor?: { cx: number; cy: number } }): boolean {
  const t = s.inspect;
  const zoom = s.inspectView.zoom;
  switch (k) {
    case "ArrowLeft":
      s.inspectStep(-1);
      return true;
    case "ArrowRight":
      s.inspectStep(1);
      return true;
    case " ":
      if (zoom === 0) s.setInspectView({ zoom: 1, cx: mods.anchor?.cx ?? s.inspectView.cx, cy: mods.anchor?.cy ?? s.inspectView.cy });
      else s.setInspectView({ zoom: 0, cx: 0.5, cy: 0.5 });
      return true;
    case "+":
    case "=":
      s.setInspectView({ zoom: zoom === 0 ? 1 : zoom * 1.5 });
      return true;
    case "-":
      if (zoom !== 0) s.setInspectView({ zoom: zoom / 1.5 });
      return true;
    case "p":
      s.togglePick([t]);
      return true;
    case "x":
      s.toggleReject([t]);
      return true;
    case "f":
      s.toggleLabelOn([t], FAV);
      return true;
    case "t":
      s.openLabelMenu([t]);
      return true;
    case "Escape":
    case "v":
      s.closeInspect();
      return true;
    default:
      if (/^[0-5]$/.test(k)) {
        s.starsAt(t, Number(k));
        return true;
      }
      return moveKey(s, k, !!mods.shift, [t], s.inspectList);
  }
}

/** The cap toast on screen (Rounds), replaced rather than stacked. */
let capToast = "";
/** The last batch number handed out (batches must stay distinct from their neighbours in the log). */
let batchCounter = 0;

/** One cap toast at a time: the next replaces it. */
function showCapToast(applied: number, refused: number, cap: number) {
  if (capToast) dismissToast(capToast);
  const title = applied > 0 ? `Liked ${applied}; ${refused} more would pass ${cap}` : `${cap} liked: that's the cap. Unlike one to like this.`;
  capToast = toast({ title, tone: "warn", duration: 3000 });
}

export const usePicks = create<PicksState>((set, get) => {
  /** Applies an edit to the open document. */
  const edit = (next: Doc) => {
    const { doc } = get();
    if (!doc || next === doc) return;
    set({ doc: next, dirty: true });
    refreshShown();
  };
  /** Keeps elimShown (the heat's cards in your order) in step with the document; the focus stays on the same card. */
  const refreshShown = () => {
    const s = get();
    if (!s.doc || !s.elimHeat) {
      if (s.elimShown.length > 0) set({ elimShown: [] });
      return;
    }
    const shown = sortByOrder(s.doc, s.elimHeat.items);
    if (shown.length === s.elimShown.length && shown.every((v, i) => v === s.elimShown[i])) return;
    const was = s.elimShown[s.elimFocus];
    const at = was === undefined ? -1 : shown.indexOf(was);
    set({ elimShown: shown, elimFocus: at >= 0 ? at : Math.min(s.elimFocus, Math.max(0, shown.length - 1)) });
  };
  const withDoc = (f: (doc: Doc) => Doc) => {
    const { doc } = get();
    if (doc) edit(f(doc));
  };
  /** Remembers the current states of `indexes` (and the view) for Ctrl+Z. */
  const remember = (indexes: readonly number[], also: { labels?: boolean; order?: boolean; labelDefs?: boolean } = {}) => {
    const s = get();
    const doc = s.doc;
    if (!doc) return;
    const changes = indexes.flatMap((i) => {
      const it = doc.items[i];
      return it ? [{ i, path: it.path, state: it.state, ...(also.labels ? { labels: (it.labels ?? []).slice() } : {}) }] : [];
    });
    if (s.mode === "rank") lastRankAct = "mark";
    const entry: MarkUndo = {
      changes,
      ...(also.order ? { order: (doc.order ?? []).slice() } : {}),
      ...(also.labelDefs ? { labelDefs: (doc.labels ?? []).slice() } : {}),
      cursor: s.cursor,
      mode: s.mode,
      compareSet: s.compareSet,
      compareFocus: s.compareFocus,
    };
    set({ undoMarks: [...s.undoMarks.slice(-(MAX_UNDO - 1)), entry] });
  };
  /** After a compare is settled: compare the next undecided burst, or show the next undecided picture. */
  const afterCompare = (doc: Doc, members: readonly number[]) => {
    const last = Math.max(...members);
    const next = nextUndecided(doc, last);
    if (next < 0) {
      set({ mode: "loupe", cursor: members[0] ?? 0, noting: false });
      return;
    }
    if (burstMembers(doc, next).length >= 2) {
      set({ cursor: next });
      get().startCompare();
    } else set({ mode: "loupe", cursor: next, noting: false });
  };

  /**
   * Recomputes the elimination's state and the heat on screen from the
   * document (the replay is cached per Elim). A pending break card (a merge
   * round's start, the final) hides the heat (elimHeat is null while it
   * shows). `keepKept` keeps the toggles when the same cards are still on
   * screen.
   */
  const syncElim = (keepKept: boolean) => {
    const s = get();
    const e = s.doc?.elim;
    if (!e) {
      set({ elimHeat: null, elimState: null, elimKept: [], elimFocus: 0, elimPrefer: -1, elimShown: [] });
      return;
    }
    const key = pendingBreak(e);
    const seen = key === "" ? "" : s.elimBreakSeen;
    const heat = key !== "" && key !== seen ? null : nextHeat(e, s.elimPrefer);
    const same = !!heat && !!s.elimHeat && heat.items.length === s.elimHeat.items.length && heat.items.every((v, i) => v === s.elimHeat?.items[i]);
    set({
      elimState: elimState(e),
      elimHeat: heat,
      elimBreakSeen: seen,
      elimKept: heat ? (keepKept && same ? s.elimKept : defaultKept(heat, s.doc)) : [],
      elimFocus: keepKept && same ? s.elimFocus : 0,
      elimShown: heat && s.doc ? sortByOrder(s.doc, heat.items) : [],
    });
  };

  /** The Ctrl+Z entry made when an elimination's result was applied (Reopen the final takes it back too). */
  let elimResultMark: MarkUndo | null = null;

  /** Shows the ranking's current question; the loupe's cursor follows the picture being placed. */
  const showRank = (rank: Rank, run: Run) => {
    const doc = get().doc;
    lastRankAct = "answer";
    const q = questionOf(run, rank);
    set({
      roundOrder: q ? initialRoundOrder(q) : null,
      roundSel: 0,
      rankPool: poolOf(rank),
      rankSetups: setupProgress(run, rank),
    });
    set({
      rankQ: q,
      rankDone: isDone(run),
      cursor: q && doc ? clampIndex(doc, q.item) : get().cursor,
      view: FIT,
      zoomFace: get().zoomFace,
    });
  };

  /** Picks or rejects `items` (all go to `to`, unless all already are: then none). In an elimination heat it also keeps or cuts the cards. */
  const togglePickOrReject = (items: number[], to: typeof PICKED | typeof REJECTED) => {
    const { doc } = get();
    if (!doc) return;
    const valid = items.filter((i, k) => !!doc.items[i] && items.indexOf(i) === k);
    if (valid.length === 0) return;
    const target = valid.every((i) => doc.items[i]?.state === to) ? NONE : to;
    const changed = valid.filter((i) => doc.items[i]?.state !== target);
    if (changed.length === 0) return;
    remember(changed);
    let next = doc;
    for (const i of changed) next = mark(next, i, target);
    edit(next);
    const { mode, elimHeat, elimKept } = get();
    if (mode !== "elim" || !elimHeat || target === NONE) return;
    const inHeat = changed.filter((i) => elimHeat.items.includes(i));
    if (inHeat.length === 0) return;
    const kept = target === PICKED ? new Set([...elimKept, ...inHeat]) : new Set(elimKept.filter((i) => !inHeat.includes(i)));
    set({ elimKept: elimHeat.items.filter((i) => kept.has(i)) });
  };
  /** Applies a change of your order as an undoable edit (nothing when it changes nothing). */
  const reorder = (f: (doc: Doc) => Doc) => {
    const { doc } = get();
    if (!doc) return;
    const next = f(doc);
    if (next === doc) return;
    remember([], { order: true });
    edit(next);
  };

  return {
    ...initial,
    shootOpen: readShootPref(),
    peek: readPeekPref(),
    peekZoom: readPeekZoom(),

    startElimMode: () => {
      const { doc } = get();
      if (!doc || doc.items.length === 0) return;
      const e = doc.elim;
      if (!e || e.done > 0) {
        set({ mode: "elim", elimNew: true, noting: false, elimHeat: null, elimState: null, elimKept: [], elimPrefer: -1, elimShown: [] });
        return;
      }
      set({ mode: "elim", elimNew: false, noting: false, elimPrefer: -1 });
      syncElim(false);
    },
    newElim: (o) => {
      const { doc } = get();
      if (!doc) return;
      const e = startElim(doc, o, Date.now());
      if (e.groups.length === 0) return;
      elimResultMark = null;
      edit({ ...doc, elim: e });
      set({ mode: "elim", elimNew: false, noting: false, elimPrefer: -1, elimBreakSeen: "" });
      syncElim(false);
    },
    elimToggle: (item) => {
      const { elimHeat, elimKept } = get();
      if (!elimHeat || !elimHeat.items.includes(item)) return;
      set({ elimKept: elimKept.includes(item) ? elimKept.filter((i) => i !== item) : elimHeat.items.filter((i) => i === item || elimKept.includes(i)) });
    },
    elimAll: (keep) => {
      const { elimHeat } = get();
      if (elimHeat) set({ elimKept: keep ? elimHeat.items.slice() : [] });
    },
    elimMoveFocus: (d) => {
      const s = get();
      if (!s.elimHeat) return;
      set({ elimFocus: Math.max(0, Math.min(elimCards(s).length - 1, s.elimFocus + d)) });
    },
    elimChoose: (cohort) => {
      const e = get().doc?.elim;
      if (!e) return;
      const st = elimState(e);
      if (st.stage === "final" || st.stage === "done") return;
      const h = nextHeat(e, cohort);
      if (!h || h.cohort !== cohort) return; // settled, out of range or nothing left
      set({ elimPrefer: cohort });
      syncElim(false);
    },
    submitHeat: () => {
      const { doc, elimHeat, elimKept } = get();
      const e = doc?.elim;
      if (!doc || !e || !elimHeat) return;
      if (judgeProblem(e, elimHeat, elimKept) !== "") return;
      const next = judgeHeat(e, elimHeat, elimKept, Date.now());
      if (next === e) return;
      const before = elimState(e);
      if (elimHeat.stage === "final") {
        // The result: winners picked, the rest "not this one"; Ctrl+Z restores the states.
        const { doc: applied, changed } = applyResult({ ...doc, elim: next }, next);
        remember(changed);
        const last = get().undoMarks[get().undoMarks.length - 1] ?? null;
        elimResultMark = changed.length > 0 ? last : null;
        edit({ ...applied, elim: next });
        set({ elimPrefer: -1 });
      } else {
        edit({ ...doc, elim: next });
        // A chosen set or group is used for its current round only; then the round-robin carries on.
        const after = elimState(next);
        const prefer = get().elimPrefer;
        let keepPrefer = prefer >= 0 && after.stage === before.stage && after.mergeRound === before.mergeRound;
        if (keepPrefer && after.stage === "sets") keepPrefer = after.groups[prefer]?.midRound === true;
        if (keepPrefer && after.stage === "merge") keepPrefer = nextHeat(next, prefer)?.cohort === prefer;
        if (!keepPrefer) set({ elimPrefer: -1 });
      }
      syncElim(false);
    },
    elimUndo: () => {
      const { doc, undoMarks } = get();
      const e = doc?.elim;
      if (!doc || !e || e.entries.length === 0) return;
      const last = e.entries[e.entries.length - 1] as Elim["entries"][number];
      const wasDone = elimState(e).stage === "done";
      let base = doc;
      if (wasDone && elimResultMark && undoMarks[undoMarks.length - 1] === elimResultMark) {
        // Reopening the final also takes its result back.
        let next = doc;
        for (const c of elimResultMark.changes) if (next.items[c.i]?.path === c.path) next = mark(next, c.i, c.state);
        base = next;
        set({ undoMarks: undoMarks.slice(0, -1) });
      }
      elimResultMark = null;
      const prev = undoEntry(e);
      edit({ ...base, elim: prev });
      // The heat that was undone comes back (even when the round-robin would have gone elsewhere).
      let prefer = -1;
      if (last.kind === "heat" && last.cards.length > 0) {
        const g = prev.groups.findIndex((grp) => grp.includes(last.cards[0] as number));
        const st = elimState(prev);
        prefer = st.stage === "sets" ? g : st.stage === "merge" ? st.cohorts.findIndex((c) => c.includes(g)) : -1;
      }
      // Undoing goes back to the heat itself, not to the break card before it.
      set({ elimPrefer: prefer, mode: "elim", elimNew: false, elimBreakSeen: pendingBreak(prev) });
      syncElim(false);
      if (last.kind === "heat") {
        const h = get().elimHeat;
        if (h && h.items.length === last.cards.length && h.items.every((i) => last.cards.includes(i))) {
          const out = new Set(last.out);
          set({ elimKept: last.cards.filter((i) => !out.has(i)) });
        }
      }
    },
    elimContinue: () => {
      const e = get().doc?.elim;
      if (!e) return;
      const key = pendingBreak(e);
      if (key === "") return;
      set({ elimBreakSeen: key });
      syncElim(false);
    },
    elimSkipToMerge: () => {
      const e = get().doc?.elim;
      if (!e || !canSkipToMerge(e)) return;
      withDoc((doc) => ({ ...doc, elim: skipToMerge(e, Date.now()) }));
      set({ elimPrefer: -1 });
      syncElim(false);
    },
    elimToFinal: () => {
      const e = get().doc?.elim;
      if (!e || !canGoToFinal(e)) return;
      withDoc((doc) => ({ ...doc, elim: goToFinal(e, Date.now()) }));
      set({ elimPrefer: -1, elimBreakSeen: "final" }); // straight to the final: no break first
      syncElim(false);
    },
    setElimTarget: (n) => {
      const e = get().doc?.elim;
      if (!e) return;
      const next = setElimTargetOf(e, n);
      if (next === e) return;
      withDoc((doc) => ({ ...doc, elim: next }));
      syncElim(true);
    },
    setElimHeatSize: (n) => {
      const e = get().doc?.elim;
      if (!e) return;
      const next = setHeatSize(e, n);
      if (next === e) return;
      withDoc((doc) => ({ ...doc, elim: next }));
      syncElim(true);
    },
    stopElim: () => {
      const { doc } = get();
      const e = doc?.elim;
      const first = e ? winners(e)[0] : undefined;
      set({
        mode: "loupe",
        elimNew: false,
        elimHeat: null,
        elimState: null,
        elimKept: [],
        elimShown: [],
        noting: false,
        ...(doc && first !== undefined ? { cursor: clampIndex(doc, first) } : {}),
      });
    },
    togglePeek: () => {
      const on = !get().peek;
      set({ peek: on });
      writePref(PEEK_KEY, on ? "1" : "0");
    },
    setPeekZoom: (z) => {
      const zoom = clampZoom(z);
      set({ peekZoom: zoom });
      writePref(PEEK_ZOOM_KEY, String(zoom));
    },
    // ---- Rounds ----
    startRounds: () => {
      const { doc, id } = get();
      if (!doc) return;
      const next = startFunnel(doc, Date.now());
      if (next !== doc) edit(next);
      const prefs = readRoundsPrefs(id);
      set({
        mode: "rounds",
        noting: false,
        inspect: -1,
        hover: -1,
        roundsRedo: [],
        roundsAnchor: {},
        roundsVisible: [],
        roundsRefused: null,
        roundsRows: prefs.rows,
        roundsFit: prefs.fit,
        roundsFocus: -1,
        roundsFinishedOnce: (doc.funnel?.finished ?? 0) > 0,
      });
      if (doc.items.some((it) => !(it.w > 0 && it.h > 0))) void fillSizes();
    },
    stopRounds: () => {
      set({ mode: "loupe", noting: false, hover: -1, roundsDialog: false });
      void saveNow();
    },
    roundsVote: (round, item, v, star) => {
      const { doc, roundsAnchor } = get();
      if (!doc?.funnel) return false;
      set({ roundsAnchor: { ...roundsAnchor, [round]: item } });
      const next = vote(doc, round, item, v, Date.now(), star);
      if (!next) {
        // Only Round 1 and the final have a like cap.
        if (v === 1 && (round === 1 || round === 4)) {
          const st = replayRounds(doc);
          const f = doc.funnel;
          const full = round === 1 ? st.count1 >= f.cap1 && st.v1[item] !== 1 : st.count4 >= f.cap4 && st.survives[item] === true && st.v4[item] !== 1;
          if (full) {
            set({ roundsRefused: { item, at: Date.now() } });
            showCapToast(0, 1, round === 1 ? f.cap1 : f.cap4);
          }
        }
        return false;
      }
      set({ roundsRedo: [], roundsRefused: null });
      edit(next);
      return true;
    },
    roundsVoteMany: (round, items, v, anchor, star) => {
      const { doc, roundsAnchor } = get();
      const f = doc?.funnel;
      if (!doc || !f || items.length === 0) return 0;
      const last = anchor ?? (items[items.length - 1] as number);
      const batch = Math.max(batchCounter + 1, nextBatch(doc));
      const r = voteMany(doc, round, items, v, Date.now(), batch, star);
      set({ roundsAnchor: { ...roundsAnchor, [round]: last } });
      if (r.applied.length > 0) {
        batchCounter = batch;
        set({ roundsRedo: [], roundsRefused: null });
        edit(r.doc);
      }
      if (r.refused.length > 0) {
        set({ roundsRefused: { item: r.refused[0] as number, at: Date.now() } });
        showCapToast(r.applied.length, r.refused.length, round === 1 ? f.cap1 : f.cap4);
      }
      return r.applied.length;
    },
    roundsRotate: (items, dir) => withDoc((doc) => rotateItems(doc, items, dir)),
    roundsActVisible: (what) => {
      const { doc, roundsVisible } = get();
      const f = doc?.funnel;
      if (!doc || !f || f.round < 1 || f.round > 4) return;
      get().roundsVoteMany(f.round as RoundNo, roundsVisible, what === "like" ? 1 : what === "dislike" ? -1 : 0);
    },
    setRoundsVisible: (items) => {
      const cur = get().roundsVisible;
      if (cur.length === items.length && cur.every((v, i) => v === items[i])) return;
      set({ roundsVisible: items });
    },
    roundsAct: (item, what) => {
      const { doc } = get();
      const f = doc?.funnel;
      if (!doc || !f || f.round < 1 || f.round > 4) return;
      const round = f.round as RoundNo;
      if (what === "super") {
        get().roundsVote(round, item, 1, true);
        return;
      }
      const v = voteForAct(round, what, markOf(replayRounds(doc), round, item));
      if (v !== null) get().roundsVote(round, item, v);
    },
    roundsUndo: () => {
      const { doc, roundsRedo } = get();
      if (!doc) return false;
      const u = undoVote(doc);
      if (!u) return false;
      set({ roundsRedo: [...roundsRedo, u.events] });
      edit(u.doc);
      return true;
    },
    roundsRedoVote: () => {
      const { doc, roundsRedo } = get();
      const e = roundsRedo[roundsRedo.length - 1];
      if (!doc || !e || e.length === 0) return false;
      set({ roundsRedo: roundsRedo.slice(0, -1) });
      edit(redoVote(doc, e));
      return true;
    },
    setRound: (n) =>
      withDoc((doc) => {
        const f = doc.funnel;
        if (!f || n < 1 || n > 5) return doc;
        const reached = Math.max(f.reached, n);
        return f.round === n && f.reached === reached ? doc : { ...doc, funnel: { ...f, round: n, reached } };
      }),
    setRoundsCap1: (n) =>
      withDoc((doc) => {
        const f = doc.funnel;
        if (!f) return doc;
        const liked = replayRounds(doc).count1;
        const cap = Math.max(liked, 1, Math.min(doc.items.length, Math.round(n)));
        return cap === f.cap1 ? doc : { ...doc, funnel: { ...f, cap1: cap } };
      }),
    roundsSeen: (pos) =>
      withDoc((doc) => {
        const f = doc.funnel;
        return f && pos > f.seen1 ? { ...doc, funnel: { ...f, seen1: pos } } : doc;
      }),
    roundsVisit: (key, round) =>
      withDoc((doc) => {
        const f = doc.funnel;
        const r = round ?? f?.round;
        if (!f || (r !== 2 && r !== 3)) return doc;
        const seen = r === 2 ? f.visited2 : f.visited3;
        if (seen.includes(key)) return doc;
        return { ...doc, funnel: r === 2 ? { ...f, visited2: [...seen, key] } : { ...f, visited3: [...seen, key] } };
      }),
    setRoundsSet: (key, round) => {
      set({ hover: -1, roundsFocus: -1 });
      withDoc((doc) => {
        const f = doc.funnel;
        const r = round ?? f?.round;
        if (!f || (r !== 2 && r !== 3)) return doc;
        const field = r === 2 ? "set2" : "set3";
        if ((f[field] ?? null) === key) return doc;
        const { [field]: _old, ...rest } = f;
        return { ...doc, funnel: key === null ? rest : { ...rest, [field]: key } };
      });
    },
    setRoundsChunks: (on) => {
      set({ roundsChunks: on });
      withDoc((doc) => {
        const f = doc.funnel;
        if (!f || (f.set2 == null && f.set3 == null)) return doc;
        const { set2: _a, set3: _b, ...rest } = f;
        return { ...doc, funnel: rest };
      });
    },
    setRoundsRows: (round, rows) => {
      const r = Math.min(MAX_ROWS, Math.max(1, Math.round(rows)));
      const s = get();
      const next = { rows: { ...s.roundsRows, [round]: r }, fit: { ...s.roundsFit, [round]: false } };
      set({ roundsRows: next.rows, roundsFit: next.fit });
      writeRoundsPrefs(s.id, next);
    },
    setRoundsFit: (round, on) => {
      const s = get();
      const fit = { ...s.roundsFit, [round]: on };
      set({ roundsFit: fit });
      writeRoundsPrefs(s.id, { rows: s.roundsRows, fit });
    },
    setRoundsEff: (rows) => {
      if (get().roundsEff !== rows) set({ roundsEff: rows });
    },
    setRoundsFocus: (item) => {
      if (get().roundsFocus !== item) set({ roundsFocus: item });
    },
    setRoundsDialog: (on) => {
      if (get().roundsDialog !== on) set({ roundsDialog: on });
    },
    adoptSizes: (server) => {
      const { doc } = get();
      if (!doc) return;
      let changed = false;
      const items = doc.items.map((it, i) => {
        const sv = server.items[i];
        if (!sv || sv.path !== it.path || (it.w > 0 && it.h > 0) || !(sv.w > 0 && sv.h > 0)) return it;
        changed = true;
        return { ...it, w: sv.w, h: sv.h };
      });
      if (changed) set({ doc: { ...doc, items } });
    },
    adoptFinished: (server) => {
      const f = server.funnel;
      set({ doc: server, roundsFinishedOnce: true, roundsRedo: [] });
      if (f && f.round !== 5) get().setRound(5);
    },
    finishRounds: async () => {
      const server = await finishRoundsCall();
      if (!server) return false;
      get().adoptFinished(server);
      return true;
    },

    toggleShoot: () => {
      const on = !get().shootOpen;
      set({ shootOpen: on });
      try {
        localStorage.setItem(SHOOT_KEY, on ? "1" : "0");
      } catch {
        // not remembered
      }
    },

    openDoc: (id, doc) => {
      lastRankAct = "answer";
      lineupAnchor = -1;
      set({
        ...initial,
        id,
        doc,
        mode: "loupe",
        cursor: clampIndex(doc, doc.items.findIndex((it) => it.state === NONE) >= 0 ? doc.items.findIndex((it) => it.state === NONE) : 0),
      });
    },
    closeSession: () => {
      lastRankAct = "answer";
      lineupAnchor = -1;
      set({ ...initial });
    },
    edit,
    adoptAnalysis: (server) => {
      const { doc } = get();
      if (doc) {
        set({ doc: mergeAnalysis(doc, server) });
        refreshShown();
      }
    },
    adoptSuggestions: (server) => {
      const { doc } = get();
      if (!doc) return;
      const next = applySuggestions(doc, server);
      if (next === doc) set({ suggestEmpty: true });
      else {
        set({ suggestEmpty: false });
        edit(next);
      }
    },
    markSaved: () => set({ dirty: false }),
    markDirty: () => set({ dirty: true }),
    setExportJob: (id) => set({ exportJobId: id }),

    setMode: (mode) => set({ mode, noting: false }),
    setCursor: (i) => {
      const { doc } = get();
      if (doc) set({ cursor: clampIndex(doc, i), noting: false });
    },
    step: (d) => {
      const { doc, cursor } = get();
      if (doc) set({ cursor: clampIndex(doc, cursor + d), noting: false });
    },
    burst: (d) => {
      const { doc, cursor } = get();
      if (doc)
        set({
          cursor: d > 0 ? nextBurst(doc, cursor) : prevBurst(doc, cursor),
          noting: false,
        });
    },
    goSetup: (setupId) => {
      const { doc } = get();
      if (!doc) return;
      const rows = setupId < 0 ? doc.items.map((_, i) => i) : (doc.setups.find((s) => s.id === setupId)?.items ?? []);
      const first = rows.find((i) => doc.items[i]?.state === NONE) ?? rows[0];
      set({ cursor: first ?? 0, mode: "loupe", noting: false });
    },
    markAt: (i, state) => withDoc((doc) => mark(doc, i, state)),
    decide: (i, state, advance = true) => {
      const { doc } = get();
      if (!doc || !doc.items[i]) return;
      remember([i]);
      edit(mark(doc, i, state));
      const { mode } = get();
      if (!advance || (mode !== "loupe" && mode !== "grid")) return;
      const next = nextUndecided(get().doc as Doc, i);
      if (next >= 0) set({ cursor: next, noting: false });
    },
    undoMark: () => {
      const { doc, undoMarks } = get();
      const last = undoMarks[undoMarks.length - 1];
      if (!doc || !last) return false;
      let next = doc;
      // Label definitions come back first, so the pictures' own labels can be restored under them.
      if (last.labelDefs) next = { ...next, labels: last.labelDefs.slice() };
      for (const c of last.changes) {
        if (next.items[c.i]?.path !== c.path) continue;
        next = mark(next, c.i, c.state);
        const labels = c.labels;
        if (labels) {
          const items = next.items.slice();
          items[c.i] = { ...(items[c.i] as Doc["items"][number]), labels: labels.slice() };
          next = { ...next, items };
        }
      }
      if (last.order) next = { ...next, order: last.order.slice() };
      lastRankAct = "answer";
      set({
        undoMarks: undoMarks.slice(0, -1),
        cursor: clampIndex(next, last.cursor),
        mode: last.mode,
        compareSet: last.compareSet,
        compareFocus: last.compareFocus,
        noting: false,
      });
      edit(next);
      return true;
    },
    starsAt: (i, n) => withDoc((doc) => setStars(doc, i, n)),
    noteAt: (i, note) => withDoc((doc) => setItemNote(doc, i, note)),
    sessionNote: (note) => withDoc((doc) => setSessionNote(doc, note)),
    setNoting: (noting) => set({ noting }),
    setTarget: (n) =>
      withDoc((doc) => {
        if (!(n >= 1 && n <= 500 && n !== doc.target)) return doc;
        const target = Math.round(n);
        // The final round's cap follows the target (SPEC Phase 27 §3.3).
        return { ...doc, target, ...(doc.funnel ? { funnel: { ...doc.funnel, cap4: target } } : {}) };
      }),
    acceptAll: () => withDoc(acceptAllSuggestions),
    dismissSuggestions: () => withDoc(clearSuggestions),
    setSuggestEmpty: (suggestEmpty) => set({ suggestEmpty }),

    setView: (v) => set((s) => ({ view: clampView({ ...s.view, ...v }) })),
    resetView: () => set({ view: FIT, zoomFace: false }),
    toggleFace: () => set((s) => ({ zoomFace: !s.zoomFace })),

    startCompare: (members) => {
      const { doc, cursor } = get();
      if (!doc || doc.items.length === 0) return;
      const set0 = (members && members.length > 0 ? members : defaultCompare(doc, cursor)).slice(0, MAX_COMPARE);
      const focus = Math.max(0, set0.indexOf(cursor));
      set({
        mode: "compare",
        compareSet: set0,
        compareFocus: focus,
        cursor: set0[focus] ?? cursor,
        noting: false,
      });
    },
    compareMove: (d) =>
      set((s) => {
        const focus = Math.max(0, Math.min(s.compareSet.length - 1, s.compareFocus + d));
        return { compareFocus: focus, cursor: s.compareSet[focus] ?? s.cursor };
      }),
    pickInCompare: () => {
      const { compareSet, compareFocus, doc } = get();
      const winner = compareSet[compareFocus];
      if (winner === undefined || !doc) return;
      const members = compareSet.slice();
      remember(members);
      edit(compareChoose(doc, members, winner));
      afterCompare(get().doc as Doc, members);
    },

    startNarrow: async () => {
      const { doc, id } = get();
      if (!doc) return;
      const pair = await engine().nextPair(id, doc);
      if (!pair.ok) return;
      set({
        mode: "narrow",
        pair,
        narrowAsked: 0,
        narrowTotal: pickedCount(doc) - doc.target,
        noting: false,
        zoomFace: false,
        view: FIT,
      });
    },
    narrowChoose: async (side) => {
      const { doc, pair, id } = get();
      if (!doc || !pair?.ok) return;
      const next = await engine().choose(id, doc, pair.a, pair.b, side === "a" ? pair.a : pair.b);
      if (get().doc !== doc) return; // the document changed while the engine answered
      edit(next);
      const after = get().doc as Doc;
      const nextQ = await engine().nextPair(id, after);
      if (nextQ.ok) set({ pair: nextQ, narrowAsked: get().narrowAsked + 1 });
      else set({ mode: "loupe", pair: null, narrowAsked: get().narrowAsked + 1 });
    },
    narrowUndo: async () => {
      const { doc, id } = get();
      if (!doc || doc.rounds.length === 0) return;
      const next = await engine().undo(id, doc);
      if (get().doc !== doc) return;
      edit(next);
      const pair = await engine().nextPair(id, get().doc as Doc);
      set({
        mode: "narrow",
        pair: pair.ok ? pair : null,
        narrowAsked: Math.max(0, get().narrowAsked - 1),
      });
    },
    stopNarrow: () => set({ mode: "loupe", pair: null }),

    startRank: (exact) => {
      const { doc } = get();
      if (!doc || doc.items.length === 0) return;
      let rank = liveRank(doc.rank);
      if (!rank || rank.prior.length !== doc.items.length) {
        if (exact === undefined) {
          set({ mode: "rank", rankQ: null, rankDone: false, noting: false });
          return;
        }
        // Setups first: each setup is ranked on its own, then the setups' tops
        // against each other; what earlier rankings settled is never asked again.
        const fresh = startRanking(doc, Date.now(), exact, carriedFor(doc), get().rankPool);
        // Pictures the carried orders place without a question are in the lists at once.
        const run = replay(fresh);
        rank = { ...fresh, ranked: run.ranked, inGroup: run.inGroup };
        rankCache = { rank, run };
        edit({ ...doc, rank });
      }
      showRank(rank, rankRun(rank));
      set({ mode: "rank", noting: false, zoomFace: false, view: FIT });
    },
    rankAnswer: (a) => {
      const { doc } = get();
      const rank = liveRank(doc?.rank);
      if (!doc || !rank) return;
      const run = rankRun(rank);
      if (!run.search || get().rankQ?.round) return;
      const next = rankAnswerRun(run, rank, a);
      const nextRank: Rank = {
        ...rank,
        answers: rank.answers + a,
        ranked: next.ranked,
        inGroup: next.inGroup,
      };
      rankCache = { rank: nextRank, run: next };
      edit({ ...doc, rank: nextRank });
      showRank(nextRank, next);
    },
    rankUndo: () => {
      const { doc } = get();
      const rank = liveRank(doc?.rank);
      if (!doc || !rank || rank.answers.length === 0) return;
      const answers = dropLastAnswer(rank.answers);
      const run = replay({ ...rank, answers });
      const nextRank: Rank = {
        ...rank,
        answers,
        ranked: run.ranked,
        inGroup: run.inGroup,
      };
      rankCache = { rank: nextRank, run };
      edit({ ...doc, rank: nextRank });
      showRank(nextRank, run);
    },
    stopRank: () => set({ mode: "loupe", rankQ: null, roundOrder: null }),
    rankSetup: (g) => {
      const first = get().doc;
      if (!first || first.items.length === 0) return;
      if (!liveRank(first.rank) || first.rank?.prior.length !== first.items.length) {
        // No ranking yet: start one as the start screen's recommendation would.
        const sizes = setupGroups(first).map((x) => x.length);
        get().startRank(defaultEach(first.target, sizes));
      }
      const { doc } = get();
      const rank = liveRank(doc?.rank);
      if (!doc || !rank) return;
      const run = rankRun(rank);
      if (!canSwitchSetup(run, rank, g)) {
        // Nothing to switch (already there, or done): just show the ranking.
        showRank(rank, run);
        set({ mode: "rank", noting: false, zoomFace: false, view: FIT });
        return;
      }
      const next = switchSetup(run, rank, g);
      const nextRank: Rank = { ...rank, answers: rank.answers + switchToken(g), ranked: next.ranked, inGroup: next.inGroup };
      rankCache = { rank: nextRank, run: next };
      edit({ ...doc, rank: nextRank });
      showRank(nextRank, next);
      set({ mode: "rank", noting: false, zoomFace: false, view: FIT });
    },
    setRankPool: (n) => {
      const pool = Math.max(2, Math.min(MAX_POOL, Math.round(n)));
      set({ rankPool: pool });
      const { doc } = get();
      const rank = liveRank(doc?.rank);
      if (!doc || !rank || poolOf(rank) === pool) return;
      // The pool only changes how the next question looks: the answers replay the same.
      const next: Rank = { ...rank, pool: pool > 2 ? pool : 0 };
      const run = rankRun(rank);
      rankCache = { rank: next, run };
      edit({ ...doc, rank: next });
      showRank(next, run);
    },
    moveRoundCard: (card, to) => {
      const { roundOrder, rankQ } = get();
      if (!roundOrder || !rankQ?.round || card > rankQ.round.free) return;
      const rest = roundOrder.filter((c) => c !== card);
      const at = Math.max(0, Math.min(rest.length, to));
      set({
        roundOrder: [...rest.slice(0, at), card, ...rest.slice(at)],
        roundSel: card,
      });
    },
    nudgeRoundCard: (dir) => {
      const { roundOrder, roundSel } = get();
      if (!roundOrder) return;
      const at = roundOrder.indexOf(roundSel);
      if (at < 0) return;
      get().moveRoundCard(roundSel, at + dir);
    },
    selectRoundCard: (card) => {
      const { rankQ } = get();
      if (rankQ?.round && card >= 0 && card <= rankQ.round.free) set({ roundSel: card });
    },
    submitRound: () => {
      const { doc, roundOrder, rankQ } = get();
      const rank = liveRank(doc?.rank);
      if (!doc || !rank || !roundOrder || !rankQ?.round) return;
      const run = rankRun(rank);
      const next = answerRound(run, rank, roundOrder);
      if (next === run) return;
      const nextRank: Rank = {
        ...rank,
        answers: rank.answers + roundToken(roundOrder),
        ranked: next.ranked,
        inGroup: next.inGroup,
      };
      rankCache = { rank: nextRank, run: next };
      edit({ ...doc, rank: nextRank });
      showRank(nextRank, next);
    },
    pickTopRanked: (n) => {
      const { doc } = get();
      if (!doc) return;
      const { doc: next, changed } = pickTop(doc, n);
      if (changed.length === 0) return;
      remember(changed);
      edit(next);
    },
    pickBestOfEachSetup: (k = 1) => {
      const { doc } = get();
      if (!doc) return;
      const { doc: next, changed } = pickBestOfEach(doc, k);
      if (changed.length === 0) return;
      remember(changed);
      edit(next);
    },
    resetRank: () => {
      const { doc, mode } = get();
      if (!doc?.rank) return;
      rankCache = null;
      edit({ ...doc, rank: null });
      set({
        rankQ: null,
        rankDone: false,
        mode: mode === "rank" ? "loupe" : mode,
      });
    },

    // ---- Free ranking, labels, the inspector (docs/specs/picks-free.md §4) ----
    setHover: (i) => {
      if (get().hover !== i) set({ hover: i });
    },
    actTarget: () => {
      const s = get();
      if (!s.doc) return -1;
      if (s.inspect >= 0) return s.inspect;
      if (s.hover >= 0 && s.hover < s.doc.items.length) return s.hover;
      return focusedItem(s);
    },
    shownList: () => shownOf(get()),
    togglePick: (items) => togglePickOrReject(items, PICKED),
    toggleReject: (items) => togglePickOrReject(items, REJECTED),
    toggleLabelOn: (items, id) => {
      const { doc } = get();
      if (!doc) return;
      const next = toggleLabel(doc, items, id);
      if (next === doc) return;
      remember(
        items.filter((i) => next.items[i] !== doc.items[i]),
        { labels: true },
      );
      edit(next);
    },
    addLabel: (name, color, applyTo) => {
      const { doc } = get();
      if (!doc) return "";
      const res = addLabelOf(doc, name, color);
      if (res.id === "") return "";
      const items = (applyTo ?? []).filter((i) => !!doc.items[i]);
      remember(items, { labels: true, labelDefs: true });
      edit(items.length > 0 ? setLabel(res.doc, items, res.id, true) : res.doc);
      return res.id;
    },
    editLabel: (id, patch) => {
      const { doc } = get();
      if (!doc) return;
      const next = editLabelOf(doc, id, patch);
      if (next === doc) return;
      remember([], { labelDefs: true });
      edit(next);
    },
    deleteLabel: (id) => {
      const { doc } = get();
      if (!doc) return;
      const next = deleteLabelOf(doc, id);
      if (next === doc) return;
      const carrying = doc.items.flatMap((it, i) => (hasLabel(it, id) ? [i] : []));
      remember(carrying, { labels: true, labelDefs: true });
      edit(next);
    },
    openLabelMenu: (items) => set({ labelMenu: { items } }),
    closeLabelMenu: () => set({ labelMenu: null }),
    moveItems: (items, before) => reorder((doc) => moveItemsOf(doc, items, before)),
    moveBy: (items, dir, within) => reorder((doc) => moveByOf(doc, items, dir, within)),
    moveToEdge: (items, edge, within) => reorder((doc) => moveToEdgeOf(doc, items, edge, within)),
    moveToPlace: (items, place, within) => reorder((doc) => moveToPlaceOf(doc, items, place, within)),
    useRankingOrder: () => reorder(clearOrder),

    lineupSize: readLineupSize(),
    startLineup: (filter) => {
      const { doc } = get();
      if (!doc) return;
      const f = filter ?? (pickedCount(doc) > 0 ? "picks" : "all");
      const first = lineupItemsOf(doc, f)[0] ?? -1;
      lineupAnchor = first;
      set({ mode: "lineup", lineupFilter: f, lineupFocus: first, lineupSel: [], lineupPlacing: false, noting: false });
    },
    setLineupFilter: (lineupFilter) => {
      const { doc, lineupFocus } = get();
      if (!doc) {
        set({ lineupFilter, lineupSel: [] });
        return;
      }
      const items = lineupItemsOf(doc, lineupFilter);
      const focus = items.includes(lineupFocus) ? lineupFocus : (items[0] ?? -1);
      lineupAnchor = focus;
      set({ lineupFilter, lineupSel: [], lineupFocus: focus });
    },
    setLineupSize: (px) => {
      const lineupSize = snapSize(px);
      set({ lineupSize });
      writePref(LINEUP_SIZE_KEY, String(lineupSize));
    },
    lineupSelect: (item, how) => {
      const items = lineupList(get());
      const at = items.indexOf(item);
      if (at < 0) return;
      const { lineupSel } = get();
      if (how === "only") {
        lineupAnchor = item;
        set({ lineupFocus: item, lineupSel: [item] });
      } else if (how === "toggle") {
        lineupAnchor = item;
        set({ lineupFocus: item, lineupSel: lineupSel.includes(item) ? lineupSel.filter((i) => i !== item) : [...lineupSel, item] });
      } else {
        const from = items.indexOf(items.includes(lineupAnchor) ? lineupAnchor : get().lineupFocus);
        const a = from < 0 ? at : from;
        set({ lineupFocus: item, lineupSel: items.slice(Math.min(a, at), Math.max(a, at) + 1) });
      }
    },
    lineupMoveFocus: (d, extend = false) => {
      const s = get();
      const items = lineupList(s);
      if (items.length === 0) return;
      const cur = Math.max(0, items.indexOf(focusedItem(s)));
      const to = Math.max(0, Math.min(items.length - 1, cur + d));
      const item = items[to] as number;
      if (!extend) {
        lineupAnchor = item;
        set({ lineupFocus: item, lineupSel: [] });
        return;
      }
      if (!items.includes(lineupAnchor)) lineupAnchor = items[cur] as number;
      const a = items.indexOf(lineupAnchor);
      set({ lineupFocus: item, lineupSel: items.slice(Math.min(a, to), Math.max(a, to) + 1) });
    },
    setLineupPlacing: (lineupPlacing) => set({ lineupPlacing }),
    lineupItems: () => lineupList(get()),

    openInspect: (item, list) => {
      const { doc } = get();
      if (!doc?.items[item]) return;
      const l = list ?? shownOf(get());
      set({ inspect: item, inspectList: l.includes(item) ? l.slice() : [item], inspectView: { zoom: 0, cx: 0.5, cy: 0.5 } });
    },
    closeInspect: () => set({ inspect: -1 }),
    inspectStep: (d) => {
      const { inspect, inspectList } = get();
      const n = inspectList.length;
      if (n === 0) return;
      const at = inspectList.indexOf(inspect);
      const to = (((at < 0 ? 0 : at) + d) % n + n) % n;
      set({ inspect: inspectList[to] as number, inspectView: { zoom: 0, cx: 0.5, cy: 0.5 } });
    },
    setInspectView: (v) => {
      const cur = get().inspectView;
      const unit = (x: number | undefined, old: number) => (x === undefined || !Number.isFinite(x) ? old : Math.max(0, Math.min(1, x)));
      let zoom = cur.zoom;
      if (v.zoom !== undefined && Number.isFinite(v.zoom)) zoom = v.zoom <= 0 ? 0 : Math.max(1 / 64, Math.min(INSPECT_MAX_ZOOM, v.zoom));
      set({ inspectView: { zoom, cx: unit(v.cx, cur.cx), cy: unit(v.cy, cur.cy) } });
    },

    handleKey: (key, mods = {}) => {
      const s = get();
      const doc = s.doc;
      if (!doc || s.mode === "start") return false;
      const k = key.length === 1 ? key.toLowerCase() : key;
      if (mods.ctrl) {
        if (k === "z" && s.mode === "rounds") {
          if (s.roundsDialog) return false;
          return mods.shift ? s.roundsRedoVote() : s.roundsUndo();
        }
        if (k === "z" && s.mode === "narrow") {
          void s.narrowUndo();
          return true;
        }
        if (k === "z" && s.mode === "rank") {
          if (lastRankAct === "mark" && s.undoMarks.length > 0 && s.undoMark()) return true;
          s.rankUndo();
          return true;
        }
        if (k === "z") return s.undoMark();
        if (k === "a" && s.mode === "lineup" && s.inspect < 0) {
          set({ lineupSel: lineupList(s).slice() });
          return true;
        }
        return false;
      }

      if (s.mode === "rounds") return roundsKeys(s, k, !!mods.shift);
      if (s.inspect >= 0) return inspectKey(s, k, mods);
      if (s.mode === "elim" && s.elimNew) return elimKey(s, k, !!mods.shift);
      const free = freeKey(s, k, !!mods.shift);
      if (free !== undefined) return free;
      if (s.mode === "lineup") return lineupKey(s, k, !!mods.shift);

      if (s.mode === "elim") return elimKey(s, k, !!mods.shift);

      if (s.mode === "rank" && s.rankQ?.round) {
        const order = s.roundOrder ?? [];
        switch (k) {
          case "ArrowLeft":
          case "ArrowUp":
            s.nudgeRoundCard(-1);
            return true;
          case "ArrowRight":
          case "ArrowDown":
            s.nudgeRoundCard(1);
            return true;
          case "Enter":
            s.submitRound();
            return true;
          case "u":
          case "Backspace":
            s.rankUndo();
            return true;
          case "Escape":
            s.stopRank();
            return true;
          default:
            if (/^[1-6]$/.test(k)) {
              const c = order[Number(k) - 1];
              if (c !== undefined) s.selectRoundCard(c);
              return true;
            }
            return false;
        }
      }

      if (s.mode === "rank") {
        switch (k) {
          case "ArrowLeft":
            s.rankAnswer("b");
            return true;
          case "ArrowRight":
            s.rankAnswer("w");
            return true;
          case "ArrowDown":
          case "=":
            s.rankAnswer("s");
            return true;
          case "u":
          case "Backspace":
            s.rankUndo();
            return true;
          case "z":
            s.toggleFace();
            return true;
          case "Escape":
            s.stopRank();
            return true;
          default:
            return false;
        }
      }

      if (s.mode === "narrow") {
        switch (k) {
          case "ArrowLeft":
            void s.narrowChoose("a");
            return true;
          case "ArrowRight":
            void s.narrowChoose("b");
            return true;
          case "u":
          case "Backspace":
            void s.narrowUndo();
            return true;
          case "z":
            s.toggleFace();
            return true;
          case "Escape":
            s.stopNarrow();
            return true;
          default:
            return false;
        }
      }

      const compare = s.mode === "compare";
      const target = compare ? (s.compareSet[s.compareFocus] ?? s.cursor) : s.cursor;
      switch (k) {
        case "ArrowLeft":
          if (compare) s.compareMove(-1);
          else s.step(-1);
          return true;
        case "ArrowRight":
          if (compare) s.compareMove(1);
          else s.step(1);
          return true;
        case "ArrowUp":
          if (compare) return false;
          s.burst(-1);
          return true;
        case "ArrowDown":
          if (compare) return false;
          s.burst(1);
          return true;
        case "p":
          if (compare) s.pickInCompare();
          else s.decide(target, PICKED, !mods.shift);
          return true;
        case "x":
          s.decide(target, REJECTED, !compare && !mods.shift);
          return true;
        case "u":
          s.markAt(target, NONE);
          return true;
        case "0":
        case "1":
        case "2":
        case "3":
        case "4":
        case "5":
          s.starsAt(target, Number(k));
          return true;
        case "c":
          if (compare) s.setMode("loupe");
          else s.startCompare();
          return true;
        case "n":
          s.setNoting(true);
          return true;
        case "z":
          s.toggleFace();
          return true;
        case "g":
          s.setMode(s.mode === "grid" ? "loupe" : "grid");
          return true;
        case "s":
          s.toggleShoot();
          return true;
        case "r":
          s.startRank();
          return true;
        case "e":
          s.startElimMode();
          return true;
        case "w":
          s.startRounds();
          return true;
        case " ":
          if (compare) return false;
          s.decide(s.cursor, PICKED, false);
          s.burst(1);
          return true;
        case "Escape":
          if (s.noting) s.setNoting(false);
          else if (s.mode !== "loupe") s.setMode("loupe");
          else return false;
          return true;
        default:
          return false;
      }
    },
  };
});

/** Dev handle for QA scripts (like window.__edit). */
if (import.meta.env.DEV && typeof window !== "undefined") (window as unknown as { __picks?: typeof usePicks }).__picks = usePicks;

// ---- bridge (workspace) ----

export interface PicksBridgeValues extends Record<string, unknown> {
  id: string;
  doc: Doc | null;
  mode: Mode;
  cursor: number;
  compareSet: number[];
  compareFocus: number;
  view: View;
  zoomFace: boolean;
  noting: boolean;
  pair: Pair | null;
  narrowAsked: number;
  narrowTotal: number;
  suggestEmpty: boolean;
  rankQ: Question | null;
  rankDone: boolean;
  roundOrder: number[] | null;
  roundSel: number;
  elimHeat: Heat | null;
  elimState: ElimState | null;
  elimKept: number[];
  elimFocus: number;
  elimPrefer: number;
  elimNew: boolean;
  elimBreakSeen: string;
  peek: boolean;
  peekZoom: number;
  lineupFilter: LineupFilter;
  lineupSize: number;
  lineupFocus: number;
  lineupSel: number[];
  lineupPlacing: boolean;
  inspect: number;
  inspectList: number[];
  inspectView: InspectView;
  elimShown: number[];
  roundsChunks: boolean;
  roundsRows: Record<number, number>;
  roundsFit: Record<number, boolean>;
}

export function pickPicksValues(s: PicksState): PicksBridgeValues {
  return {
    id: s.id,
    doc: s.doc,
    mode: s.mode,
    cursor: s.cursor,
    compareSet: s.compareSet,
    compareFocus: s.compareFocus,
    view: s.view,
    zoomFace: s.zoomFace,
    noting: s.noting,
    pair: s.pair,
    narrowAsked: s.narrowAsked,
    narrowTotal: s.narrowTotal,
    suggestEmpty: s.suggestEmpty,
    rankQ: s.rankQ,
    rankDone: s.rankDone,
    roundOrder: s.roundOrder,
    roundSel: s.roundSel,
    elimHeat: s.elimHeat,
    elimState: s.elimState,
    elimKept: s.elimKept,
    elimFocus: s.elimFocus,
    elimPrefer: s.elimPrefer,
    elimNew: s.elimNew,
    elimBreakSeen: s.elimBreakSeen,
    peek: s.peek,
    peekZoom: s.peekZoom,
    lineupFilter: s.lineupFilter,
    lineupSize: s.lineupSize,
    lineupFocus: s.lineupFocus,
    lineupSel: s.lineupSel,
    lineupPlacing: s.lineupPlacing,
    inspect: s.inspect,
    inspectList: s.inspectList,
    inspectView: s.inspectView,
    elimShown: s.elimShown,
    roundsChunks: s.roundsChunks,
    roundsRows: s.roundsRows,
    roundsFit: s.roundsFit,
  };
}

/** What a part window may do on the host. Panels that pick files or start jobs aren't poppable. */
export const BRIDGED_ACTIONS = [
  "setCursor",
  "goSetup",
  "markAt",
  "decide",
  "undoMark",
  "noteAt",
  "sessionNote",
  "starsAt",
  "setMode",
  "setNoting",
  "startElimMode",
  "elimToggle",
  "elimAll",
  "elimMoveFocus",
  "elimChoose",
  "submitHeat",
  "elimUndo",
  "elimContinue",
  "elimSkipToMerge",
  "elimToFinal",
  "setElimTarget",
  "setElimHeatSize",
  "stopElim",
  "togglePeek",
  "setPeekZoom",
  "togglePick",
  "toggleReject",
  "toggleLabelOn",
  "editLabel",
  "deleteLabel",
  "moveItems",
  "moveBy",
  "moveToEdge",
  "moveToPlace",
  "useRankingOrder",
  "startLineup",
  "setLineupFilter",
  "setLineupSize",
  "lineupSelect",
  "lineupMoveFocus",
  "setLineupPlacing",
  "openInspect",
  "closeInspect",
  "inspectStep",
  "setInspectView",
  "startRounds",
  "stopRounds",
  "roundsVote",
  "roundsVoteMany",
  "roundsRotate",
  "roundsActVisible",
  "roundsAct",
  "roundsUndo",
  "roundsRedoVote",
  "setRound",
  "setRoundsCap1",
  "roundsSeen",
  "roundsVisit",
  "setRoundsSet",
  "setRoundsChunks",
  "setRoundsRows",
  "setRoundsFit",
] as const;

// Remembers the mode a session is in, so it opens there next time (SPEC §13: the wall is the default). Opening a
// session or swapping its document in the same update isn't "leaving" it.
usePicks.subscribe((s, prev) => {
  if (s.id === "" || s.id !== prev.id || s.mode === prev.mode || s.mode === "start" || s.doc !== prev.doc) return;
  writeRoundsPrefs(s.id, { mode: s.mode });
});
