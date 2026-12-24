import { hexRgb } from "../common/rand";

/** Eight spot inks chosen to make a third colour with each other, and their screen angles. */
const SPOTS: { name: string; hex: string; rgb: [number, number, number] }[] = [
  ["Fluorescent Pink", "#ff4394"],
  ["Teal", "#009ba2"],
  ["Federal Blue", "#2d5fc4"],
  ["Bright Red", "#f2503f"],
  ["Sunflower", "#ffbe1a"],
  ["Green", "#13a862"],
  ["Orange", "#ff7426"],
  ["Violet", "#8d5fc0"],
].map(([name, hex]) => ({ name: name!, hex: hex!, rgb: hexRgb(hex!) }));

/** A darker and a paler pull of the same ink, for the ninth song and on (Go mixes them the same way). */
const pull = (word: string, mix: (v: number) => number) =>
  SPOTS.map((s) => {
    const rgb = s.rgb.map((v) => Math.min(1, mix(v * 255) / 255)) as [number, number, number];
    return { name: `${word} ${s.name}`, hex: `#${rgb.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("")}`, rgb };
  });

/** The eight spot inks, then their deep and pale pulls. */
export const INKS = [...SPOTS, ...pull("Deep", (v) => v * 0.62), ...pull("Pale", (v) => v * 0.55 + 115)];

export const inkAt = (i: number | string): { name: string; hex: string; rgb: [number, number, number] } =>
  typeof i === "string" ? { name: i, hex: i, rgb: hexRgb(i) } : INKS[((i % INKS.length) + INKS.length) % INKS.length]!;

export const PAPER = hexRgb("#f6f2e7");
