/** The version being edited: its history (undo), and what each edit does to it. */
import { newId } from "@/blocks/performance/path";
import type { Cut, Move, Version } from "@/blocks/performance/types";

export interface Editing {
  /** "" = the performance as it was played (read only until the first edit). */
  current: Version;
  /** Edited versions, without the one as played. */
  versions: Version[];
  past: Version[];
  future: Version[];
}

export const PLAYED_NAME = "As played";

export const asPlayed = (moves: Move[]): Version => ({ id: "", name: PLAYED_NAME, moves, cuts: [] });

export const open = (moves: Move[], versions: Version[], pick = ""): Editing => ({
  current: versions.find((v) => v.id === pick) ?? asPlayed(moves),
  versions,
  past: [],
  future: [],
});

const put = (versions: Version[], v: Version): Version[] => (versions.some((x) => x.id === v.id) ? versions.map((x) => (x.id === v.id ? v : x)) : [...versions, v]);

/**
 * Applies an edit. The recording and "as played" never change: the first edit
 * of it makes a new version. `merge` folds a drag's steps into one undo.
 */
export function apply(e: Editing, change: (v: Version) => Version, merge = false): Editing {
  const base = e.current.id ? e.current : { ...e.current, id: newId("v"), name: `Version ${e.versions.length + 1}` };
  const next = change(base);
  return { current: next, versions: put(e.versions, next), past: merge ? e.past : [...e.past.slice(-99), e.current], future: [] };
}

export function undo(e: Editing): Editing {
  const prev = e.past[e.past.length - 1];
  if (!prev) return e;
  // Undoing the first edit of "as played" leaves no new version behind.
  const versions = prev.id ? put(e.versions, prev) : e.versions.filter((v) => v.id !== e.current.id);
  return { current: prev, versions, past: e.past.slice(0, -1), future: [e.current, ...e.future] };
}

export function redo(e: Editing): Editing {
  const next = e.future[0];
  if (!next) return e;
  return { current: next, versions: next.id ? put(e.versions, next) : e.versions, past: [...e.past, e.current], future: e.future.slice(1) };
}

export function choose(e: Editing, id: string, moves: Move[]): Editing {
  const current = e.versions.find((v) => v.id === id) ?? asPlayed(moves);
  return { ...e, current, past: [], future: [] };
}

export function removeVersion(e: Editing, moves: Move[]): Editing {
  return { current: asPlayed(moves), versions: e.versions.filter((v) => v.id !== e.current.id), past: [], future: [] };
}

export const changeMoves = (v: Version, ids: ReadonlySet<string>, fn: (m: Move) => Move): Version => ({ ...v, moves: v.moves.map((m) => (ids.has(m.id) ? fn(m) : m)) });

export const sorted = (moves: Move[]): Move[] => [...moves].sort((a, b) => a.startMs - b.startMs);

export const addCut = (v: Version, cut: Cut): Version => ({ ...v, cuts: [...v.cuts, cut] });
