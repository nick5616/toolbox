/**
 * Rounds (SPEC Phase 27 §2–§3): the three-round funnel. The replay rules are the ones in
 * modules/picks/funnel.go; both sides read core/testdata/picks-rounds.json. Pure (no React, no store).
 * FROZEN signatures (W0); W2 builds the bodies.
 */
import type { PicksFunnelEvent } from "@/lib/api";
import type { Doc } from "./logic";

export const FUNNEL_VERSION = 1;
export const DEFAULT_CAP1 = 400;
/** Photos per plain chunk when there are no setups. */
export const CHUNK_SIZE = 30;

export type Vote = -1 | 0 | 1;
export type RoundNo = 1 | 2 | 3;
/** The round on screen: 1–3, or 4 = the report. */
export type Screen = 1 | 2 | 3 | 4;

/** What the votes come to (Go FunnelState). Arrays are by item index. */
export interface FunnelState {
  v1: Vote[];
  v2: Vote[];
  v3: Vote[];
  liked1: boolean[];
  survives: boolean[];
  picked3: boolean[];
  count1: number;
  count2: number;
  count3: number;
}

/** A set of the funnel (Go FunnelSet): a setup, "Not grouped" (key −1) or a plain chunk (key −1000 − n). */
export interface FunnelSet {
  key: number;
  name: string;
  /** Shooting order. */
  items: number[];
}

/** Replays the funnel's events (§3.2). A doc without a funnel gives an all-zero state. */
export function replayRounds(doc: Doc): FunnelState {
  void doc;
  throw new Error("W2: replayRounds not built");
}

/** The doc with a funnel started (cap1 400, cap3 = target, round 1, reached 1, seen1 −1); unchanged if it has one. */
export function startFunnel(doc: Doc, nowMs: number): Doc {
  void doc; void nowMs;
  throw new Error("W2: startFunnel not built");
}

/**
 * The doc with one more vote (T = nowMs − started), or null when the replay would ignore it (over a cap, a photo not
 * eligible in that round, or no change). The UI shows the cap refusal when this returns null for a like.
 */
export function vote(doc: Doc, round: RoundNo, item: number, v: Vote, nowMs: number): Doc | null {
  void doc; void round; void item; void v; void nowMs;
  throw new Error("W2: vote not built");
}

/** The doc without its last event, and the event (for redo); null when there is none. */
export function undoVote(doc: Doc): { doc: Doc; event: PicksFunnelEvent } | null {
  void doc;
  throw new Error("W2: undoVote not built");
}

/** The doc with `event` pushed back (redo). */
export function redoVote(doc: Doc, event: PicksFunnelEvent): Doc {
  void doc; void event;
  throw new Error("W2: redoVote not built");
}

/** The sets in shooting order (§3.4; Go FunnelSets): chunks when asked or when the doc has no setups. */
export function setsOf(doc: Doc, chunks?: boolean): FunnelSet[] {
  void doc; void chunks;
  throw new Error("W2: setsOf not built");
}

/**
 * The photos a round shows, in shooting order: round 1 every item; round 2 the Round 1 likes of the set `setKey`;
 * round 3 every survivor.
 */
export function roundItems(doc: Doc, st: FunnelState, round: RoundNo, setKey?: number, chunks?: boolean): number[] {
  void doc; void st; void round; void setKey; void chunks;
  throw new Error("W2: roundItems not built");
}

/** The default rows per screen: clamp(round(viewportH / 240), 2, 6). */
export function defaultRows(viewportH: number): number {
  void viewportH;
  throw new Error("W2: defaultRows not built");
}

/** Fit: the fewest rows per screen (≤ 8) at which every photo fits on one screen, or null if none does. */
export function fitRows(aspects: readonly number[], width: number, viewportH: number): number | null {
  void aspects; void width; void viewportH;
  throw new Error("W2: fitRows not built");
}

/** The aspect (w / h) the wall uses for an item: its size, else 3:2. */
export function aspectOf(doc: Doc, item: number): number {
  void doc; void item;
  throw new Error("W2: aspectOf not built");
}
