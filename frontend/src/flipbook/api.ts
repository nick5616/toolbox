/**
 * Flipbook engine API (Phase 22, architect contract for Wave 1).
 *
 * F1 (ink engine) and F2 (time, sound, camera) implement these in the files
 * named on each item; F4 and F5 (the UI) consume them. Keep the names and
 * shapes: they are frozen for Wave 1. Implementations live in the files named,
 * and each file re-exports its factory under the name given here.
 */
import type {
  Camera,
  Compositor,
  FlipDoc,
  HistoryOp,
  InkBitmap,
  InkIndex,
  InkPatch,
  LayerId,
  PatternId,
  Tip,
} from "./types";

/** Integer rectangle in canvas pixels. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
  /** 0..1; 1 when the device has no pressure. */
  pressure?: number;
}

// ── F1: ink/raster.ts ──────────────────────────────────────────────────────

export type InkMode = "pen" | "eraser";

/**
 * Stamps the tip along from→to (DDA, §2.4) into bmp, honouring the tip's
 * pattern (anchored to canvas x&7, y&7) and pressure. Eraser writes 0 where the
 * pattern is on. Returns the dirty rect clipped to the bitmap (w = 0 if none).
 * `drawSegment` (ink/raster.ts)
 */
export type DrawSegment = (bmp: InkBitmap, from: Point, to: Point, tip: Tip, ink: InkIndex, mode: InkMode) => Rect;

/** Copies the bytes of rect out of bmp (row-major, rect.w × rect.h). `readRect` (ink/raster.ts) */
export type ReadRect = (bmp: InkBitmap, r: Rect) => Uint8Array;
/** Writes bytes (rect.w × rect.h) into bmp. `writeRect` (ink/raster.ts) */
export type WriteRect = (bmp: InkBitmap, r: Rect, bytes: Uint8Array) => void;

// ── F1: ink/fill.ts ────────────────────────────────────────────────────────

/**
 * 4-connected fill at (x, y) of `target`. `boundary` decides what stops the
 * fill: a pixel is a wall when any bitmap in `boundary` is non-zero there and
 * differs from the seed's region (sees "all": every visible layer; sees
 * "layer": [target]). Writes `ink` where `pattern` is on. Returns the dirty
 * rect, or null when nothing changed. `floodFill` (ink/fill.ts)
 */
export type FloodFill = (
  target: InkBitmap,
  boundary: readonly InkBitmap[],
  x: number,
  y: number,
  ink: InkIndex,
  pattern: PatternId,
) => Rect | null;

// ── F1: ink/select.ts ──────────────────────────────────────────────────────

/** A lifted selection: its pixels (0 = transparent) and where they sit. */
export interface Selection {
  bmp: InkBitmap;
  x: number;
  y: number;
  /** Mask of the original area (lasso or rect), same size as bmp. */
  mask: Uint8Array;
}

export interface SelectOps {
  /** Lifts the pixels inside a rect or polygon (lasso) out of bmp (clears them unless copy). */
  lift(bmp: InkBitmap, area: Rect | readonly Point[], copy: boolean): Selection | null;
  /** Writes a selection back (non-zero pixels replace). Returns the dirty rect. */
  stamp(bmp: InkBitmap, sel: Selection): Rect;
  scale(sel: Selection, sx: number, sy: number): Selection; // nearest neighbour
  rotate(sel: Selection, degrees: number): Selection; // 90° steps exact; free = nearest, inverse map
  flip(sel: Selection, axis: "h" | "v"): Selection;
}
/** `selectOps` (ink/select.ts) */
export type CreateSelectOps = () => SelectOps;

// ── F1: stamps/builtin.ts ──────────────────────────────────────────────────

export interface StampDef {
  id: string;
  name: string;
  /** Indexes 0 (clear) / 1 (ink): drawn in the current ink and pattern. User stamps keep 0..16. */
  bmp: InkBitmap;
  user?: boolean;
}
/** `BUILTIN_STAMPS: readonly StampDef[]` (32 entries), `encodeStamp(bmp) → base64 RLE`, `decodeStamp(s) → InkBitmap` (stamps/builtin.ts) */
export type EncodeStamp = (bmp: InkBitmap) => string;
export type DecodeStamp = (s: string, w: number, h: number) => InkBitmap;

// ── F1: composite/gl.ts ────────────────────────────────────────────────────

/** WebGL2 compositor on `canvas` (falls back to the CPU one when WebGL2 is missing). `createCompositor` (composite/gl.ts) */
export type CreateCompositor = (canvas: HTMLCanvasElement, width: number, height: number) => { compositor: Compositor; gl: boolean };

// ── F1: frames/cache.ts + frames/saver.ts ──────────────────────────────────

export interface InkStore {
  /** Decoded bitmap of a frame layer (empty bitmap when the layer has no ink). Cached (LRU, §4.3 budget). */
  get(frame: string, layer: LayerId): Promise<InkBitmap>;
  /** Synchronous peek when decoded (for drawing without awaiting); null if not decoded yet. */
  peek(frame: string, layer: LayerId): InkBitmap | null;
  /** Marks a frame layer changed (queues a save; bumps the frame's rev on save). */
  markDirty(frame: string, layer: LayerId): void;
  /** Forget everything of a frame (after delete; the files stay until Compact). */
  drop(frame: string): void;
  /** Copies a frame's inks to a new frame ID (duplicate / "copy of this frame"); layers limit what's copied. */
  copy(from: string, to: string, layers?: readonly LayerId[]): Promise<void>;
}

