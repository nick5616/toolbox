import type { Preset } from "../../types";

type V = [aim: number, height: number, t1: number, t2: number, t3: number, px: number, py: number, size: number, bounces: number, gloss: number, heat: number, snap: number];
const p = (id: string, name: string, v: V): Preset => ({
  id,
  name,
  seed: 1,
  params: { aim: v[0], height: v[1], turn1: v[2], turn2: v[3], turn3: v[4], prismX: v[5], prismY: v[6], size: v[7], bounces: v[8], gloss: v[9], heat: v[10], snap: v[11] },
});

export const LASER_PRESETS: Preset[] = [
  p("mirror-hall", "Mirror hall", [-23, 0.72, 40, 148, 150, 0.326, 0.428, 0.75, 18, 0.62, 0.2, 1]),
  p("security-system", "The museum at night", [-31, 0.86, 22, 118, 64, 0.293, 0.479, 0.25, 48, 0.82, 0.45, 1]),
  p("slow-lighthouse", "Slow lighthouse", [9, 0.3, 95, 70, 12, 0.36, 0.411, 2.5, 10, 0.8, 0.1, 0]),
  p("disco-cellar", "Disco in the cellar", [-38, 0.9, 162, 37, 111, 0.257, 0.443, 0.5, 32, 0.74, 0.55, 1]),
  p("one-bounce", "One polite slapback", [0, 0.5, 40, 148, 150, 0.4, 0, 0.5, 2, 0.4, 0, 1]),
  p("quarter-gallery", "The quarter-note gallery", [0, 0.5, 90, 90, 90, 0.9, 0.95, 1, 8, 0.6, 0.15, 1]),
  p("dotted-vault", "The dotted vault", [-17, 0.62, 55, 135, 20, 0.344, 0.399, 0.75, 24, 0.7, 0.25, 1]),
  p("rattle-stairwell", "Rattling stairwell", [58, 0.12, 4, 96, 176, 0.2, 0.8, 0.125, 40, 0.78, 0.35, 0]),
  p("rainbow-room", "The rainbow room", [-12, 0.6, 70, 120, 45, 0.355, 0.444, 1.5, 30, 0.85, 0.05, 0]),
  p("loose-mirrors", "Loose mirrors", [27, 0.18, 131, 17, 77, 0.31, 0.516, 0.4, 28, 0.68, 0.3, 0]),
  p("long-corridor", "The long corridor", [4, 0.46, 91, 3, 89, 0.85, 0.05, 4, 12, 0.9, 0, 1]),
  p("overheated", "Overheated at closing time", [-44, 0.83, 103, 52, 139, 0.36, 0.3, 0.375, 36, 0.72, 0.9, 1]),
  p("black-forest", "Deep in the glass forest", [33, 0.25, 148, 66, 33, 0.283, 0.66, 0.66, 56, 0.88, 0.2, 0]),
];
