/**
 * Flipbook's frozen frontend contracts (Phase 22 SPEC §2.2, §4.3). The engine
 * in `src/flipbook/` has no React and never imports `src/tools/**` (the
 * architecture test enforces it). Wave 1 packages build on these shapes; add
 * to them, never change them.
 *
 * The document types below are hand-written mirrors of `modules/flipbook/
 * document.go` (`FlipDoc` & co). Once the bindings are regenerated they
 * describe the same JSON; Go's fixed-size arrays (`Inks`, `Layers`) are plain
 * arrays here with the invariants noted.
 */

// ── ink model ───────────────────────────────────────────────────────────────

/** 0 = clear, 1..16 = ink slot (`doc.inks[index - 1]`). */
export type InkIndex = number;
/** The three ink layers, bottom to top in `FlipDoc.layers`: "c", "b", "a". */
export type LayerId = "a" | "b" | "c";
export const LAYER_ORDER: readonly LayerId[] = ["c", "b", "a"];
export const MAX_INK = 16;

export type PatternId = "solid" | "tone12" | "tone25" | "tone50" | "tone75" | "hlines" | "vlines" | "diag" | "diag2" | "dots" | "grid" | "brick";
export type ToolId = "pen" | "eraser" | "line" | "fill" | "select" | "stamp" | "eyedropper" | "hand";

/** One layer of one frame: row-major ink indexes, `data.length === w * h`. */
export interface InkBitmap {
  w: number;
  h: number;
  data: Uint8Array;
}
export interface Tip {
  /** 1, 2, 3, 4, 6, 8, 12, 16, 24 or 32. */
  size: number;
  shape: "round" | "square";
  pattern: PatternId;
  pressure: boolean;
}

// ── the document (mirrors modules/flipbook/document.go) ─────────────────────

export interface FlipLayer {
  id: LayerId;
  name: string;
  hidden: boolean;
  locked: boolean;
}
export interface FlipFrame {
  id: string;
  /** 1..60 ticks. */
  hold: number;
  /** "" = the document's paper. */
  paper?: string;
  /** Photo ID: the frame's backdrop (exported). */
  photo?: string;
  /** Photo ID shown on the Desk only (tracing). */
  guide?: string;
  /** Layer IDs that have a `.ink` file for this frame. */
  inked: LayerId[];
  /** Bumps on every ink save: the thumbnail and cache key. */
  rev: number;
}
export interface FlipSound {
  id: string;
  name: string;
  kind: "kit" | "recorded" | "imported";
  kitId?: string;
  source?: string;
  durationMs: number;
}
export interface FlipCue {
  id: string;
  /** 0..3. */
  lane: number;
  /** Frame ID: the cue moves with its frame. */
  frame: string;
  sound: string;
  /** dB, -24..12. */
  gain: number;
}
export interface FlipMusic {
  file: string;
  name: string;
  source: string;
  offsetMs: number;
  gain: number;
  durationMs: number;
}
export interface FlipDoc {
  version: number;
  width: number;
  height: number;
  fps: number;
  loop: boolean;
  paper: string;
  /** Exactly 16 colours "#rrggbb": ink index i + 1. */
  inks: string[];
  /** 8 or 16 visible slots. */
  shown: number;
  /** Exactly 3, bottom to top: ids "c", "b", "a". */
  layers: FlipLayer[];
  frames: FlipFrame[];
  sounds: FlipSound[];
  cues: FlipCue[];
  music?: FlipMusic | null;
  cover: string;
  /** JSON of `FlipView` (the frontend's own settings; opaque to Go). */
  view: string;
}

export const DOC_VERSION = 1;
export const SPEED_STEPS = [1, 2, 3, 4, 6, 8, 12, 15, 24, 30] as const;
export const MAX_FRAMES = 999;
export const SOUND_LANES = 4;

// ── view state (FlipDoc.view) ───────────────────────────────────────────────

export interface ShootPrefs {
  deviceId: string;
  mirror: boolean;
  grid: boolean;
  /** Ghost photo opacity 0..1. */
  ghost: number;
  ghostInk: boolean;
  /** Hold of a captured frame. */
  hold: number;
  intervalS: number;
  intervalMax: number;
}
export interface FlipView {
  layout: "side" | "stacked" | "desk" | "popout";
  swapped: boolean;
  onion: { before: 0 | 1 | 2 | 3; after: 0 | 1 | 2; opacity: number; tint: boolean; photos: boolean };
  newFrame: "blank" | "copy" | "copy-top";
  layer: LayerId;
  ink: InkIndex;
  tool: ToolId;
  tip: Tip;
  fillSees: "all" | "layer";
  steady: number;
  guideOpacity: number;
  shoot: ShootPrefs;
  mutedLanes: boolean[];
}

