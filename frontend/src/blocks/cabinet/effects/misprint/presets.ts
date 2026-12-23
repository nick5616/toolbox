import type { Preset } from "../../types";

type V = [shift: number, pitch: number, dots: number, ink: number, plate: number, reprint: number];
const p = (id: string, name: string, v: V): Preset => ({ id, name, seed: 1, params: { shift: v[0], pitch: v[1], dots: v[2], ink: v[3], plate: v[4], reprint: v[5] } });

export const MISPRINT_PRESETS: Preset[] = [
  p("slightly-off", "Slightly off", [0.24, 0.12, 0.2, 0.35, 0.85, 0]),
  p("cheap-paper", "The cheap paper shop", [0.33, 0, 0.72, 0.75, 0.75, 0]),
  p("fifth-colour", "A fifth colour", [0.52, 7, 0.22, 0.4, 0.9, 0]),
  p("basement-press", "The basement press", [0.4, -12, 0.35, 0.65, 0.9, 0]),
  p("stacked-twice", "Printed twice by mistake", [0.62, 0, 0.15, 0.3, 0.8, 0.45]),
  p("stairs-up", "Up the back stairs", [0.7, 5, 0.18, 0.2, 0.85, 0.6]),
  p("stairs-down", "Down to the archive", [0.77, -3, 0.3, 0.4, 0.9, 0.62]),
  p("fax-machine", "A fax from 1993", [0.18, -0.2, 0.9, 0.55, 1, 0]),
  p("kiosk", "Kiosk at the bus station", [0.3, 12, 0.5, 0.5, 0.6, 0]),
  p("newsprint", "Yesterday's newsprint", [0.12, -0.08, 0.55, 0.85, 0.7, 0]),
  p("poster-wall", "The poster wall", [0.46, 3, 0.4, 0.9, 0.85, 0.2]),
  p("off-by-a-bar", "Off by a whole bar", [1, -5, 0.1, 0.25, 0.9, 0.3]),
  p("clean-proof", "The clean proof", [0.08, 0, 0, 0.1, 0.9, 0]),
  p("riot-zine", "Riot zine, issue 4", [0.55, -7, 0.65, 1, 0.8, 0.35]),
];
