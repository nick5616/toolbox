/**
 * Flipbook's tool store (Phase 22). Wave 0 holds only what the Stage part
 * mirrors (SPEC §4.3: the bridge carries `{docRev, frameIndex, playing,
 * playFrom, layout}` plus the document); F4 grows it into the full studio
 * store (tools, selection, history, saving). The window with the tool hosts
 * the store; the popped-out Stage holds a replica that never saves.
 */
import { create } from "zustand";
import type { FlipDoc, FlipView } from "@/flipbook/types";

export const MODULE_ID = "flipbook";

export interface FlipbookState {
  /** The open flipbook's project id ("" = none: the shelf). */
  id: string;
  doc: FlipDoc | null;
  /** Bumps on every structural document change (a replica reloads what it needs). */
  docRev: number;
  /** The current frame (index into `doc.frames`). */
  frameIndex: number;
  playing: boolean;
  /** The frame playback started from (and a seek target while playing). */
  playFrom: number;
  layout: FlipView["layout"];
  open(id: string, doc: FlipDoc): void;
  close(): void;
  setFrame(index: number): void;
  setPlaying(playing: boolean): void;
  setLayout(layout: FlipView["layout"]): void;
}

export const useFlipbook = create<FlipbookState>((set, get) => ({
  id: "",
  doc: null,
  docRev: 0,
  frameIndex: 0,
  playing: false,
  playFrom: 0,
  layout: "side",
  open: (id, doc) => set((s) => ({ id, doc, docRev: s.docRev + 1, frameIndex: 0, playing: false, playFrom: 0 })),
  close: () => set((s) => ({ id: "", doc: null, docRev: s.docRev + 1, frameIndex: 0, playing: false, playFrom: 0 })),
  setFrame: (index) => {
    const n = get().doc?.frames.length ?? 0;
    set({ frameIndex: Math.max(0, Math.min(index, Math.max(0, n - 1))) });
  },
  setPlaying: (playing) => set((s) => ({ playing, playFrom: playing ? s.frameIndex : s.playFrom })),
  setLayout: (layout) => set({ layout }),
}));

/** What the host mirrors into the Stage window (JSON-serialisable). */
export interface FlipbookBridgeValues extends Record<string, unknown> {
  id: string;
  doc: FlipDoc | null;
  docRev: number;
  frameIndex: number;
  playing: boolean;
  playFrom: number;
  layout: FlipView["layout"];
}

export function pickFlipbookValues(s: FlipbookState): FlipbookBridgeValues {
  return { id: s.id, doc: s.doc, docRev: s.docRev, frameIndex: s.frameIndex, playing: s.playing, playFrom: s.playFrom, layout: s.layout };
}

/** What the Stage window may ask the host to do. */
export const BRIDGED_ACTIONS = ["setFrame", "setPlaying"] as const;
