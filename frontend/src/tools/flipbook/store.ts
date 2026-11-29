/**
 * Flipbook's tool store (Phase 22). The window with the tool hosts it; the
 * popped-out Stage holds a replica that never saves. SPEC §4.3: the bridge
 * carries `{docRev, frameIndex, playing, playFrom, layout}` plus the document
 * and the project id (see `pickFlipbookValues`); everything else here is
 * host-only studio state (tools, selection, save status, panels).
 *
 * Document edits go through `actions.ts` (history, autosave); this file is
 * only state and trivial setters.
 */
import { create } from "zustand";
import type { SaveStatus } from "@/flipbook/api";
import type { FlipDoc, FlipView } from "@/flipbook/types";
import { parseView, type Zoom } from "./doc";

export const MODULE_ID = "flipbook";

export type SelectMode = "rect" | "lasso";
export type PanelId = "inks" | "paper" | "layers" | "onion" | "settings" | "stamps" | "";

export interface FlipbookState {
  /** The open flipbook's project id ("" = none: the shelf). */
  id: string;
  name: string;
  doc: FlipDoc | null;
  /** Bumps on every structural document change (a replica reloads what it needs). */
  docRev: number;
  /** The current frame (index into `doc.frames`). */
  frameIndex: number;
  playing: boolean;
  /** The frame playback started from (and a seek target while playing). */
  playFrom: number;
  /** The layout the user chose (the Stage window and the 1.3:1 rule are resolved by the studio). */
  layout: FlipView["layout"];

  // ---- host only (never bridged) ----
  view: FlipView;
  /** False until the user picks a layout: then the 1.3:1 auto rule decides. */
  layoutChosen: boolean;
  /** The other end of the reel's range selection (`frameIndex` is the head). */
  anchor: number;
  saveStatus: SaveStatus;
  canUndo: boolean;
  canRedo: boolean;
  zoom: Zoom;
  selectMode: SelectMode;
  stampId: string;
  onionOn: boolean;
  /** Q held: the previous frame at full strength. */
  lightTable: boolean;
  panel: PanelId;
  soundOpen: boolean;
  shootOpen: boolean;
  exportOpen: boolean;
  /** Photo ids that couldn't be read (the banner offers to remove them). */
  missingPhotos: string[];
  /** Bumps when ink changed outside a stroke (undo, redo, clear): the Desk redraws. */
  inkTick: number;
  /** A camera / microphone stream is live (Shoot and Sound set these; the hinge badge shows them). */
  cameraLive: boolean;
  micLive: boolean;
  /** A short hint on the Desk ("Top is locked"). */
  hint: string;

  open(id: string, doc: FlipDoc, name?: string): void;
  close(): void;
  setFrame(index: number): void;
  setPlaying(playing: boolean): void;
  setLayout(layout: FlipView["layout"]): void;
  patch(p: Partial<FlipbookState>): void;
}

const blank = {
  id: "",
  name: "",
  doc: null,
  frameIndex: 0,
  anchor: 0,
  playing: false,
  playFrom: 0,
  saveStatus: "saved" as SaveStatus,
  canUndo: false,
  canRedo: false,
  zoom: "fit" as Zoom,
  selectMode: "rect" as SelectMode,
  lightTable: false,
  panel: "" as PanelId,
  soundOpen: false,
  shootOpen: false,
  exportOpen: false,
  missingPhotos: [] as string[],
  inkTick: 0,
  hint: "",
  cameraLive: false,
  micLive: false,
};

export const useFlipbook = create<FlipbookState>((set, get) => ({
  ...blank,
  docRev: 0,
  layout: "side",
  view: parseView("").view,
  layoutChosen: false,
  stampId: "star",
  onionOn: true,
  open: (id, doc, name = "") => {
    const { view, layoutChosen } = parseView(doc.view);
    set((s) => ({ ...blank, id, name, doc, docRev: s.docRev + 1, view, layoutChosen, layout: view.layout, onionOn: view.onion.before + view.onion.after > 0 }));
  },
  close: () => set((s) => ({ ...blank, docRev: s.docRev + 1 })),
  setFrame: (index) => {
    const n = get().doc?.frames.length ?? 0;
    const i = Math.max(0, Math.min(index, Math.max(0, n - 1)));
    set({ frameIndex: i, anchor: i });
  },
  setPlaying: (playing) => set((s) => ({ playing, playFrom: playing ? s.frameIndex : s.playFrom })),
  setLayout: (layout) => set({ layout }),
  patch: (p) => set(p),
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

/** The reel's selected range, ordered. */
export function selectedRange(s: Pick<FlipbookState, "anchor" | "frameIndex">): { from: number; to: number } {
  return { from: Math.min(s.anchor, s.frameIndex), to: Math.max(s.anchor, s.frameIndex) };
}
