/**
 * The 24 kit sounds (Phase 22 SPEC §5.5) as frozen recipes. Changing a number
 * here changes that sound's golden hash in kit.test.ts on purpose.
 */
import type { KitSound } from "../api";
import { renderRecipe, type Recipe } from "./synth";

export const KIT: readonly KitSound[] = [
  { id: "pop", name: "Pop", group: "cartoon" },
  { id: "blip", name: "Blip", group: "cartoon" },
  { id: "boing", name: "Boing", group: "cartoon" },
  { id: "whoosh", name: "Whoosh", group: "cartoon" },
  { id: "zap", name: "Zap", group: "cartoon" },
  { id: "thud", name: "Thud", group: "cartoon" },
  { id: "click", name: "Click", group: "cartoon" },
  { id: "ding", name: "Ding", group: "cartoon" },
  { id: "buzz", name: "Buzz", group: "cartoon" },
  { id: "swish", name: "Swish", group: "cartoon" },
  { id: "splash", name: "Splash", group: "cartoon" },
  { id: "tick", name: "Tick", group: "cartoon" },
  { id: "chirp", name: "Chirp", group: "things" },
  { id: "rise", name: "Rise", group: "things" },
  { id: "fall", name: "Fall", group: "things" },
  { id: "wobble", name: "Wobble", group: "things" },
  { id: "sparkle", name: "Sparkle", group: "things" },
  { id: "bonk", name: "Bonk", group: "things" },
  { id: "slide", name: "Slide", group: "things" },
  { id: "kick", name: "Kick", group: "drums" },
  { id: "snare", name: "Snare", group: "drums" },
  { id: "hat", name: "Hat", group: "drums" },
  { id: "clap", name: "Clap", group: "drums" },
  { id: "shaker", name: "Shaker", group: "drums" },
];

const sparkleNotes = [2093, 2637, 3136, 3951, 4186, 5274];

