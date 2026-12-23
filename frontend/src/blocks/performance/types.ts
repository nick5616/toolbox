/**
 * A performance as moves (SPEC "The performance map"). The shapes mirror
 * modules/jam's Gesture, Cut and Version, so bindings pass straight through.
 * Everything in this block is pure: no DOM but the canvas it is handed.
 */
export interface Point {
  /** 0..1 of the move's duration. */
  t: number;
  /** 0..1 of the control's range. */
  v: number;
}

export interface Move {
  id: string;
  control: string;
  target: string;
  /** Session time. */
  startMs: number;
  durationMs: number;
  from: number;
  to: number;
  curve: Point[];
  raw: Point[];
  seed: number;
  layer: number;
  off: boolean;
}

export interface Cut {
  id: string;
  startMs: number;
  endMs: number;
}

export interface Version {
  id: string;
  name: string;
  moves: Move[];
  cuts: Cut[];
}

export interface TempoPoint {
  ms: number;
  beat: number;
  /** 0 = stopped. */
  bpm: number;
}

export type MoveKind = "knob" | "switch" | "step" | "jump";

/** What a picture or a sentence needs to know about the control a move is on. */
export interface ControlInfo {
  /** "Music", "Side A", "" for the whole board. */
  target: string;
  /** "filter", "low", "volume". */
  label: string;
  kind: MoveKind;
  family: Family;
  /** Real value from the 0..1 one, written for a person. */
  format(n: number): string;
  /** 0..1 of where the control rests. */
  neutral: number;
  /** A CSS colour for this target's light. */
  color: string;
  hidden?: boolean;
}

export type Family = "level" | "filter" | "tone" | "space" | "time" | "mix";

export const FAMILIES: ReadonlyArray<{ id: Family; label: string }> = [
  { id: "filter", label: "Filter" },
  { id: "tone", label: "EQ" },
  { id: "level", label: "Level" },
  { id: "space", label: "Space" },
  { id: "time", label: "Time" },
  { id: "mix", label: "Mix" },
];

export type Describe = (target: string, control: string) => ControlInfo;
