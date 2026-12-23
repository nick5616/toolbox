import type { Genome } from "./genome";

/**
 * Jam's living thing: the input. One organ system per stem, lit from inside. The
 * gestures arrive as numbers the host animates; the renderer only draws.
 */
export type BodyStemKind = "bass" | "drums" | "vocals" | "music" | "other";

export interface BodyStem {
  id: string;
  kind: BodyStemKind;
  /** 0..1 now. */
  level: number;
  /** 0..1, decaying after each hit. */
  hit: number;
  /** 0..1 spectral balance. */
  bright: number;
  /** 0..1, -1 unpitched. */
  pitch: number;
  /** Level over the last few seconds, newest first (any length; 64 is plenty). */
  history: ArrayLike<number>;
  muted?: boolean;
  /** 0..1 how much of its organ there is, so a host can grow or dissolve it; default 1 (0 when muted). */
  grow?: number;
}

export interface BodyPose {
  /** Where it has been dragged, in body radii from rest (y down). */
  x: number;
  y: number;
  /** 0..1: pressed smaller and denser. */
  squeeze: number;
  /** 0..1 pulled long, along `axis` radians (0 = sideways). */
  stretch: number;
  axis: number;
  /** 0..1 floating, its low end gone. */
  lift: number;
  /** 1 at the moment of landing, decaying. */
  impact: number;
  /** 0..1: voice to one hand, band to the other. */
  split: number;
  /** 0..1 how hard it is being shaken. */
  shake: number;
  /** Turns the whole creature, radians. */
  turn: number;
}

export const REST: BodyPose = { x: 0, y: 0, squeeze: 0, stretch: 0, axis: 0, lift: 0, impact: 0, split: 0, shake: 0, turn: 0 };

export interface BodyInput {
  /** Up to 8. */
  stems: BodyStem[];
  pose: BodyPose;
  /** Sound time in seconds; the creature only breathes when this moves. */
  time: number;
  /** Beat position (whole beats + fraction): shaken fragments return on it. */
  beat: number;
  seed: number;
  /** What the animal is made like (genome.ts); without one it is grown from the stems' names. */
  genome?: Genome;
  /** Dim everything but this stem's organ. */
  focus?: string;
}
