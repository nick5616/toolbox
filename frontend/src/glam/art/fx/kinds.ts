/**
 * The look of each particle kind (SPEC §5.4): which shapes, what colours, how many, how long they live and how they
 * move. Pure data. `life` is in seconds of motion time and never above 8 (the engine's lookback rule: a frame is a
 * function of the payload, the seed and the motion phase, and a particle forgets everything after one life).
 */
import type { FxKind, Emitter } from "../../types";
import type { ParticleId } from "../ids";

export type Motion = "twinkle" | "rise" | "fall" | "drift" | "flutter" | "beam";
/** 0 solid, 1 bubble, 2 bokeh, 3 glow, 4 beam. */
export type Style = 0 | 1 | 2 | 3 | 4;

export interface ParticleKindCfg {
  shapes: ParticleId[];
  /** Default palette (sRGB hex); `rainbow` cycles hues instead. */
  palette: string[];
  /** Slots for a full-screen emitter at amount 1. */
  count: number;
  /** Seconds, [min, max] ≤ 8. */
  life: [number, number];
  /** Half size in face-widths-ish units (see `UNIT` in system.ts), [min, max]. */
  size: [number, number];
  motion: Motion;
  /** Travel over one life, in photo heights. */
  travel: number;
  /** Sideways sway (photo heights) and spin (turns per life). */
  sway: number;
  spin: number;
  /** 0..1 how much the size pulses. */
  twinkle: number;
  alpha: [number, number];
  style: Style;
  rainbow?: boolean;
}

export const MAX_LIFE_SEC = 8;

export const PARTICLE_KINDS: Record<string, ParticleKindCfg> = {
  sparkles: {
    shapes: ["sparkle4", "sparkle8", "sparkle4"], palette: ["#fff7d1", "#ffffff", "#ffd9f3", "#d6f2ff"],
    count: 70, life: [2, 4], size: [0.035, 0.09], motion: "twinkle", travel: 0.04, sway: 0.01, spin: 0.1, twinkle: 1, alpha: [0.8, 1], style: 3,
  },
  hearts: {
    shapes: ["heart"], palette: ["#ff5f93", "#ff9ec0", "#ffc2d9", "#ff7aa8"],
    count: 28, life: [4, 7], size: [0.05, 0.12], motion: "rise", travel: 0.55, sway: 0.05, spin: 0.08, twinkle: 0.1, alpha: [0.8, 1], style: 0,
  },
  stars: {
    shapes: ["star5", "sparkle4", "star5"], palette: ["#ffe27a", "#fff3b0", "#ffffff", "#ffc2e6"],
    count: 34, life: [3, 6], size: [0.04, 0.1], motion: "twinkle", travel: 0.06, sway: 0.015, spin: 0.2, twinkle: 0.6, alpha: [0.85, 1], style: 3,
  },
  petals: {
    shapes: ["petal"], palette: ["#ffc2d6", "#ffb0c8", "#ffd9e6", "#ff9fba"],
    count: 40, life: [6, 8], size: [0.07, 0.14], motion: "fall", travel: 1.1, sway: 0.09, spin: 1.6, twinkle: 0, alpha: [0.8, 0.95], style: 0,
  },
  snow: {
    shapes: ["dot", "dot", "snowflake"], palette: ["#ffffff", "#eaf6ff"],
    count: 110, life: [6, 8], size: [0.015, 0.06], motion: "fall", travel: 1.1, sway: 0.05, spin: 0.3, twinkle: 0, alpha: [0.7, 1], style: 0,
  },
  confetti: {
    shapes: ["confetti-rect", "confetti-curl", "dot", "confetti-rect"], palette: ["#ff6fa8", "#ffd23f", "#5fd3ff", "#9b8cff", "#7be08f", "#ff9a5a"],
    count: 80, life: [4, 7], size: [0.05, 0.1], motion: "fall", travel: 1.2, sway: 0.06, spin: 3, twinkle: 0, alpha: [0.9, 1], style: 0,
  },
  bubbles: {
    shapes: ["bubble"], palette: ["#bfe9ff", "#ffd1f0", "#d9ffe9"],
    count: 26, life: [5, 8], size: [0.05, 0.16], motion: "rise", travel: 0.7, sway: 0.04, spin: 0, twinkle: 0, alpha: [0.8, 1], style: 1,
  },
  bokeh: {
    shapes: ["bokeh-disc", "bokeh-hex", "bokeh-disc"], palette: ["#ffd1f0", "#fff3b0", "#bfe9ff", "#ffffff"],
    count: 24, life: [6, 8], size: [0.12, 0.34], motion: "drift", travel: 0.12, sway: 0.03, spin: 0, twinkle: 0.15, alpha: [0.3, 0.55], style: 2,
  },
  embers: {
    shapes: ["ember", "dot"], palette: ["#ffb347", "#ff7a3d", "#ffd37a"],
    count: 56, life: [3, 6], size: [0.02, 0.06], motion: "rise", travel: 0.7, sway: 0.05, spin: 0, twinkle: 0.5, alpha: [0.8, 1], style: 3,
  },
  leaves: {
    shapes: ["leaf"], palette: ["#7fc66d", "#a8d96a", "#f2b04a", "#e8803a"],
    count: 30, life: [6, 8], size: [0.08, 0.14], motion: "fall", travel: 1.1, sway: 0.1, spin: 1.2, twinkle: 0, alpha: [0.9, 1], style: 0,
  },
  butterflies: {
    shapes: ["butterfly"], palette: ["#ff9ed8", "#9ad7ff", "#ffd75e", "#b79cff"],
    count: 7, life: [6, 8], size: [0.18, 0.3], motion: "flutter", travel: 0.2, sway: 0.1, spin: 0, twinkle: 0, alpha: [0.95, 1], style: 0,
  },
  "glitter-dust": {
    shapes: ["glitter-flake", "dot", "glitter-flake"], palette: ["#ffe9a8", "#ffd1f0", "#bff4ff", "#ffffff"],
    count: 240, life: [2, 5], size: [0.012, 0.035], motion: "twinkle", travel: 0.08, sway: 0.02, spin: 1, twinkle: 1, alpha: [0.8, 1], style: 3,
  },
  rainbow: {
    shapes: ["sparkle4", "dot", "star5"], palette: [],
    count: 56, life: [3, 6], size: [0.03, 0.08], motion: "rise", travel: 0.3, sway: 0.06, spin: 0.3, twinkle: 0.7, alpha: [0.85, 1], style: 3, rainbow: true,
  },
  lasers: {
    shapes: ["dot"], palette: ["#ff3d81", "#3df2ff", "#a6ff3d"],
    count: 5, life: [3, 6], size: [0.05, 0.08], motion: "beam", travel: 0, sway: 0, spin: 0, twinkle: 0.2, alpha: [0.85, 1], style: 4,
  },
};

/** Slots per emitter relative to a full-screen emitter. */
export const EMITTER_DENSITY: Record<Emitter, number> = {
  screen: 1,
  highlights: 1.8,
  "around-head": 0.55,
  mouth: 0.4,
  eyes: 0.3,
  cheeks: 0.35,
};

/** Hard cap on slots per item. */
export const MAX_SLOTS = 400;

export function kindCfg(kind: FxKind): ParticleKindCfg | undefined {
  return PARTICLE_KINDS[kind];
}
