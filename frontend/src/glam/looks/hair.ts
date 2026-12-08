/** Hair colour (12): pastel, bright and ombre. Each is only a hair layer, so it stacks with anything. */
import type { GlamLook } from "../types";
import { hair, mk } from "./kit";

const C = "hair" as const;

export const HAIR_LOOKS: GlamLook[] = [
  mk(C, "Pastel Pink", "Soft bubblegum-pink hair", ["hair", "pink", "pastel"], { hair: hair("#ffb7d5", "solid", 0.8, 0.4) }),
  mk(C, "Lilac", "Dusty lilac hair", ["hair", "purple", "pastel"], { hair: hair("#c7a6ff", "solid", 0.8, 0.4) }),
  mk(C, "Ocean Blue", "Deep blue fading to aqua", ["hair", "blue", "ombre"], { hair: hair("#1e88e5", "ombre", 0.85, 0.5, "#4dd0e1") }),
  mk(C, "Mint", "Fresh mint-green hair", ["hair", "green", "pastel"], { hair: hair("#98f5d0", "solid", 0.8, 0.4) }),
  mk(C, "Cherry Red", "Glossy, deep cherry red", ["hair", "red", "glossy"], { hair: hair("#b3122e", "solid", 0.85, 0.65) }),
  mk(C, "Copper", "Warm, shiny copper", ["hair", "copper", "ginger"], { hair: hair("#b5532a", "solid", 0.8, 0.55) }),
  mk(C, "Platinum", "Icy platinum blonde", ["hair", "blonde", "platinum"], { hair: hair("#e8e6ea", "solid", 0.85, 0.5) }),
  mk(C, "Blue-Black", "Inky black with a blue shine", ["hair", "black", "shine"], { hair: hair("#0a1230", "solid", 0.85, 0.75) }),
  mk(C, "Rainbow", "Every colour at once", ["hair", "rainbow", "bright"], { hair: hair("#ff5e8e", "rainbow", 0.85, 0.5, "#5ec8ff") }),
  mk(C, "Sunset Ombre", "Orange melting into hot pink", ["hair", "sunset", "ombre"], { hair: hair("#ff7a45", "ombre", 0.85, 0.5, "#ff4f9a") }),
  mk(C, "Galaxy Ombre", "Midnight blue to purple, with a sprinkle of stars", ["hair", "galaxy", "purple"], { hair: hair("#2b1a6e", "galaxy", 0.9, 0.55, "#b44cff") }),
  mk(C, "Peekaboo Highlights", "Bright streaks hiding in your hair", ["hair", "highlights", "streaks"], { hair: hair("#ff4fa8", "highlights", 0.8, 0.45, "#7c4dff") }),
];
