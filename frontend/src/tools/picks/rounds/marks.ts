/**
 * What a tile shows and what a click or key sends in each round (SPEC Phase 27 §4.1, §15). Pure.
 * Rounds 1 and 4 are "like" walls, Round 2 is a "good" wall (the same marks as like with other words: only what you
 * mark goes on), Round 3 is a "keep" wall where everything starts kept.
 */
import type { FunnelState, RoundNo, Vote } from "../rounds";

export type WallMode = "like" | "good" | "keep";

/** The mark of an item in a round: 1 liked / good / kept, −1 disliked / not / cut, 0 not decided (Round 3: kept is 1). */
export function markOf(st: FunnelState, round: RoundNo, item: number): Vote {
  if (round === 1) return (st.v1[item] ?? 0) as Vote;
  if (round === 2) return (st.v2[item] ?? 0) as Vote;
  if (round === 3) return st.v3[item] === -1 ? -1 : 1;
  return (st.v4[item] ?? 0) as Vote;
}

/** The vote a click on a half sends, or null for nothing to do. Clicking the half that is already on clears it. */
export function voteFor(mode: WallMode, side: "left" | "right", mark: number): Vote | null {
  if (mode === "keep") {
    if (side === "left") return mark === -1 ? 1 : null;
    return mark === -1 ? 0 : -1;
  }
  if (side === "left") return mark === 1 ? 0 : 1;
  return mark === -1 ? 0 : -1;
}

/**
 * The mark a drag or a Shift+click range paints, decided by the half it starts on: the click's vote, and in the
 * flaws round "keep" on a kept photo still paints keep (it un-cuts what the drag crosses).
 */
export function paintValue(mode: WallMode, side: "left" | "right", mark: number): Vote {
  return voteFor(mode, side, mark) ?? 1;
}

/** What a tile shows for a pending (painted, not yet applied) vote. */
export function markAfter(mode: WallMode, v: Vote): -1 | 0 | 1 {
  return mode === "keep" ? (v === -1 ? -1 : 1) : v;
}

/** The vote the A / D / S keys send (A and D set, never toggle). */
export function voteForAct(round: RoundNo, what: "like" | "dislike" | "clear", mark: number): Vote | null {
  if (round === 3) {
    if (what === "like") return mark === -1 ? 1 : null;
    if (what === "dislike") return mark === -1 ? null : -1;
    return mark === -1 ? 0 : null;
  }
  if (what === "like") return mark === 1 ? null : 1;
  if (what === "dislike") return mark === -1 ? null : -1;
  return mark === 0 ? null : 0;
}

/** The word for a mark, for tooltips and aria-labels. */
export function markWord(mode: WallMode, mark: number): string {
  if (mode === "keep") return mark === -1 ? "cut" : "kept";
  if (mode === "good") return mark === 1 ? "good" : mark === -1 ? "not" : "not decided";
  return mark === 1 ? "liked" : mark === -1 ? "disliked" : "not decided";
}
