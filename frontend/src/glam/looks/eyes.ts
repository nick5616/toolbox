/** Eye colour (10): icy, emerald, galaxy and heart eyes. Each is only an eyes layer. */
import type { GlamLook } from "../types";
import { eyes, iris, mk } from "./kit";

const C = "eyes" as const;

export const EYES_LOOKS: GlamLook[] = [
  mk(C, "Ice Blue", "Pale, glassy blue eyes", ["eyes", "blue", "ice"], { eyes: eyes(0.5, 0.15, iris("#8fd3ff", "ring", 0.85, "#d6f1ff")) }),
  mk(C, "Emerald", "Deep, rich green eyes", ["eyes", "green", "emerald"], { eyes: eyes(0.45, 0.15, iris("#1faa6b", "ring", 0.85, "#7be0ae")) }),
  mk(C, "Amethyst", "Violet eyes with a bright rim", ["eyes", "purple", "violet"], { eyes: eyes(0.5, 0.15, iris("#9b59d0", "ring", 0.85, "#d9b3ff")) }),
  mk(C, "Honey", "Warm golden-amber eyes", ["eyes", "amber", "honey"], { eyes: eyes(0.45, 0.15, iris("#d99a2b", "tint", 0.8, "#ffd98e")) }),
  mk(C, "Storm Grey", "Cool steel-grey eyes", ["eyes", "grey", "steel"], { eyes: eyes(0.4, 0.15, iris("#7f8c99", "ring", 0.8, "#c3ccd4")) }),
  mk(C, "Galaxy", "A swirl of stars in every eye", ["eyes", "galaxy", "stars"], { eyes: eyes(0.6, 0.1, iris("#3f2b96", "galaxy", 0.95, "#ff6ec7")) }),
  mk(C, "Heart Pupils", "Pink hearts where the pupils were", ["eyes", "hearts", "love"], { eyes: eyes(0.4, 0.1, iris("#ff5c8a", "heart", 0.95, "#ffb3c9")) }),
  mk(C, "Star Pupils", "Golden stars for pupils", ["eyes", "stars", "gold"], { eyes: eyes(0.4, 0.1, iris("#ffd54f", "star", 0.95, "#fff3b0")) }),
  mk(C, "Cat Eye", "Slit pupils and lime-green irises", ["eyes", "cat", "slit"], { eyes: eyes(0.35, 0.1, iris("#c8e04a", "slit", 0.95, "#fff59d")) }),
  mk(C, "Glow Ring", "A bright electric ring", ["eyes", "glow", "neon"], { eyes: eyes(0.5, 0.1, iris("#40e0ff", "glow", 0.9, "#b3f5ff")) }),
];
