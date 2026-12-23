/**
 * Swap a transition for another that fits the same gap: the same target, the
 * same start and end, a different way of getting there. Each comes back as
 * ordinary moves, editable like any other.
 */
import { newId } from "./path";
import type { Move, Point } from "./types";

export interface Recipe {
  id: string;
  label: string;
  tip: string;
  /** Whether this target can do it (side and master can't EQ). */
  targets: ReadonlyArray<"channel" | "side" | "master">;
  build(gap: Gap): Move[];
}

export interface Gap {
  target: string;
  startMs: number;
  durationMs: number;
  /** One beat, for the recipes that land on it. */
  beatMs: number;
  layer: number;
  /** The control's resting value, 0..1, by control id. */
  neutral(control: string): number;
  /** Where the moves being replaced left a control: what follows still expects it. */
  after(control: string): number;
}

const line = (...v: Array<[number, number]>): Point[] => v.map(([t, value]) => ({ t, v: value }));

function knob(g: Gap, control: string, curve: Point[], startMs = g.startMs, durationMs = g.durationMs): Move {
  return { id: newId("s"), control, target: g.target, startMs, durationMs, from: g.neutral(control), to: curve[curve.length - 1]!.v, curve, raw: [], seed: 0, layer: g.layer, off: false };
}

function held(g: Gap, control: string, value: number, startMs: number, durationMs: number): Move {
  return { id: newId("s"), control, target: g.target, startMs, durationMs, from: g.neutral(control), to: value, curve: line([0, value]), raw: line([0, value]), seed: 0, layer: g.layer, off: false };
}

/** Puts a knob, the moment the gap ends, where the replaced moves had left it. */
const home = (g: Gap, control: string, from: number): Move => ({ ...knob(g, control, line([0, g.after(control)]), g.startMs + g.durationMs, 0), from });

export const RECIPES: readonly Recipe[] = [
  {
    id: "filter-close",
    label: "Filter closes",
    tip: "The highs drain away, then everything returns",
    targets: ["channel", "master"],
    build: (g) => [knob(g, "filter", line([0, 0.5], [0.6, 0.27], [1, 0.08])), home(g, "filter", 0.08)],
  },
  {
    id: "filter-rise",
    label: "Filter rises",
    tip: "The low end lifts off, then lands",
    targets: ["channel", "master"],
    build: (g) => [knob(g, "filter", line([0, 0.5], [0.6, 0.7], [1, 0.93])), home(g, "filter", 0.93)],
  },
  {
    id: "echo-out",
    label: "Echo out",
    tip: "The last beat is thrown into the echo as the sound leaves",
    targets: ["channel"],
    build: (g) => {
      const beat = Math.min(g.beatMs, g.durationMs / 2);
      const end = g.startMs + g.durationMs;
      return [knob(g, "echo", line([0, 0], [1, 1]), end - beat * 2, beat), held(g, "mute", 1, end - beat, beat), { ...knob(g, "echo", line([0, g.after("echo")]), end, 0), from: 1 }];
    },
  },
  {
    id: "fade",
    label: "Volume fade",
    tip: "Down to silence, then back",
    targets: ["channel", "side", "master"],
    build: (g) => [knob(g, "gain", line([0, g.neutral("gain")], [0.5, g.neutral("gain") * 0.75], [1, 0])), home(g, "gain", 0)],
  },
  {
    id: "bass-out",
    label: "Bass out",
    tip: "Takes the low band away for the gap",
    targets: ["channel"],
    build: (g) => [knob(g, "eq.low", line([0, g.neutral("eq.low")], [0.15, 0])), home(g, "eq.low", 0)],
  },
  {
    id: "drop-beat",
    label: "Drop the last beat",
    tip: "Silence right before the downbeat",
    targets: ["channel", "side"],
    build: (g) => {
      const beat = Math.min(g.beatMs, g.durationMs);
      return [held(g, "mute", 1, g.startMs + g.durationMs - beat, beat)];
    },
  },
  {
    id: "stutter-mute",
    label: "Chop in quarters",
    tip: "On and off, faster towards the end",
    targets: ["channel", "side"],
    build: (g) => {
      const q = g.durationMs / 8;
      return [1, 3, 5, 6.5, 7.25].map((i) => held(g, "mute", 1, g.startMs + i * q, i > 6 ? q * 0.4 : q * 0.75));
    },
  },
];

/** Replaces the chosen moves with a recipe over the span they covered. */
export function swap(moves: readonly Move[], chosen: readonly string[], recipe: Recipe, beatMs: number, neutral: (target: string, control: string) => number): { moves: Move[]; added: string[] } {
  const picked = moves.filter((m) => chosen.includes(m.id));
  if (!picked.length) return { moves: [...moves], added: [] };
  const start = Math.min(...picked.map((m) => m.startMs));
  const end = Math.max(...picked.map((m) => m.startMs + m.durationMs));
  const target = picked[0]!.target;
  const added = recipe.build({
    target,
    startMs: start,
    durationMs: end - start >= 100 ? end - start : beatMs * 4,
    beatMs,
    layer: Math.max(...picked.map((m) => m.layer)),
    neutral: (c) => neutral(target, c),
    after: (c) => picked.filter((m) => m.control === c).sort((a, b) => a.startMs + a.durationMs - (b.startMs + b.durationMs)).at(-1)?.to ?? neutral(target, c),
  });
  return { moves: [...moves.filter((m) => !chosen.includes(m.id)), ...added].sort((a, b) => a.startMs - b.startMs), added: added.map((m) => m.id) };
}
