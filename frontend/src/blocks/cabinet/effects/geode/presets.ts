import type { Preset } from "../../types";

type G = [crack: number, facets: number, bend: number, ring: number, shine: number, glint: number, sync: number, cutLo: number, cutHi: number, chord?: number, kind?: number];
const p = (id: string, name: string, g: G, seed = 1): Preset => ({
  id,
  name,
  seed,
  params: { crack: g[0], facets: g[1], bend: g[2], ring: g[3], shine: g[4], glint: g[5], sync: g[6], cutLo: g[7], cutHi: g[8], chord: g[9] ?? 0, kind: g[10] ?? 3 },
});

export const GEODE_PRESETS: Preset[] = [
  p("cathedral", "Cathedral of quartz", [0.62, 4, 0.12, 0.55, 0.55, 0, 1, 90, 12000]),
  p("struck-glass", "Struck glass", [0.85, 5, 0.55, 0.28, 0.82, 0, 1, 180, 16000]),
  p("slow-bloom", "Slow bloom at dawn", [0.9, 3, 0, 0.93, 0.35, 0, 1, 60, 7000]),
  p("bell-foundry", "The bell foundry", [0.8, 6, 0.95, 0.66, 0.6, 0, 1, 80, 14000]),
  p("frozen-harbour", "Frozen harbour", [0.95, 4, 0.36, 0.84, 0.72, 2, 0, 250, 15000]),
  p("salt-mine", "Salt mine, level three", [0.55, 2, 0.05, 0.4, 0.2, 0, 1, 40, 3500]),
  p("chandelier", "The chandelier falls", [0.88, 6, 0.48, 0.5, 0.9, 2, 0, 400, 18000]),
  p("music-box", "Music box in the attic", [0.78, 3, 0.24, 0.42, 0.75, 1, 1, 220, 11000]),
  p("tin-roof", "Rain on a tin roof", [0.7, 5, 0.86, 0.16, 0.68, 2, 0, 500, 17000]),
  p("opal-cave", "Opal cave", [0.72, 4, 0.18, 0.72, 0.5, 1, 1, 120, 9000]),
  p("organ-pipes", "Organ pipes under water", [1, 6, 0, 0.78, 0.25, 0, 1, 40, 2600]),
  p("gamelan", "Night market gamelan", [0.82, 4, 0.66, 0.46, 0.62, 1, 1, 100, 13000]),
  p("whole-tone", "A dream about stairs", [0.9, 4, 0.2, 0.7, 0.58, 1, 1, 100, 12000, 3, 6]),
  p("pebble", "One pebble", [0.45, 1, 0.3, 0.2, 0.5, 0, 1, 90, 8000]),
];
