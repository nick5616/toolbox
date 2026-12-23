import type { Preset } from "../../types";

type V = [wind: number, rain: number, fog: number, press: number, storm: number, lean: number, front: number];
const p = (id: string, name: string, v: V, seed = 1): Preset => ({ id, name, seed, params: { wind: v[0], rain: v[1], fog: v[2], press: v[3], storm: v[4], lean: v[5], front: v[6], bar: 0 } });

export const WEATHER_PRESETS: Preset[] = [
  p("front-coming", "A front over the valley", [0.3, 0.3, 0.25, 0.5, 0.65, -0.6, 0.45]),
  p("clear-morning", "Clear morning at the ford", [0.12, 0.05, 0.12, 0.48, 0, -0.5, 0]),
  p("mountain-fog", "Fog on the high pass", [0.2, 0.2, 0.85, 0.42, 0.05, -0.3, 0.1]),
  p("the-storm", "The storm breaks", [0.65, 0.6, 0.35, 0.68, 1, -0.8, 1]),
  p("spring-rain", "Spring rain on the tiles", [0.2, 0.72, 0.2, 0.5, 0.1, 0.4, 0.3]),
  p("typhoon-ferry", "The last ferry before the typhoon", [1, 0.45, 0.3, 0.6, 0.75, 1, 0.7]),
  p("heavy-air", "Heavy air in August", [0.05, 0.08, 0.4, 0.92, 0.35, -0.4, 0.5]),
  p("thin-cold", "Thin cold on the summit", [0.7, 0.05, 0.15, 0.12, 0, -1, 0]),
  p("night-river", "Night on the wide river", [0.25, 0.15, 0.65, 0.66, 0.2, 0.7, 0.4]),
  p("hail-orchard", "Hail in the orchard", [0.5, 0.95, 0.1, 0.45, 0.55, 0.3, 0.8]),
  p("far-thunder", "Thunder two valleys off", [0.3, 0.15, 0.55, 0.55, 0.8, -0.7, 0.55]),
  p("monsoon", "The monsoon gate", [0.45, 1, 0.45, 0.62, 0.7, 0.6, 1]),
  p("kite-day", "A good day for kites", [0.9, 0, 0.05, 0.4, 0, -0.9, 0]),
];
