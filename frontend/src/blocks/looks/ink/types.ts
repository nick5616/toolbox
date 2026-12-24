/**
 * Horizon's landscape: the input. Everything is in bars; curves are 0..1 and
 * cover the part's timeline evenly, `perBar` values to a bar, index 0 = bar 0.
 */
export type InkRole = "range" | "reeds" | "thread" | "mist" | "birds" | "stones";

/** The same words as core/arrange's Stage. */
export type InkStage = "seed" | "sprout" | "bud" | "bloom" | "overgrown" | "gone-to-seed" | "pressed" | "roots";

/** A song's album cover, decoded: its ranges are painted out of it. `key` names the picture. */
export interface InkCover {
  key: string;
  image: ImageBitmap | HTMLCanvasElement;
}

export interface InkPart {
  id: string;
  name?: string;
  role: InkRole;
  /** Index into PIGMENTS (wraps). */
  pigment: number;
  perBar: number;
  energy: ArrayLike<number>;
  brightness: ArrayLike<number>;
  density: ArrayLike<number>;
  /** 0..1 low to high, -1 = unpitched. Threads follow it. */
  pitch?: ArrayLike<number>;
  /** Single hits (birds, stones). */
  hits?: { bar: number; strength: number }[];
  muted?: boolean;
  /** Absent = painted from its pigment alone. */
  cover?: InkCover;
}

export interface InkBlock {
  id: string;
  part: string;
  bar: number;
  bars: number;
  stage: InkStage;
  /** 0..1 of a new thing's paint going on and drying. Absent = dry. */
  drying?: number;
}

export interface InkGhost {
  name: string;
  /** The other song's intensity, evenly over the whole scroll. */
  energy: ArrayLike<number>;
  turns: number[];
}

export interface InkPath {
  id: string;
  atBar: number;
  bars: number;
  /** -1 falls, 1 rises. */
  rise: number;
}

export interface InkPlot {
  id: string;
  bar: number;
  bars: number;
  note: string;
}

export interface InkScene {
  bars: number;
  parts: InkPart[];
  /** A part with no blocks here is bloom for the whole scroll; otherwise it lives only in its blocks. */
  blocks: InkBlock[];
  pin?: { bar: number };
  ghosts?: InkGhost[];
  paths?: InkPath[];
  plots?: InkPlot[];
  /** The drawn horizon stroke: bar and height 0..1. Shown as a pencil line. */
  horizon?: { bar: number; height: number }[];
  seed: number;
}

export interface InkView {
  from: number;
  to: number;
}

export type InkTone = "day" | "dusk";

export interface InkFrame {
  /** Bar under the travelling light; absent = no light. */
  playhead?: number;
  /** Seconds, for drift of mist and lantern. Ignored under reduced motion. */
  time?: number;
  hover?: string;
}

export type InkHit =
  | { kind: "pin"; bar: number }
  | { kind: "plot"; plot: string; bar: number }
  | { kind: "path"; path: string; bar: number }
  | { kind: "part"; part: string; block: string | null; bar: number }
  | { kind: "sky"; bar: number };
