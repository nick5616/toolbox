import { describe, expect, it } from "vitest";
import { getPart } from "@/parts/registry";
import { flipbookWorkspace } from "./workspace";
import { pickFlipbookValues, useFlipbook } from "./store";
import type { FlipDoc } from "@/flipbook/types";

const doc = (frames: number): FlipDoc => ({
  version: 1,
  width: 320,
  height: 240,
  fps: 8,
  loop: true,
  paper: "#f6f1e3",
  inks: new Array<string>(16).fill("#000000"),
  shown: 8,
  layers: [
    { id: "c", name: "Bottom", hidden: false, locked: false },
    { id: "b", name: "Middle", hidden: false, locked: false },
    { id: "a", name: "Top", hidden: false, locked: false },
  ],
  frames: Array.from({ length: frames }, (_, i) => ({ id: `frame00${i}`, hold: 1, inked: [], rev: 0 })),
  sounds: [],
  cues: [],
  cover: "",
  view: "",
});

describe("Flipbook workspace stub", () => {
  it("registers the Stage as the part flipbook.stage (a mirror)", () => {
    expect(flipbookWorkspace.previewPart).toBe("flipbook.stage");
    expect(flipbookWorkspace.previewMirror).toBe(true);
    expect(getPart("flipbook.stage")).toBeTruthy();
    expect(getPart("flipbook.panel")).toBeTruthy();
  });

  it("the bridge carries the document and where playback is, and nothing else", () => {
    useFlipbook.getState().open("p1", doc(3));
    useFlipbook.getState().setFrame(2);
    useFlipbook.getState().setPlaying(true);
    const v = pickFlipbookValues(useFlipbook.getState());
    expect(Object.keys(v).sort()).toEqual(["doc", "docRev", "frameIndex", "id", "layout", "playFrom", "playing"]);
    expect(v.frameIndex).toBe(2);
    expect(v.playFrom).toBe(2);
    expect(JSON.parse(JSON.stringify(v))).toEqual(v); // JSON-serialisable
    useFlipbook.getState().setFrame(99);
    expect(useFlipbook.getState().frameIndex).toBe(2); // clamped to the last frame
    useFlipbook.getState().close();
    expect(useFlipbook.getState().doc).toBeNull();
  });
});
