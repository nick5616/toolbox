/**
 * The Picks store (Phase 23): the open session's document, where the loupe is,
 * compare and narrow state, and the keyboard map. Panels and the stage read it
 * (Phase 11 workspace pattern); the window with the tool hosts it and part
 * windows hold replicas whose listed actions run on the host. Saving lives in
 * `save.ts` and never runs in a replica.
 */
import { create } from "zustand";
import { engine } from "./adapter";
import { answer as rankAnswerRun, carriedFor, isDone, liveRank, pickBestOfEach, pickTop, questionOf, replay, startRanking, type Answer, type Question, type Rank, type Run } from "./rank";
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

export type Mode = "start" | "loupe" | "grid" | "compare" | "narrow" | "rank";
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
  stopRank: () => void;
  /** Picks the top `n` of the ranking across setups (Ctrl+Z takes it back). */
  pickTopRanked: (n: number) => void;
  /** Picks the best `k` of every setup's ranking (Ctrl+Z takes it back). */
  pickBestOfEachSetup: (k?: number) => void;
  /** Throws the ranking away. */
  resetRank: () => void;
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
};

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
    const entry: MarkUndo = { changes, cursor: s.cursor, mode: s.mode, compareSet: s.compareSet, compareFocus: s.compareFocus };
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
    set({ rankQ: q, rankDone: isDone(run), cursor: q && doc ? clampIndex(doc, q.item) : get().cursor, view: FIT, zoomFace: get().zoomFace });
  };

  return {
    ...initial,
    shootOpen: readShootPref(),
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
      set({ ...initial, id, doc, mode: "loupe", cursor: clampIndex(doc, doc.items.findIndex((it) => it.state === NONE) >= 0 ? doc.items.findIndex((it) => it.state === NONE) : 0) }),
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
      if (doc) set({ cursor: d > 0 ? nextBurst(doc, cursor) : prevBurst(doc, cursor), noting: false });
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
      set({ undoMarks: undoMarks.slice(0, -1), cursor: clampIndex(next, last.cursor), mode: last.mode, compareSet: last.compareSet, compareFocus: last.compareFocus, noting: false });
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
      set({ mode: "compare", compareSet: set0, compareFocus: focus, cursor: set0[focus] ?? cursor, noting: false });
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
      set({ mode: "narrow", pair, narrowAsked: 0, narrowTotal: pickedCount(doc) - doc.target, noting: false, zoomFace: false, view: FIT });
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
      set({ mode: "narrow", pair: pair.ok ? pair : null, narrowAsked: Math.max(0, get().narrowAsked - 1) });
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
        const fresh = startRanking(doc, Date.now(), exact, carriedFor(doc));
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
      if (!run.search) return;
      const next = rankAnswerRun(run, rank, a);
      const nextRank: Rank = { ...rank, answers: rank.answers + a, ranked: next.ranked, inGroup: next.inGroup };
      rankCache = { rank: nextRank, run: next };
      edit({ ...doc, rank: nextRank });
      showRank(nextRank, next);
    },
    rankUndo: () => {
      const { doc } = get();
      const rank = liveRank(doc?.rank);
      if (!doc || !rank || rank.answers.length === 0) return;
      const answers = rank.answers.slice(0, -1);
      const run = replay({ ...rank, answers });
      const nextRank: Rank = { ...rank, answers, ranked: run.ranked, inGroup: run.inGroup };
      rankCache = { rank: nextRank, run };
      edit({ ...doc, rank: nextRank });
      showRank(nextRank, run);
    },
    stopRank: () => set({ mode: "loupe", rankQ: null }),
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
      set({ rankQ: null, rankDone: false, mode: mode === "rank" ? "loupe" : mode });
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
  };
}

/** What a part window may do on the host. Panels that pick files or start jobs aren't poppable. */
export const BRIDGED_ACTIONS = ["setCursor", "goSetup", "markAt", "decide", "undoMark", "noteAt", "sessionNote", "starsAt", "setMode", "setNoting"] as const;
