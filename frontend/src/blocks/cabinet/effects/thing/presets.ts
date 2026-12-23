import type { Preset } from "../../types";

type V = [weight: number, growl: number, gurgle: number, whisper: number, shriek: number, choir: number, hunger: number, well: number];
const p = (id: string, name: string, v: V, seed = 1): Preset => ({ id, name, seed, params: { weight: v[0], growl: v[1], gurgle: v[2], whisper: v[3], shriek: v[4], choir: v[5], hunger: v[6], well: v[7] } });

export const THING_PRESETS: Preset[] = [
  p("it-wakes", "It wakes", [0.45, 0.5, 0.25, 0.3, 0.12, 0.35, 0.45, 0.35]),
  p("whispers-below", "Whispers from below", [0.2, 0.05, 0.15, 0.95, 0.05, 0.75, 0.8, 0.6]),
  p("feeding-time", "Feeding time", [0.95, 1, 0.8, 0.4, 0.75, 0.5, 0.95, 0.3]),
  p("under-floorboards", "Under the floorboards", [0.8, 0.3, 0, 0.55, 0, 0.1, 0.55, 0.12]),
  p("drain-three", "Drain number three", [0.2, 0.15, 1, 0.1, 0, 0.1, 0.85, 0.4]),
  p("chapel-cistern", "The chapel cistern", [0.3, 0, 0.1, 0.25, 0, 1, 0.6, 0.85]),
  p("something-scratching", "Something scratching", [0, 0.25, 0.3, 1, 0.45, 0, 0.7, 0.2]),
  p("low-tide", "Low tide at the sea wall", [0.65, 0.2, 0.7, 0.45, 0, 0.45, 0.5, 0.55]),
  p("night-shift", "Night shift at the pumps", [0.5, 0.85, 0.2, 0, 0.1, 0, 0.75, 0.25]),
  p("it-remembers", "It remembers your name", [0.15, 0.1, 0.2, 0.8, 0.3, 0.85, 1, 0.65]),
  p("the-shriek", "Somebody opened the hatch", [0.35, 0.4, 0, 0.2, 1, 0.3, 0.8, 0.45]),
  p("deep-asleep", "Fast asleep, mostly", [1, 0.1, 0.35, 0.2, 0, 0.25, 0.25, 0.3]),
  p("just-watching", "Just watching", [0.15, 0.12, 0.1, 0.2, 0, 0.2, 0.1, 0.25]),
  p("sunday-feeding", "The Sunday choir practice", [0.55, 0.45, 0.45, 0.45, 0.35, 0.65, 0.65, 0.7]),
];