// ── history (frontend/src/flipbook/history.ts, Wave 1) ──────────────────────

export interface InkPatch {
  frame: string;
  layer: LayerId;
  x: number;
  y: number;
  w: number;
  h: number;
  before: Uint8Array;
  after: Uint8Array;
}
/**
 * Order, holds, papers, photos, guides and cues of the frames at one moment.
 * `inks` holds the compressed `.ink` bytes (key "<frame>/<layer>") of frames
 * that were removed, so undoing a delete brings the drawings back.
 */
export interface FrameSnapshot {
  frames: FlipFrame[];
  cues: FlipCue[];
  /** The current frame index to return to. */
  current: number;
  inks?: Record<string, Uint8Array>;
}
/** Inks, layers, speed, loop, music, sounds and paper. */
export interface DocSnapshot {
  inks: string[];
  shown: number;
  paper: string;
  layers: FlipLayer[];
  fps: number;
  loop: boolean;
  music: FlipMusic | null;
  sounds: FlipSound[];
  cues: FlipCue[];
}
export type HistoryOp =
  | { kind: "ink"; patches: InkPatch[] }
  | { kind: "frames"; before: FrameSnapshot; after: FrameSnapshot }
  | { kind: "doc"; before: DocSnapshot; after: DocSnapshot };

// ── compositing ─────────────────────────────────────────────────────────────

/** A decoded photo or guide: RGBA bytes, exactly the flipbook's size. */
export interface PhotoPixels {
  w: number;
  h: number;
  data: Uint8ClampedArray;
}
/** What a compositor takes for a photo: pixels (CPU) or a bitmap (GL, and CPU where a canvas exists). */
export type PhotoImage = PhotoPixels | ImageBitmap;

/** One layer of a frame to draw (document order: bottom to top). */
export interface ComposeLayer {
  id: LayerId;
  hidden: boolean;
  /** null = nothing drawn on this layer of this frame. */
  bitmap: InkBitmap | null;
}
/** Everything a compositor needs to draw one frame; the cache key is (id, rev). */
export interface ComposeFrame {
  id: string;
  rev: number;
  /** The frame's resolved paper colour (the frame's own or the document's). */
  paper: string;
  /** Backdrop, exported. */
  photo: PhotoImage | null;
  /** Tracing guide: Desk only, never exported. */
  guide: PhotoImage | null;
  guideOpacity: number;
  layers: ComposeLayer[];
}
/** Onion skin: neighbouring frames drawn ghosted on the Desk only. */
export interface OnionFrame {
  frame: ComposeFrame;
  side: "before" | "after";
  /** 1 = the nearest frame. */
  distance: number;
}
export interface OnionFrames {
  frames: OnionFrame[];
  /** 0..1, the nearest frame's strength; farther ones fade. */
  opacity: number;
  /** Before frames tinted warm, after frames cool. */
  tint: boolean;
  /** Include photos in the ghost. */
  photos: boolean;
}

/** `composite/cpu.ts` and `composite/gl.ts` both implement it. */
export interface Compositor {
  setPalette(paper: string, inks: readonly string[]): void;
  /** "stage" draws the exact composite; "desk" adds guide and onion skin. */
  drawFrame(target: "stage" | "desk", f: ComposeFrame, onion?: OnionFrames): void;
  uploadRect(frame: string, layer: LayerId, bmp: InkBitmap, x: number, y: number, w: number, h: number): void;
  readThumb(f: ComposeFrame, width: number): Promise<ImageBitmap>;
  dispose(): void;
}

// ── camera (camera/camera.ts, Wave 1; a fake implements it in tests) ────────

export type CameraErrorCode = "denied" | "notFound" | "inUse" | "failed";
export class CameraError extends Error {
  readonly code: CameraErrorCode;
  constructor(code: CameraErrorCode, message: string) {
    super(message);
    this.name = "CameraError";
    this.code = code;
  }
}
export interface Camera {
  devices(): Promise<MediaDeviceInfo[]>;
  /** Throws `CameraError`. */
  start(deviceId: string, w: number, h: number): Promise<MediaStream>;
  /** Cover-fit JPEG, quality 0.92. */
  capture(w: number, h: number, mirror: boolean): Promise<Blob>;
  stop(): void;
  readonly live: boolean;
}
