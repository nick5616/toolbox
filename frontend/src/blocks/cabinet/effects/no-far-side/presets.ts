import type { Preset } from "../../types";

type V = [far: number, sink: number, memory: number, dread: number, light: number, mix: number];
const p = (id: string, name: string, v: V, seed = 1): Preset => ({ id, name, seed, params: { far: v[0], sink: v[1], memory: v[2], dread: v[3], light: v[4], mix: v[5], hold: 0 } });

export const SHAFT_PRESETS: Preset[] = [
  p("first-look", "Looking over the edge", [0.55, 40, 0.6, 0.4, 0.45, 0.55]),
  p("well-stair", "The stair inside the well", [0.2, 15, 0.45, 0.2, 0.55, 0.45]),
  p("cistern", "The drowned cistern", [0.45, 8, 0.75, 0.25, 0.2, 0.6]),
  p("mine-shaft", "Shaft number nine", [0.35, 90, 0.55, 0.5, 0.35, 0.5]),
  p("bell-tower", "Down through the bell tower", [0.4, 0, 0.7, 0.05, 0.85, 0.55]),
  p("long-fall", "A very long way down", [0.85, 70, 0.8, 0.55, 0.45, 0.65]),
  p("it-wakes", "Something turns over", [0.7, 55, 0.65, 1, 0.3, 0.55]),
  p("ice-rift", "A crack in the ice shelf", [0.6, 5, 0.6, 0.15, 1, 0.6]),
  p("lift-cable", "The lift with its cable cut", [0.3, 180, 0.7, 0.6, 0.5, 0.6]),
  p("library", "The library that goes down", [0.5, 25, 0.35, 0.3, 0.4, 0.35]),
  p("black-water", "Black water, much too deep", [0.9, 35, 0.9, 0.7, 0.1, 0.75]),
  p("cathedral", "A cathedral turned inside out", [1, 12, 0.85, 0.35, 0.65, 0.8]),
  p("last-floor", "Past the last numbered floor", [0.75, 130, 0.85, 0.85, 0.25, 0.7]),
];
