/**
 * The ONE import point for the Flipbook engine (Phase 22 F4). Everything the
 * studio needs from `src/flipbook/` (F1's ink engine, F2's player) goes
 * through `engine`, typed with `flipbook/api.ts`. Until F1/F2 merge, the
 * stand-ins in `./engine/` implement it; the architect switches the
 * assignments below to the real modules and nothing else changes.
 *
 * Tests may `Object.assign(engine, fakes)`.
 */
import type {
  CreateCompositor,
  CreateHistory,
  CreateInkStore,
  CreatePlayer,
  CreateSaver,
  CreateSelectOps,
  DecodeStamp,
  DrawSegment,
  EncodeStamp,
  FloodFill,
  PatchFor,
  ReadRect,
  RenderThumbs,
  StampDef,
  WriteRect,
} from "@/flipbook/api";
import { createHistory, createInkStore, createSaver, patchFor } from "./engine/frames";
import { createCompositor, createPlayer, renderThumbs } from "./engine/play";
import { createSelectOps, drawSegment, floodFill, readRect, writeRect } from "./engine/raster";
import { BUILTIN_STAMPS, decodeStamp, encodeStamp } from "./engine/stamps";

export interface FlipEngine {
  drawSegment: DrawSegment;
  floodFill: FloodFill;
  selectOps: CreateSelectOps;
  readRect: ReadRect;
  writeRect: WriteRect;
  createCompositor: CreateCompositor;
  createInkStore: CreateInkStore;
  createSaver: CreateSaver;
  createHistory: CreateHistory;
  patchFor: PatchFor;
  renderThumbs: RenderThumbs;
  createPlayer: CreatePlayer;
  BUILTIN_STAMPS: readonly StampDef[];
  encodeStamp: EncodeStamp;
  decodeStamp: DecodeStamp;
}

export const engine: FlipEngine = {
  drawSegment,
  floodFill,
  selectOps: createSelectOps,
  readRect,
  writeRect,
  createCompositor,
  createInkStore,
  createSaver,
  createHistory,
  patchFor,
  renderThumbs,
  createPlayer,
  BUILTIN_STAMPS,
  encodeStamp,
  decodeStamp,
};