export const RECIPES: Readonly<Record<string, Recipe>> = {
  pop: {
    dur: 0.2,
    seed: 11,
    layers: [
      { wave: "sine", f0: 650, f1: 160, sweep: 0.07, curve: 0.6, tau: 0.04, dur: 0.18 },
      { wave: "noise", dur: 0.02, tau: 0.006, gain: 0.35, filter: { type: "bp", f0: 2500, q: 1 } },
    ],
  },
  blip: {
    dur: 0.2,
    seed: 12,
    layers: [{ wave: "square", f0: 880, f1: 1320, sweep: 0.05, tau: 0.06, dur: 0.16, filter: { type: "lp", f0: 4000 } }],
  },
  boing: {
    dur: 0.9,
    seed: 13,
    layers: [
      { wave: "sine", f0: 140, f1: 90, sweep: 0.8, vib: { rate: 16, depth: 5 }, tau: 0.3, dur: 0.85, attack: 0.004 },
      { wave: "tri", f0: 280, f1: 180, sweep: 0.8, vib: { rate: 16, depth: 5 }, tau: 0.22, dur: 0.85, gain: 0.5, attack: 0.004 },
    ],
  },
  whoosh: {
    dur: 0.75,
    seed: 14,
    layers: [{ wave: "noise", dur: 0.7, attack: 0.25, tau: 0.18, filter: { type: "bp", f0: 300, f1: 3200, q: 1.4 } }],
  },
  zap: {
    dur: 0.4,
    seed: 15,
    layers: [{ wave: "saw", f0: 2600, f1: 110, sweep: 0.28, curve: 0.5, tau: 0.18, dur: 0.36, filter: { type: "lp", f0: 5000, f1: 1500 } }],
  },
  thud: {
    dur: 0.45,
    seed: 16,
    layers: [
      { wave: "sine", f0: 120, f1: 42, sweep: 0.14, curve: 0.5, tau: 0.12, dur: 0.42 },
      { wave: "noise", dur: 0.06, tau: 0.015, gain: 0.5, filter: { type: "lp", f0: 350 } },
    ],
  },
  click: {
    dur: 0.06,
    seed: 17,
    layers: [
      { wave: "noise", dur: 0.05, tau: 0.004, filter: { type: "hp", f0: 3000 } },
      { wave: "sine", f0: 1800, dur: 0.03, tau: 0.005, gain: 0.7 },
    ],
  },
  ding: {
    dur: 1.3,
    seed: 18,
    layers: [
      { wave: "sine", f0: 1320, tau: 0.45, dur: 1.2 },
      { wave: "sine", f0: 3960, tau: 0.15, dur: 0.6, gain: 0.25 },
      { wave: "sine", f0: 2640, tau: 0.25, dur: 0.8, gain: 0.3 },
    ],
  },
  buzz: {
    dur: 0.55,
    seed: 19,
    layers: [
      { wave: "saw", f0: 110, tau: 0.5, dur: 0.5, attack: 0.01, filter: { type: "lp", f0: 2500 }, trem: { rate: 55, depth: 0.4 } },
      { wave: "square", f0: 113, tau: 0.5, dur: 0.5, attack: 0.01, gain: 0.5, filter: { type: "lp", f0: 1800 } },
    ],
  },
  swish: {
    dur: 0.35,
    seed: 20,
    layers: [{ wave: "noise", dur: 0.3, attack: 0.04, tau: 0.07, filter: { type: "bp", f0: 4200, f1: 1500, q: 2 } }],
  },
  splash: {
    dur: 0.9,
    seed: 21,
    layers: [
      { wave: "noise", dur: 0.85, attack: 0.005, tau: 0.2, filter: { type: "lp", f0: 6000, f1: 800 } },
      { wave: "noise", dur: 0.3, attack: 0.003, tau: 0.07, gain: 0.5, filter: { type: "hp", f0: 2500 } },
    ],
  },
  tick: {
    dur: 0.08,
    seed: 22,
    layers: [
      { wave: "sine", f0: 2400, tau: 0.008, dur: 0.06 },
      { wave: "noise", dur: 0.02, tau: 0.004, gain: 0.3, filter: { type: "hp", f0: 4000 } },
    ],
  },
  chirp: {
    dur: 0.4,
    seed: 23,
    layers: [
      { wave: "sine", f0: 1800, f1: 3200, sweep: 0.07, vib: { rate: 28, depth: 1.5 }, tau: 0.06, dur: 0.18 },
      { wave: "sine", f0: 2400, f1: 3700, sweep: 0.07, at: 0.13, vib: { rate: 28, depth: 1.5 }, tau: 0.06, dur: 0.2 },
    ],
  },
  rise: {
    dur: 0.65,
    seed: 24,
    layers: [{ wave: "tri", f0: 220, f1: 880, sweep: 0.55, curve: 1.4, attack: 0.02, tau: 0.6, dur: 0.6 }],
  },
  fall: {
    dur: 0.65,
    seed: 25,
    layers: [{ wave: "tri", f0: 880, f1: 180, sweep: 0.55, curve: 0.7, attack: 0.01, tau: 0.5, dur: 0.6 }],
  },
  wobble: {
    dur: 1,
    seed: 26,
    layers: [
      { wave: "sine", f0: 330, vib: { rate: 7, depth: 4 }, tau: 0.5, dur: 0.95, attack: 0.02 },
      { wave: "sine", f0: 495, vib: { rate: 7, depth: 4 }, tau: 0.4, dur: 0.95, attack: 0.02, gain: 0.5 },
    ],
  },
  sparkle: {
    dur: 0.8,
    seed: 27,
    layers: sparkleNotes.map((f, i) => ({ wave: "sine" as const, f0: f, at: i * 0.055, tau: 0.12, dur: 0.45, gain: 1 - i * 0.08 })),
  },
  bonk: {
    dur: 0.35,
    seed: 28,
    layers: [
      { wave: "sine", f0: 320, f1: 120, sweep: 0.05, tau: 0.08, dur: 0.3 },
      { wave: "square", f0: 160, tau: 0.03, dur: 0.1, gain: 0.3, filter: { type: "lp", f0: 900 } },
      { wave: "noise", dur: 0.03, tau: 0.008, gain: 0.3, filter: { type: "bp", f0: 800, q: 1 } },
    ],
  },
  slide: {
    dur: 0.6,
    seed: 29,
    layers: [{ wave: "sine", f0: 400, f1: 1600, sweep: 0.45, curve: 0.8, vib: { rate: 6, depth: 0.4 }, attack: 0.03, tau: 0.45, dur: 0.55 }],
  },
  kick: {
    dur: 0.5,
    seed: 30,
    layers: [
      { wave: "sine", f0: 170, f1: 45, sweep: 0.1, curve: 0.5, tau: 0.16, dur: 0.45 },
      { wave: "noise", dur: 0.02, tau: 0.006, gain: 0.3, filter: { type: "lp", f0: 1500 } },
    ],
  },
  snare: {
    dur: 0.35,
    seed: 31,
    layers: [
      { wave: "noise", dur: 0.3, tau: 0.08, filter: { type: "bp", f0: 1800, q: 0.7 } },
      { wave: "sine", f0: 200, f1: 150, sweep: 0.08, tau: 0.05, dur: 0.15, gain: 0.7 },
    ],
  },
  hat: {
    dur: 0.15,
    seed: 32,
    layers: [{ wave: "noise", dur: 0.14, tau: 0.03, filter: { type: "hp", f0: 7000, q: 0.8 } }],
  },
  clap: {
    dur: 0.35,
    seed: 33,
    layers: [
      ...[0, 0.012, 0.024].map((at) => ({ wave: "noise" as const, at, dur: 0.02, tau: 0.006, filter: { type: "bp" as const, f0: 1300, q: 1 } })),
      { wave: "noise", at: 0.036, dur: 0.3, tau: 0.09, filter: { type: "bp", f0: 1300, q: 1 } },
    ],
  },
  shaker: {
    dur: 0.22,
    seed: 34,
    layers: [{ wave: "noise", dur: 0.2, attack: 0.03, tau: 0.045, filter: { type: "hp", f0: 5000, q: 0.8 } }],
  },
};

/** The sound as 48 kHz mono samples. Throws for an unknown id. */
export function renderKit(id: string): Float32Array {
  const r = RECIPES[id];
  if (!r) throw new Error(`unknown kit sound: ${id}`);
  return renderRecipe(r);
}
