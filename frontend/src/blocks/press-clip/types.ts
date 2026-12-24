/**
 * A clip to share: a print being printed and played, as frames of a video.
 * ClipSpec holds everything a frame needs, so a frame is a pure function of
 * (spec, time). Times are seconds from the clip's first frame.
 */
import type { PressLaneKind, PressLayoutName } from "@/blocks/looks/press";

export type ClipStyle = "paper" | "night";
export type ClipFormat = "tall" | "square" | "wide";

export const SIZES: Record<ClipFormat, { width: number; height: number }> = {
  tall: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
  wide: { width: 1920, height: 1080 },
};

/** Loudness envelopes are sampled this often. */
export const LEVEL_HZ = 20;

export interface ClipPlate {
  /** "#rrggbb". */
  ink: string;
  /** How much this ink's song is sounding, 0..1, LEVEL_HZ. */
  level: number[];
}

export interface ClipPress {
  id: string;
  seed: number;
  layout: PressLayoutName;
  angle: number;
  groups: { id: string; ink: string; lanes: { kind: PressLaneKind; energy: number[] }[]; cover: string }[];
}

export interface ClipSong {
  name: string;
  ink: string;
}

/** A stretch in which one song leads. */
export interface ClipSection {
  from: number;
  to: number;
  name: string;
  /** A chorus or a drop: everything goes bolder. */
  lift: boolean;
  /** The leading song's plate. */
  plate: number;
  /** Who leads, by name. */
  song: string;
}

export interface ClipWord {
  at: number;
  end: number;
  text: string;
}

export interface ClipLine {
  at: number;
  end: number;
  words: ClipWord[];
  plate: number;
}

export interface ClipSpec {
  style: ClipStyle;
  width: number;
  height: number;
  fps: number;
  seconds: number;
  name: string;
  /** "7/30", as pencilled on the sheet. */
  edition: string;
  songs: ClipSong[];
  plates: ClipPlate[];
  press: ClipPress;
  sections: ClipSection[];
  lines: ClipLine[];
  /** Hits to shake the plates, by time. */
  kicks: { at: number; amt: number }[];
  /** The bass, 0..1, LEVEL_HZ. */
  bass: number[];
  /** Bar times in the clip, seconds (the first may be before 0). */
  bars: number[];
}
