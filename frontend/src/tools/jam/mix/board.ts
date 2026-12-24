/**
 * The mixer's door to the board: its state by slices, and its methods with a
 * note of what the hands did that the board's state doesn't say.
 */
import { create } from "zustand";
import { jamBoard, useJam, type Channel } from "../store";
import { sectionsOf } from "../storeSections";
import { dbOf, faderOf } from "./rule";
import type { MixBoard, MixState } from "./types";

export const streamOf = (c: Channel): string => c.side;

export const mixState = (): MixState => useJam.getState();

export function useMix<T>(pick: (m: MixState) => T): T {
  return useJam(pick);
}

/** Which stem stands in which stream, as "channel:stream" words (stable to compare). */
export function useMembers(): string {
  return useJam((j) => j.channels.map((c) => `${c.id}:${c.side}`).join(" "));
}

const sectionCache = new Map<string, ReturnType<typeof sectionsOf>>();
export function sectionsFor(path: string, bars: number): ReturnType<typeof sectionsOf> {
  const key = `${path}:${bars}`;
  const had = sectionCache.get(key);
  if (had) return had;
  const t = jamBoard().tracks.get(path);
  if (!t || !bars) return [];
  const made = sectionsOf(t, bars);
  sectionCache.set(key, made);
  return made;
}

/** Who rose last, what she holds, and which streams she stopped. */
export const useHands = create<{ riser: string; held: string[]; stopped: string[] }>(() => ({ riser: "", held: [], stopped: [] }));

useJam.subscribe((j, was) => {
  if (j.projectId !== was.projectId && was.projectId) useHands.setState({ riser: "", held: [], stopped: [] });
  if (j.streams === was.streams) return;
  // whoever rises leads, under her hand or coming in from Next
  const up = j.streams.find((x) => x.fader > (was.streams.find((y) => y.id === x.id)?.fader ?? 1) + 0.001);
  if (up && up.id !== useHands.getState().riser) useHands.setState({ riser: up.id });
});

function note(name: keyof MixBoard, args: unknown[]): void {
  const h = useHands.getState();
  if (name === "playStream") useHands.setState({ stopped: args[1] ? h.stopped.filter((x) => x !== args[0]) : [...new Set([...h.stopped, args[0] as string])] });
  else if (name === "hold") useHands.setState({ held: [...new Set([...h.held, args[0] as string])] });
  else if (name === "release") useHands.setState({ held: h.held.filter((x) => x !== args[0]) });
}

export const mix = new Proxy({} as MixBoard, {
  get(_, name: keyof MixBoard) {
    return (...args: unknown[]) => {
      note(name, args);
      const board: MixBoard = jamBoard();
      return (board[name] as (...a: unknown[]) => unknown).apply(board, args);
    };
  },
});

/** A stem's own level, 0..1 (its channel's gain). */
export function stemLevel(channel: string): number {
  const j = useJam.getState();
  return faderOf(j.pending[`${channel}/gain`] ?? j.values[`${channel}/gain`] ?? j.channels.find((c) => c.id === channel)?.gainDb ?? 0);
}
export function useStemLevel(channel: string): number {
  useJam((j) => j.values[`${channel}/gain`]);
  return stemLevel(channel);
}
export function setStemLevel(channel: string, v: number): void {
  jamBoard().set(channel, "gain", dbOf(Math.max(0, Math.min(1, v))));
}

export const useHeld = (target: string): boolean => useHands((s) => s.held.includes(target));
export const useStopped = (stream: string): boolean => useHands((s) => s.stopped.includes(stream));
