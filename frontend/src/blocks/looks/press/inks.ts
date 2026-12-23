import { hexRgb } from "../common/rand";

/** Eight spot inks chosen to make a third colour with each other, and their screen angles. */
export const INKS: { name: string; hex: string; rgb: [number, number, number] }[] = [
  ["Fluorescent Pink", "#ff4394"],
  ["Teal", "#009ba2"],
  ["Federal Blue", "#2d5fc4"],
  ["Bright Red", "#f2503f"],
  ["Sunflower", "#ffbe1a"],
  ["Green", "#13a862"],
  ["Orange", "#ff7426"],
  ["Violet", "#8d5fc0"],
].map(([name, hex]) => ({ name: name!, hex: hex!, rgb: hexRgb(hex!) }));

export const inkAt = (i: number | string): { name: string; hex: string; rgb: [number, number, number] } =>
  typeof i === "string" ? { name: i, hex: i, rgb: hexRgb(i) } : INKS[((i % INKS.length) + INKS.length) % INKS.length]!;

export const PAPER = hexRgb("#f6f2e7");
