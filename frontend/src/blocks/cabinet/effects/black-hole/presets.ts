import type { Preset } from "../../types";

type H = [pull: number, mass: number, smear: number, swirl: number, rebound: number];
const p = (id: string, name: string, h: H): Preset => ({ id, name, seed: 1, params: { pull: h[0], mass: h[1], smear: h[2], swirl: h[3], rebound: h[4] } });

export const HOLE_PRESETS: Preset[] = [
  // the first one is what you hear on opening it: the hole already has hold of the song
  p("tidal-flats", "Tidal flats", [0.34, 0.5, 0.6, 0.75, 0.3]),
  p("slow-orbit", "Slow orbit", [0.22, 0.45, 0.35, 0.4, 0.5]),
  p("accretion", "The accretion disc", [0.46, 0.55, 0.45, 0.9, 0.6]),
  p("last-train", "Last train out", [0.55, 0.62, 0.3, 0.2, 0.8]),
  p("syrup", "Syrup afternoon", [0.4, 0.9, 0.65, 0.3, 0.15]),
  p("event-horizon", "Event horizon", [0.74, 0.65, 0.6, 0.5, 0.7]),
  p("other-side", "The other side", [1, 0.85, 0.35, 0.7, 0.9]),
  p("drowned-station", "The drowned station", [0.6, 0.7, 0.95, 0.35, 0.4]),
  p("wrong-turn", "Wrong turn at Cygnus", [0.86, 0.5, 0.2, 0.85, 1]),
  p("small-hole", "A very small hole", [0.62, 0.12, 0.15, 0.6, 0.75]),
  p("heavy-sleeper", "The heavy sleeper", [0.5, 1, 0.5, 0.1, 0.05]),
  p("lighthouse", "Lighthouse at the edge", [0.18, 0.3, 0.55, 1, 0.5]),
  p("long-fall", "The long fall", [0.68, 0.55, 0.8, 0.45, 0.65]),
  p("far-away", "A long way off", [0, 0.5, 0.4, 0.4, 0.55]),
];
