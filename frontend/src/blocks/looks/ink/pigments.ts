import { toHex, toLab } from "@/lib/oklab";
import { hexRgb } from "../common/rand";

export interface Pigment {
  name: string;
  top: [number, number, number];
  mid: [number, number, number];
  foot: [number, number, number];
}

const p = (name: string, top: string, mid: string, foot: string): Pigment => ({ name, top: hexRgb(top), mid: hexRgb(mid), foot: hexRgb(foot) });

/** The mineral set: a part's `pigment` indexes this. */
export const PIGMENTS: Pigment[] = [
  p("azurite", "#163d66", "#2e728c", "#b7a675"),
  p("malachite", "#14493c", "#458a68", "#c1ad6f"),
  p("ochre", "#54431f", "#9b7a38", "#cfb678"),
  p("indigo", "#282649", "#57618f", "#bba985"),
  p("umber", "#4d2a1f", "#96553a", "#d0a97a"),
  p("ink", "#1b2226", "#566269", "#bdb59e"),
  p("plum", "#4a2142", "#8c5276", "#ccad8d"),
  p("sage", "#3b4d29", "#869858", "#ccbb80"),
];

/** A slot from here up is a colour of its own (a song's album art), not one of the set. */
const OWN = 0x1000000;
export const slotOfHex = (hex: string): number => OWN + parseInt(hex.slice(1), 16);
export const hexOfSlot = (slot: number): string => `#${(slot - OWN).toString(16).padStart(6, "0")}`;
export const isOwn = (slot: number): boolean => slot >= OWN;

const ground = new Map<number, Pigment>();
/** Any colour ground as a mineral would be: dark at the crest, dusty in the middle, washing into sand. */
function grind(slot: number): Pigment {
  let g = ground.get(slot);
  if (!g) {
    const [, a, b] = toLab(hexOfSlot(slot));
    g = p("album art", toHex([0.33, a * 0.62, b * 0.62]), toHex([0.55, a * 0.78, b * 0.78]), toHex([0.76, 0.006 + a * 0.22, 0.055 + b * 0.22]));
    ground.set(slot, g);
  }
  return g;
}

export const pigmentOf = (slot: number): Pigment => (isOwn(slot) ? grind(slot) : (PIGMENTS[((slot % PIGMENTS.length) + PIGMENTS.length) % PIGMENTS.length] as Pigment));

export const CINNABAR = hexRgb("#b8321f");
export const INK = hexRgb("#161d20");
export const PENCIL = hexRgb("#5d5a52");

export const SILK = { day: hexRgb("#ddd8c5"), dusk: hexRgb("#b3a88c") };
