/** Test helpers for Flipbook's UI: a viewport, a document, and a fake engine that records what it's asked. */
import { vi, type Mock } from "vitest";
import type { Compositor, FlipDoc, FlipFrame, InkBitmap, LayerId } from "@/flipbook/types";
import type { InkBackend, InkStore, SaveStatus, Saver } from "@/flipbook/api";
import { engine } from "./engine";

/** Makes `window.matchMedia` answer min/max-width/height queries for a window of w × h. */
export function setViewport(w: number, h: number, reducedMotion = false): void {
  const test = (q: string): boolean => {
    if (q.includes("prefers-reduced-motion")) return reducedMotion;
    const m = /\((min|max)-(width|height):\s*(\d+)px\)/.exec(q);
    if (!m) return false;
    const size = m[2] === "width" ? w : h;
    return m[1] === "min" ? size >= Number(m[3]) : size <= Number(m[3]);
  };
  window.matchMedia = ((q: string) => ({
    matches: test(q),
    media: q,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
    onchange: null,
  })) as unknown as typeof window.matchMedia;
}

export function makeFrames(n: number): FlipFrame[] {
  return Array.from({ length: n }, (_, i) => ({ id: `frame${String(i).padStart(3, "0")}`, hold: 1, inked: [], rev: 0 }));
}

export function makeDoc(frames = 3, w = 16, h = 12): FlipDoc {
  return {
    version: 1,
    width: w,
    height: h,
    fps: 8,
    loop: true,
    paper: "#f6f1e3",
    inks: ["#2a2a2e", "#e5533d", "#2f5fd0", "#4c9a52", "#f2b233", "#8a4fa3", "#59b7e6", "#ffffff", "#8a8a8c", "#f1a094", "#8da7e5", "#9dc7a0", "#9d7421", "#5a336a", "#3a7796", "#a6a6a6"],
    shown: 8,
    layers: [
      { id: "c", name: "Bottom", hidden: false, locked: false },
      { id: "b", name: "Middle", hidden: false, locked: false },
      { id: "a", name: "Top", hidden: false, locked: false },
    ],
    frames: makeFrames(frames),
    sounds: [],
    cues: [],
    music: null,
    cover: "",
    view: "",
  };
}

export const emptyBackend = (): InkBackend => ({
  inks: vi.fn(async () => ({})),
  saveInks: vi.fn(async () => undefined),
  saveDoc: vi.fn(async () => undefined),
});

/** A blank bitmap. */
export const blankBmp = (w: number, h: number): InkBitmap => ({ w, h, data: new Uint8Array(w * h) });

/** Reads a pixel of a layer from a store (after `get`). */
export function px(store: InkStore, frame: string, layer: LayerId, x: number, y: number): number {
  const b = store.peek(frame, layer);
  return b ? (b.data[y * b.w + x] as number) : -1;
}

export interface FakeEngine {
  drawn: { target: string; frame: string }[];
  uploads: number;
  saver: { schedule: Mock<(doc: FlipDoc, name: string) => void>; flush: Mock<(doc: FlipDoc, name: string) => Promise<void>>; status: SaveStatus };
  restore(): void;
}

/** Swaps the compositor and saver for fakes (everything else stays the stand-in engine). */
export function installFakeEngine(): FakeEngine {
  const saved = { createCompositor: engine.createCompositor, createSaver: engine.createSaver };
  const fake: FakeEngine = {
    drawn: [],
    uploads: 0,
    saver: { schedule: vi.fn(), flush: vi.fn(async () => undefined), status: "saved" },
    restore() {
      Object.assign(engine, saved);
    },
  };
  engine.createCompositor = () => {
    const compositor: Compositor = {
      setPalette: () => undefined,
      drawFrame: (target, f) => void fake.drawn.push({ target, frame: f.id }),
      uploadRect: () => void (fake.uploads += 1),
      readThumb: async () => {
        throw new Error("no thumbs in tests");
      },
      dispose: () => undefined,
    };
    return { compositor, gl: true };
  };
  engine.createSaver = (): Saver => ({
    flush: (doc, name) => fake.saver.flush(doc, name),
    schedule: (doc, name) => fake.saver.schedule(doc, name),
    get status() {
      return fake.saver.status;
    },
    subscribe: () => () => undefined,
  });
  return fake;
}