export type SaveStatus = "saved" | "saving" | "retrying";

export interface Saver {
  /** Saves dirty inks (≤ 8 MiB per call), then the document. Resolves when both are stored. */
  flush(doc: FlipDoc, name: string): Promise<void>;
  /** Schedules a flush 1.5 s after the last call (autosave). */
  schedule(doc: FlipDoc, name: string): void;
  readonly status: SaveStatus;
  subscribe(fn: (s: SaveStatus) => void): () => void;
}

/** Talks to FlipbookService.Inks / SaveInks / SaveDoc (injected for tests). */
export interface InkBackend {
  inks(projectId: string, keys: string[]): Promise<Record<string, string>>; // "<frame>/<layer>" → base64 .ink
  saveInks(projectId: string, inks: Record<string, string>): Promise<void>; // "" deletes
  saveDoc(projectId: string, name: string, doc: FlipDoc): Promise<void>;
}

/** `createInkStore(projectId, doc, backend)` (frames/cache.ts), `createSaver(projectId, store, backend)` (frames/saver.ts) */
export type CreateInkStore = (projectId: string, width: number, height: number, backend: InkBackend) => InkStore;
export type CreateSaver = (projectId: string, store: InkStore, backend: InkBackend) => Saver;

// ── F1: history.ts ─────────────────────────────────────────────────────────

export interface History {
  push(op: HistoryOp): void;
  /** Returns the op to apply in reverse (the caller applies it), or null. */
  undo(): HistoryOp | null;
  redo(): HistoryOp | null;
  canUndo(): boolean;
  canRedo(): boolean;
  clear(): void;
}
/** `createHistory({maxSteps: 200, maxBytes: 256 MiB})` (history.ts); `patchFor(frame, layer, before, after, rect)` builds an InkPatch. */
export type CreateHistory = (opts?: { maxSteps?: number; maxBytes?: number }) => History;
export type PatchFor = (frame: string, layer: LayerId, rect: Rect, before: Uint8Array, after: Uint8Array) => InkPatch;

// ── F1: thumbs.ts ──────────────────────────────────────────────────────────

/** Renders the cover (≤ 512 px JPEG data URL) and the reel sprite (≤ 16 frames, 160 px wide, one row). `renderThumbs` (thumbs.ts) */
export type RenderThumbs = (
  doc: FlipDoc,
  store: InkStore,
  photo: (photoId: string) => Promise<ImageBitmap | null>,
) => Promise<{ thumb: string; reel: string }>;

// ── F2: playback.ts ────────────────────────────────────────────────────────

export interface Player {
  play(fromFrame: number): void;
  stop(): void;
  seek(frame: number): void;
  readonly playing: boolean;
  /** Called on every displayed frame change (rAF), with the frame index. */
  onFrame(fn: (index: number) => void): () => void;
  /** Re-reads the document (holds, fps, cues, music) without stopping. */
  update(doc: FlipDoc): void;
  setMuted(lanes: readonly boolean[], all: boolean): void;
  dispose(): void;
}

/** Sound sources: decoded buffers for a sound ID and the music. */
export interface SoundSource {
  sound(id: string): Promise<AudioBuffer | null>;
  music(): Promise<AudioBuffer | null>;
}

/** `createPlayer(doc, sounds, {ctx?})` (playback.ts): AudioContext clock, cues/music scheduled 200 ms ahead. */
export type CreatePlayer = (doc: FlipDoc, sounds: SoundSource, opts?: { ctx?: AudioContext }) => Player;

// ── F2: sound/ ─────────────────────────────────────────────────────────────

export interface KitSound {
  id: string;
  name: string;
  group: "cartoon" | "things" | "drums";
}
/** `KIT: readonly KitSound[]` (24), `renderKit(id) → Float32Array` 48 kHz mono (sound/kit.ts + synth.ts), `encodeWav(samples, rate, channels) → Uint8Array` and `decodeWavHeader` (sound/wav.ts). */
export type RenderKit = (id: string) => Float32Array;
export type EncodeWav = (samples: Float32Array, sampleRate: number, channels: 1 | 2) => Uint8Array;

export interface Recorder {
  /** Starts the microphone (§0.2 rules: badge, auto stop). Throws CameraError codes for mic too. */
  start(): Promise<void>;
  /** Stops and returns a 48 kHz s16le WAV. */
  stop(): Promise<Uint8Array>;
  cancel(): void;
  readonly live: boolean;
  /** 0..1 level for a meter. */
  level(): number;
}
/** `createRecorder({media?})` (sound/recorder.ts) */
export type CreateRecorder = (opts?: { media?: MediaDevices; maxMs?: number }) => Recorder;

// ── F2: camera/ ────────────────────────────────────────────────────────────

/**
 * `createCamera({media?, idleMs?})` (camera/camera.ts) implements `Camera`
 * from types.ts with the §0.2 privacy timers: stops after `idleMs` (default
 * 5 min) without a capture, and when the document becomes hidden.
 * `startInterval(everyS, max, onShot, {now?, setTimeout?})` (camera/capture.ts)
 * runs the drift-free interval timer and pauses while hidden.
 */
export type CreateCamera = (opts?: { media?: MediaDevices; idleMs?: number }) => Camera;
export interface IntervalTimer {
  stop(): void;
  readonly shots: number;
  /** ms until the next shot (for the countdown ring). */
  remaining(): number;
}
export type StartInterval = (everyS: number, max: number, onShot: () => Promise<void> | void) => IntervalTimer;
