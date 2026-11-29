/**
 * Undo and redo (SPEC §4.3): ink patches, frame-order snapshots and document
 * snapshots, at most 200 steps and 256 MB (counting patch bytes), oldest
 * dropped first. The history only stores and orders operations: `undo()`
 * returns the op and the caller applies it in reverse (ink: write `before`;
 * frames/doc: restore `before`), `redo()` returns it to apply forward.
 *
 * A frames op that removes frames carries their compressed inks in
 * `FrameSnapshot.inks` (`InkStoreExt.pack` makes them, `restore` brings them
 * back), so undoing a delete returns the drawings too.
 *
 * Also here: `patchFor`, `applyInkPatch`, and `createStrokeRecorder`, which
 * records a stroke's "before" pixels as it grows, without ever copying the
 * whole canvas.
 */
import type { CreateHistory, History, PatchFor, Rect } from "./api";
import { clipRect, readRect, writeRect } from "./ink/raster";
import type { HistoryOp, InkBitmap, InkPatch, LayerId } from "./types";

export const HISTORY_MAX_STEPS = 200;
export const HISTORY_MAX_BYTES = 256 * 1024 * 1024;

/** Rough cost of the non-pixel parts of an op (document snapshots, frame lists). */
const FRAME_BYTES = 160;
const DOC_BYTES = 2048;

/** How many bytes an op holds (patch bytes, stored inks, a flat estimate for the metadata). */
export function opBytes(op: HistoryOp): number {
  switch (op.kind) {
    case "ink": {
      let n = 0;
      for (const p of op.patches) n += p.before.length + p.after.length + 64;
      return n;
    }
    case "frames": {
      let n = 256;
      for (const s of [op.before, op.after]) {
        n += (s.frames.length + s.cues.length) * FRAME_BYTES;
        if (s.inks) for (const v of Object.values(s.inks)) n += v.length;
      }
      return n;
    }
    case "doc":
      return DOC_BYTES;
  }
}

export const createHistory: CreateHistory = (opts = {}): History => {
  const maxSteps = opts.maxSteps ?? HISTORY_MAX_STEPS;
  const maxBytes = opts.maxBytes ?? HISTORY_MAX_BYTES;
  let done: Array<{ op: HistoryOp; bytes: number }> = [];
  let undone: Array<{ op: HistoryOp; bytes: number }> = [];
  let total = 0; // bytes of both stacks

  const trim = (): void => {
    // Redo entries are the newest by construction; drop the oldest done entries first.
    while (done.length > 0 && (done.length + undone.length > maxSteps || total > maxBytes) && done.length + undone.length > 1) {
      const e = done.shift();
      if (e) total -= e.bytes;
    }
  };

  return {
    push(op) {
      for (const e of undone) total -= e.bytes;
      undone = [];
      const bytes = opBytes(op);
      done.push({ op, bytes });
      total += bytes;
      trim();
    },
    undo() {
      const e = done.pop();
      if (!e) return null;
      undone.push(e);
      return e.op;
    },
    redo() {
      const e = undone.pop();
      if (!e) return null;
      done.push(e);
      return e.op;
    },
    canUndo: () => done.length > 0,
    canRedo: () => undone.length > 0,
    clear() {
      done = [];
      undone = [];
      total = 0;
    },
  };
};

export const patchFor: PatchFor = (frame, layer, rect, before, after): InkPatch => ({
  frame,
  layer,
  x: rect.x,
  y: rect.y,
  w: rect.w,
  h: rect.h,
  before,
  after,
});

/** Writes a patch's `before` (undo) or `after` (redo) into the bitmap; returns the dirty rect. */
export function applyInkPatch(bmp: InkBitmap, p: InkPatch, direction: "undo" | "redo"): Rect {
  const r: Rect = { x: p.x, y: p.y, w: p.w, h: p.h };
  writeRect(bmp, r, direction === "undo" ? p.before : p.after);
  return clipRect(r, bmp.w, bmp.h);
}

export interface StrokeRecorder {
  /** Call with a rect a segment is about to touch (before drawing it): saves the pixels there that haven't been saved yet. */
  prepare(rect: Rect): void;
  /** The patch for everything that changed, trimmed to the changed pixels; null if nothing changed. */
  finish(frame: string, layer: LayerId): InkPatch | null;
}

/**
 * Records a stroke's "before" pixels lazily. Pixels outside the area prepared so
 * far are untouched by definition, so each growth reads only the new strip from
 * the live bitmap, and the stroke never costs a full-canvas copy.
 */
export function createStrokeRecorder(bmp: InkBitmap): StrokeRecorder {
  let box: Rect | null = null;
  let before: Uint8Array = new Uint8Array(0);
  return {
    prepare(rect) {
      const r = clipRect(rect, bmp.w, bmp.h);
      if (r.w === 0) return;
      if (!box) {
        box = r;
        before = readRect(bmp, r);
        return;
      }
      if (r.x >= box.x && r.y >= box.y && r.x + r.w <= box.x + box.w && r.y + r.h <= box.y + box.h) return;
      const x0 = Math.min(box.x, r.x);
      const y0 = Math.min(box.y, r.y);
      const x1 = Math.max(box.x + box.w, r.x + r.w);
      const y1 = Math.max(box.y + box.h, r.y + r.h);
      const next: Rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      // Fresh cells come from the live bitmap (untouched there); the old box keeps its saved pixels.
      const grown = readRect(bmp, next);
      for (let y = 0; y < box.h; y++) {
        const dst = (box.y - y0 + y) * next.w + (box.x - x0);
        grown.set(before.subarray(y * box.w, (y + 1) * box.w), dst);
      }
      box = next;
      before = grown;
    },
    finish(frame, layer) {
      if (!box) return null;
      const after = readRect(bmp, box);
      let minX = box.w;
      let minY = box.h;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < box.h; y++) {
        for (let x = 0; x < box.w; x++) {
          if (after[y * box.w + x] !== before[y * box.w + x]) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) return null;
      const tight: Rect = { x: box.x + minX, y: box.y + minY, w: maxX - minX + 1, h: maxY - minY + 1 };
      const sub = (src: Uint8Array): Uint8Array => {
        const out = new Uint8Array(tight.w * tight.h);
        for (let y = 0; y < tight.h; y++) out.set(src.subarray((minY + y) * box!.w + minX, (minY + y) * box!.w + minX + tight.w), y * tight.w);
        return out;
      };
      return patchFor(frame, layer, tight, sub(before), sub(after));
    },
  };
}
