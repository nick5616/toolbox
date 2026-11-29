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
// The real engine (F1 ink engine, F2 player), wired at integration. The
// stand-ins in ./engine/ remain as test fakes.
import { createCompositor } from "@/flipbook/composite/gl";
import { createInkStore } from "@/flipbook/frames/cache";
import { createSaver } from "@/flipbook/frames/saver";
import { createHistory, patchFor } from "@/flipbook/history";
import { floodFill } from "@/flipbook/ink/fill";
import { drawSegment, readRect, writeRect } from "@/flipbook/ink/raster";
import { selectOps } from "@/flipbook/ink/select";
import { createPlayer as realCreatePlayer } from "@/flipbook/playback";
import { createPlayer as silentPlayer } from "./engine/play";
import {
  BUILTIN_STAMPS,
  decodeStamp,
  encodeStamp,
} from "@/flipbook/stamps/builtin";
import { renderThumbs } from "@/flipbook/thumbs";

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
  selectOps,
  readRect,
  writeRect,
  createCompositor,
  createInkStore,
  createSaver,
  createHistory,
  patchFor,
  renderThumbs,
  // Without WebAudio (tests, very old webviews) playback runs silently.
  createPlayer: (doc, sounds, opts) =>
    typeof AudioContext !== "undefined" || opts?.ctx
      ? realCreatePlayer(doc, sounds, opts)
      : silentPlayer(doc, sounds, opts),
  BUILTIN_STAMPS,
  encodeStamp,
  decodeStamp,
};
