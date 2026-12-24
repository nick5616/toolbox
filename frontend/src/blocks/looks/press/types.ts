/**
 * Overprint's prints: the input. A print is one to four songs (groups), each in
 * one ink, laid out on a sheet. Lane energies are 0..1 and cover the print's
 * own time evenly, from 0 to 1.
 */
export type PressLaneKind = "vocals" | "drums" | "bass" | "music";

export interface PressLane {
  kind: PressLaneKind;
  energy: ArrayLike<number>;
}

export interface PressGroup {
  id: string;
  name?: string;
  /** Index into INKS (wraps), or any "#rrggbb". */
  ink: number | string;
  lanes: PressLane[];
  /** A photograph printed in this ink: how much ink each point takes, 0..255, COVER x COVER. Absent = flat ink. */
  cover?: Uint8Array | undefined;
}

export const COVER = 256;

/** A stretch of one song's lane placed on the print's time. */
export interface PressBlock {
  group: number;
  lane: PressLaneKind;
  /** Where it sits in the print, 0..1. */
  from: number;
  to: number;
  /** Where reading starts in the lane, 0..1. */
  src: number;
}

export const LAYOUTS = ["round", "split", "petals", "bands", "nested", "scattered", "weave", "spiral", "rays", "mirror"] as const;
export type PressLayoutName = (typeof LAYOUTS)[number];

export interface PressPrint {
  id: string;
  /** 1 to 4. */
  groups: PressGroup[];
  /** Absent or empty: every lane plays straight through. */
  blocks?: PressBlock[];
  layout: PressLayoutName;
  seed: number;
  /** Turns the whole design, radians. */
  angle: number;
  /** Out-of-register nudge per group, in thousandths of the sheet's width. */
  registration?: [number, number][];
}

export interface PressState {
  /** 0..1: the second (and later) ink going down, left to right. Absent = printed. */
  progress?: number;
  /** 0..1: torn off the wall. The tear's shape comes from the print's seed. */
  torn?: boolean;
  /** 0..1: the bottom right corner lifting. */
  curl?: number;
  /** 0..1 of the print's time: marks what's playing. */
  playhead?: number;
}
