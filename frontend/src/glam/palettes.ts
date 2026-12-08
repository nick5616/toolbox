/** 40 named cute palettes (4–5 colours each) that Mix remaps a look's colours into (SPEC §3.4). */
import type { Hex } from "./types";

export interface Palette {
  /** kebab-case */
  id: string;
  /** Used to name mixed looks ("Peach Kitty #7f3a"). */
  name: string;
  colors: Hex[];
}

const p = (id: string, name: string, ...colors: Hex[]): Palette => ({ id, name, colors });

export const PALETTES: readonly Palette[] = [
  p("peach", "Peach", "#ff9e80", "#ffb69e", "#ffcbb5", "#ffe0d1", "#c96f5a"),
  p("strawberry-milk", "Strawberry Milk", "#ff9db5", "#ffb3c6", "#ffd1dc", "#fff0f3", "#d9577a"),
  p("lavender", "Lavender", "#9b7fd9", "#c7a6ff", "#d9c2ff", "#efe6ff", "#6a4fb3"),
  p("mint", "Mint", "#62c9a3", "#98f5d0", "#c9fbe5", "#eafff5", "#2f8f72"),
  p("baby-blue", "Baby Blue", "#6fb7ee", "#a8d8ff", "#d6ecff", "#eef7ff", "#3a7bbf"),
  p("lemon", "Lemon", "#f2c230", "#ffe066", "#fff3a8", "#fffbe0", "#b88a00"),
  p("cherry", "Cherry", "#a50e2e", "#d81b4a", "#ff5a7a", "#ffb3c1", "#5c0a1c"),
  p("cotton-candy", "Cotton Candy", "#ff8fc7", "#ffb3d9", "#a8d8ff", "#d6ecff", "#fff0f8"),
  p("bubblegum", "Bubblegum", "#ff4fa8", "#ff7ec6", "#ffa6dc", "#ffd1ee", "#c2185b"),
  p("sunset", "Sunset", "#ff6b35", "#ff7a45", "#ff4f9a", "#ffb347", "#6a1b9a"),
  p("galaxy", "Galaxy", "#1b1464", "#3f2b96", "#7c4dff", "#ff6ec7", "#40c4ff"),
  p("mermaid", "Mermaid", "#1fb5a8", "#26c6da", "#7ff0e0", "#b9a6ff", "#7e57c2"),
  p("sakura", "Sakura", "#ffb7c5", "#ffc4d6", "#ffe0ea", "#fff5f8", "#e0708c"),
  p("honey", "Honey", "#d99a2b", "#e8a35a", "#ffd98e", "#fff0c4", "#8a5a14"),
  p("berry", "Berry", "#5a1a4a", "#8e2a56", "#b8426a", "#e07a9a", "#ffc2d6"),
  p("coral", "Coral", "#ff6f61", "#ff8a7a", "#ffb199", "#ffd9cc", "#c2412f"),
  p("sage", "Sage", "#7a9a7e", "#a5c4a8", "#cfe3d1", "#eaf3eb", "#4b6b50"),
  p("cocoa", "Cocoa", "#5c3a2e", "#8d5a4b", "#c08a76", "#e8c4b0", "#2e1b15"),
  p("champagne", "Champagne", "#d9b98a", "#e8d4b0", "#f5e6c8", "#fff6e6", "#a58558"),
  p("bubble-tea", "Bubble Tea", "#c9a27e", "#e3c9a8", "#f3e0c8", "#ffeef2", "#7b5a43"),
  p("rainbow-sherbet", "Sherbet", "#ff8a65", "#ffd54f", "#a5d6a7", "#81d4fa", "#ce93d8"),
  p("midnight", "Midnight", "#0a1230", "#1b2a5c", "#3f51b5", "#9fa8da", "#e8eaf6"),
  p("ice", "Ice", "#8fd3ff", "#b3ecff", "#d6f1ff", "#f0fbff", "#4a8fc0"),
  p("rose-gold", "Rose Gold", "#b76e79", "#e0a3a8", "#f4c9c9", "#fbe4e0", "#7a3f4a"),
  p("neon-pop", "Neon Pop", "#ff2bd6", "#7bff6b", "#2bd9ff", "#ffe34d", "#9b4dff"),
  p("forest", "Forest", "#1f5130", "#2e7d32", "#6bbf59", "#a5d6a7", "#e3f4d9"),
  p("autumn", "Autumn", "#a63a1b", "#d9541e", "#f2a33a", "#ffd17a", "#6b3a1e"),
  p("pumpkin", "Pumpkin", "#c25a00", "#ff8f1f", "#ffb347", "#ffe0b2", "#4a2a12"),
  p("cranberry", "Cranberry", "#7b1130", "#a8153f", "#d13a63", "#f08aa6", "#ffd9e2"),
  p("plum", "Plum", "#3a1a4d", "#5b2a72", "#8e4fb0", "#c9a0e0", "#f1dff9"),
  p("seafoam", "Seafoam", "#4db6ac", "#80cbc4", "#b2dfdb", "#e0f2f1", "#00796b"),
  p("daisy", "Daisy", "#ffd54f", "#fff3b0", "#ffffff", "#c8e6c9", "#8bc34a"),
  p("vanilla", "Vanilla", "#e8c9a0", "#f5e0c3", "#fff1db", "#fffaf0", "#b8956a"),
  p("blueberry", "Blueberry", "#2c3e8f", "#4a62c9", "#7f93e8", "#b8c4f5", "#e6eaff"),
  p("fairy-dust", "Fairy Dust", "#ffd1f0", "#c9f2ff", "#fff3b0", "#e6d9ff", "#ff9ee6"),
  p("lilac-sky", "Lilac Sky", "#a98bd9", "#c8b3ee", "#f4b6d4", "#ffe3ef", "#6f56a8"),
  p("tangerine", "Tangerine", "#ff7a00", "#ff9a3c", "#ffb870", "#ffe0bd", "#b34700"),
  p("pistachio", "Pistachio", "#8fbf6a", "#b5d98f", "#d7eab8", "#f1f8e3", "#587a3a"),
  p("moonstone", "Moonstone", "#8a96b5", "#b3bdd6", "#d9dfee", "#f2f4fa", "#505c80"),
  p("chrome", "Chrome", "#7b8cff", "#c0c8d8", "#e6f0ff", "#ffffff", "#8fa0c8"),
];
