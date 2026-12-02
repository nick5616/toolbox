/**
 * The Picks store (Phase 23): the open session's document, where the loupe is,
 * compare and narrow state, and the keyboard map. Panels and the stage read it
 * (Phase 11 workspace pattern); the window with the tool hosts it and part
 * windows hold replicas whose listed actions run on the host. Saving lives in
 * `save.ts` and never runs in a replica.
 */
import { create } from "zustand";
import { engine } from "./adapter";
import type { ElimOptions, ElimState, Heat } from "./elim";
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
  type Doc,
  type Pair,
  type View,
} from "./logic";

export { MODULE_ID } from "./logic";

export type Mode = "start" | "loupe" | "grid" | "compare" | "narrow" | "rank" | "elim";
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

/** Decisions Ctrl+Z can take back. */
export const MAX_UNDO = 200;

/** One decision as Ctrl+Z restores it: the states it changed, and where the loupe was. */
export interface MarkUndo {
  changes: { i: number; path: string; state: Doc["items"][number]["state"] }[];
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
  /** Ranks setup `g` next (an unfinished setup, before the merge; Undo takes the switch back). FOUNDATION STUB: WP-A implements. */
  rankSetup: (g: number) => void;

  // ---- Elimination (docs/specs/picks-elimination.md §3; FOUNDATION STUBS: WP-A implements) ----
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
  handleKey: (key: string, mods?: { ctrl?: boolean; shift?: boolean }) => boolean;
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

export const usePicks = create<PicksState>((set, get) => {
  /** Applies an edit to the open document. */
  const edit = (next: Doc) => {
    const { doc } = get();
    if (!doc || next === doc) return;
    set({ doc: next, dirty: true });
  };
  const withDoc = (f: (doc: Doc) => Doc) => {
    const { doc } = get();
    if (doc) edit(f(doc));
  };
  /** Remembers the current states of `indexes` (and the view) for Ctrl+Z. */
  const remember = (indexes: readonly number[]) => {
    const s = get();
    const doc = s.doc;
    if (!doc) return;
    const changes = indexes.flatMap((i) => {
      const it = doc.items[i];
      return it ? [{ i, path: it.path, state: it.state }] : [];
    });
    const entry: MarkUndo = {
      changes,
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

  /** Shows the ranking's current question; the loupe's cursor follows the picture being placed. */
  const showRank = (rank: Rank, run: Run) => {
    const doc = get().doc;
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

  return {
    ...initial,
    shootOpen: readShootPref(),
    peek: true,
    peekZoom: 3,
    // FOUNDATION STUBS (WP-A implements).
    startElimMode: () => set({ mode: "elim", elimNew: true, noting: false }),
    newElim: () => undefined,
    elimToggle: () => undefined,
    elimAll: () => undefined,
    elimMoveFocus: () => undefined,
    elimChoose: () => undefined,
    submitHeat: () => undefined,
    elimUndo: () => undefined,
    elimContinue: () => undefined,
    elimSkipToMerge: () => undefined,
    elimToFinal: () => undefined,
    setElimTarget: () => undefined,
    setElimHeatSize: () => undefined,
    stopElim: () => set({ mode: "loupe" }),
    togglePeek: () => set({ peek: !get().peek }),
    setPeekZoom: (z) => set({ peekZoom: Math.min(8, Math.max(1, z)) }),
    toggleShoot: () => {
      const on = !get().shootOpen;
      set({ shootOpen: on });
      try {
        localStorage.setItem(SHOOT_KEY, on ? "1" : "0");
      } catch {
        // not remembered
      }
    },

    openDoc: (id, doc) =>
      set({
        ...initial,
        id,
        doc,
        mode: "loupe",
        cursor: clampIndex(doc, doc.items.findIndex((it) => it.state === NONE) >= 0 ? doc.items.findIndex((it) => it.state === NONE) : 0),
      }),
    closeSession: () => set({ ...initial }),
    edit,
    adoptAnalysis: (server) => {
      const { doc } = get();
      if (doc) set({ doc: mergeAnalysis(doc, server) });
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
      for (const c of last.changes) if (next.items[c.i]?.path === c.path) next = mark(next, c.i, c.state);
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
    setTarget: (n) => withDoc((doc) => (n >= 1 && n <= 500 && n !== doc.target ? { ...doc, target: Math.round(n) } : doc)),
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

    handleKey: (key, mods = {}) => {
      const s = get();
      const doc = s.doc;
      if (!doc || s.mode === "start") return false;
      const k = key.length === 1 ? key.toLowerCase() : key;
      if (mods.ctrl) {
        if (k === "z" && s.mode === "narrow") {
          void s.narrowUndo();
          return true;
        }
        if (k === "z" && s.mode === "rank") {
          s.rankUndo();
          return true;
        }
        if (k === "z") return s.undoMark();
        return false;
      }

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
  };
}

/** What a part window may do on the host. Panels that pick files or start jobs aren't poppable. */
export const BRIDGED_ACTIONS = ["setCursor", "goSetup", "markAt", "decide", "undoMark", "noteAt", "sessionNote", "starsAt", "setMode", "setNoting"] as const;
