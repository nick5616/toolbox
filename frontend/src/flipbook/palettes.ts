/**
 * Built-in ink palettes (SPEC §3.4, our own). Each has exactly 16 slots; the
 * literals are frozen. Pencil box is also the default of `NewDoc` in Go
 * (`modules/flipbook/document.go` `PencilBox`): palettes.test.ts reads that
 * file and fails if the two drift. Slots 9–16 of Pencil box are tints (slots
 * 9–12: 45 % toward white) and shades (13–16: 35 % toward black) of slots 1–8,
 * computed once and written out here.
 *
 * These are document data (ink colours), not UI colours, so they're exempt
 * from the "colours come from tokens" rule.
 */

export type PaletteId = "pencil-box" | "two-tone" | "night" | "riso" | "mono";

export interface Palette {
  id: PaletteId;
  name: string;
  /** Exactly 16 colours, "#rrggbb"; ink index i + 1. */
  inks: readonly string[];
  /** A paper that suits the palette (applying a palette never changes paper by itself). */
  paper: string;
}

export const PENCIL_BOX: readonly string[] = [
  "#2a2a2e", "#e5533d", "#2f5fd0", "#4c9a52", "#f2b233", "#8a4fa3", "#59b7e6", "#ffffff",
  "#8a8a8c", "#f1a094", "#8da7e5", "#9dc7a0", "#9d7421", "#5a336a", "#3a7796", "#a6a6a6",
];

export const PALETTES: readonly Palette[] = [
  { id: "pencil-box", name: "Pencil box", inks: PENCIL_BOX, paper: "#f6f1e3" },
  {
    id: "two-tone",
    name: "Two-tone",
    inks: [
      "#2a2a2e", "#e5533d", "#55555a", "#76767b", "#97979c", "#b8b8bc", "#d6d6d9", "#ffffff",
      "#8a8a8c", "#f1a094", "#1c1c1f", "#953628", "#6a6a6e", "#c4c4c7", "#a0a0a4", "#ebebed",
    ],
    paper: "#f6f1e3",
  },
  {
    id: "night",
    name: "Night",
    inks: [
      "#f2efe6", "#ff7a66", "#7da2ff", "#7fd58a", "#ffd166", "#c79bf0", "#7fd6f5", "#ffffff",
      "#918f8a", "#99493d", "#4b6199", "#4c8053", "#997d3d", "#775d90", "#4c8093", "#999999",
    ],
    paper: "#2b2f36",
  },
  {
    id: "riso",
    name: "Riso",
    inks: [
      "#ff48b0", "#0078bf", "#ffe800", "#00a95c", "#ff6c2f", "#765ba7", "#ff665e", "#000000",
      "#ffa4d8", "#80bcdf", "#fff480", "#80d4ae", "#ffb697", "#bbadd3", "#ffb3af", "#808080",
    ],
    paper: "#ffffff",
  },
  {
    id: "mono",
    name: "Mono",
    inks: [
      "#000000", "#242424", "#494949", "#6d6d6d", "#929292", "#b6b6b6", "#dbdbdb", "#ffffff",
      "#121212", "#303030", "#555555", "#7b7b7b", "#9e9e9e", "#c3c3c3", "#e8e8e8", "#f4f4f4",
    ],
    paper: "#f6f1e3",
  },
];

export function palette(id: PaletteId): Palette {
  return PALETTES.find((p) => p.id === id) ?? (PALETTES[0] as Palette);
}
