/**
 * Elimination (docs/specs/picks-elimination.md): every setup is a cohort,
 * halved set round by set round down to its share; then the sets merge into
 * bigger cohorts that cut less each round, until a final lets the target
 * through. Pure logic (no React, no services, no clock but `now` arguments).
 *
 * The document keeps the cohorts, the target, the heat size and a log of
 * judged heats and jumps; everything else is derived by replaying the log,
 * so Undo drops the last entry.
 *
 * FOUNDATION STUB: the interface is frozen; WP-A implements the bodies.
 */
import { PicksElimKind, type PicksElimEntry, type PicksElimination } from "@/lib/api";
// logic.ts imports this file too: use its values only inside functions.
import type { Doc } from "./logic";

export const ELIM_VERSION = 1;
export const MIN_HEAT = 6;
export const MAX_HEAT = 48;
export const DEFAULT_HEAT = 24;
export const HEAT_SIZES = [12, 24, 36, 48] as const;
/** Shares add up to about this many times the target, so the merge has room. */
export const MERGE_FACTOR = 4;

export type ElimEntry = Omit<PicksElimEntry, "cards" | "out"> & { cards: number[]; out: number[] };
/** An elimination with its lists never null. */
export type Elim = Omit<PicksElimination, "groups" | "setups" | "entries"> & {
  groups: number[][];
  setups: number[];
  entries: ElimEntry[];
};

export function normalizeElim(e: PicksElimination | null | undefined): Elim | null {
  if (!e) return null;
  return {
    ...e,
    groups: (e.groups ?? []).map((g) => g ?? []),
    setups: e.setups ?? [],
    entries: (e.entries ?? []).map((x) => ({ ...x, kind: x.kind || PicksElimKind.ElimHeatKind, cards: x.cards ?? [], out: x.out ?? [] })),
  };
}

const todo = (name: string): never => {
  throw new Error(`elim.${name}: not implemented`);
};

export interface ElimOptions {
  target: number;
  heatSize: number;
  leaveOutRejected: boolean;
}

/** The cohorts: every setup's items in shooting order (empty ones dropped), then the ungrouped ones; rejected left out when asked. */
export function elimGroups(_doc: Doc, _leaveOutRejected: boolean): { groups: number[][]; setups: number[] } {
  return todo("elimGroups");
}

/** A new elimination (target and heat size clamped). */
export function startElim(_doc: Doc, _o: ElimOptions, _now: number): Elim {
  return todo("startElim");
}

/** Start-screen estimate from group sizes: [total, after the sets, after each merge round…, target], e.g. [1284, 80, 40, 27, 20]. */
export function planFor(_sizes: readonly number[], _target: number): number[] {
  return todo("planFor");
}

export type ElimStage = "sets" | "merge" | "final" | "done";

export interface GroupState {
  /** Group index. */
  g: number;
  /** Doc.Setups index or -1. */
  setup: number;
  /** Pictures at start. */
  size: number;
  /** Pictures still in. */
  alive: number;
  /** What it brings to the merge. */
  share: number;
  /** The set round under way (1-based: rounds done + 1). */
  round: number;
  /** Some heats of its current round are judged. */
  midRound: boolean;
  /** Down to its share (or skipped to merging). */
  settled: boolean;
}

export interface ElimState {
  stage: ElimStage;
  /** Everyone still in, pool order (groups concatenated). */
  alive: number[];
  groups: GroupState[];
  /** The merge round under way (1-based; 0 in the sets stage). */
  mergeRound: number;
  /** Merge stage: this round's cohorts as group indexes. */
  cohorts: number[][];
  /** The group of the last judged sets-stage heat (-1 = none). */
  lastGroup: number;
  /** [total, after the sets (once done), after each merge round…, now]. */
  journey: number[];
}

export function elimState(_e: Elim): ElimState {
  return todo("elimState");
}

export interface Heat {
  stage: "sets" | "merge" | "final";
  /** The group's set round, or the merge round (final: the merge round it replaces). */
  round: number;
  /** Sets: group index; merge/final: index into ElimState.cohorts (final: 0). */
  cohort: number;
  /** 1-based heat within the cohort's round. */
  index: number;
  /** Heats in the cohort's round. */
  count: number;
  /** The cards, pool order. */
  items: number[];
  /** Keep about this many of them (final: the target). */
  quota: number;
  /** The cohort's (sets) or the whole round's (merge) pictures at its start. */
  roundSize: number;
  /** …and how many it keeps in total. */
  roundKeep: number;
}

/** The heat to judge now (null when done). `prefer` (a group in the sets stage, a cohort in a merge round) is used when it has heats left. */
export function nextHeat(_e: Elim, _prefer?: number): Heat | null {
  return todo("nextHeat");
}

/** "" when `kept` can be submitted for `heat`; otherwise why not, in plain words. */
export function judgeProblem(_e: Elim, _heat: Heat, _kept: readonly number[]): string {
  return todo("judgeProblem");
}

/** Appends the heat (cards = heat.items, out = the rest). After the final, done = now. Returns e unchanged on a problem. */
export function judgeHeat(_e: Elim, _heat: Heat, _kept: readonly number[], _now: number): Elim {
  return todo("judgeHeat");
}

/** Drops the last entry (a heat or a jump) and clears done. */
export function undoEntry(_e: Elim): Elim {
  return todo("undoEntry");
}

/** In the sets stage with no group mid-round. */
export function canSkipToMerge(_e: Elim): boolean {
  return todo("canSkipToMerge");
}

export function skipToMerge(_e: Elim, _now: number): Elim {
  return todo("skipToMerge");
}

/** In the merge stage at a round's start, and that round isn't already the final. */
export function canGoToFinal(_e: Elim): boolean {
  return todo("canGoToFinal");
}

export function goToFinal(_e: Elim, _now: number): Elim {
  return todo("goToFinal");
}

/** 1..alive. */
export function setTarget(_e: Elim, _n: number): Elim {
  return todo("setTarget");
}

/** MIN_HEAT..MAX_HEAT, from the next heat on. */
export function setHeatSize(_e: Elim, _n: number): Elim {
  return todo("setHeatSize");
}

/** The winners (everyone alive once done, else []). */
export function winners(_e: Elim): number[] {
  return todo("winners");
}

/** winners → picked; the rest of the groups → "not this one" unless rejected; nothing else changes. Returns the items it changed. */
export function applyResult(_doc: Doc, _e: Elim): { doc: Doc; changed: number[] } {
  return todo("applyResult");
}
