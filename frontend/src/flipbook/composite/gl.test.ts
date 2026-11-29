import { describe, expect, it } from "vitest";
import { newBitmap } from "../ink/raster";
import type { ComposeFrame, InkBitmap, OnionFrames } from "../types";
import { createCompositor, createGlCompositor } from "./gl";
import { ghostStyle, onionActive, onionNeighbours } from "./onion";

type Call = { name: string; args: unknown[] };

/** A GL context that records every call; constants are stable numbers derived from their names. */
function fakeGL(o: { failShader?: boolean } = {}) {
  const calls: Call[] = [];
  let id = 0;
  const consts = new Map<string, number>();
  const target = {} as Record<string, unknown>;
  const gl = new Proxy(target, {
    get(_t, prop) {
      if (typeof prop !== "string") return undefined;
      if (/^[A-Z0-9_]+$/.test(prop)) {
        if (!consts.has(prop)) consts.set(prop, 1000 + consts.size);
        return consts.get(prop);
      }
      return (...args: unknown[]) => {
        calls.push({ name: prop, args });
        if (prop.startsWith("create")) return { kind: prop, id: ++id };
        if (prop === "getShaderParameter") return !o.failShader;
        if (prop === "getProgramParameter") return true;
        if (prop === "getUniformLocation") return { uniform: args[1] };
        return undefined;
      };
    },
  }) as unknown as WebGL2RenderingContext;
  const k = (n: string): number => gl[n as keyof WebGL2RenderingContext] as unknown as number;
  const named = (n: string): Call[] => calls.filter((c) => c.name === n);
  return { gl, calls, named, k };
}

function frame(id: string, layers: Array<InkBitmap | null>, o: Partial<ComposeFrame> = {}): ComposeFrame {
  return {
    id,
    rev: 0,
    paper: "#f6f1e3",
    photo: null,
    guide: null,
    guideOpacity: 0.5,
    layers: (["c", "b", "a"] as const).map((l, i) => ({ id: l, hidden: false, bitmap: layers[i] ?? null })),
    ...o,
  };
}
const canvas = () => ({ width: 0, height: 0 });
const INKS = Array.from({ length: 16 }, (_, i) => `#${(i * 15).toString(16).padStart(2, "0")}0000`);

describe("createGlCompositor", () => {
  it("compiles one program and sets up a 17-entry palette", () => {
    const { gl, named, k } = fakeGL();
    const c = canvas();
    const comp = createGlCompositor(gl, c, 64, 48);
    expect([c.width, c.height]).toEqual([0, 0]); // size is set when drawing
    expect(named("createProgram")).toHaveLength(1);
    expect(named("compileShader")).toHaveLength(2);
    const pal = named("texImage2D").find((x) => x.args[3] === 17);
    expect(pal).toBeTruthy();
    expect(pal!.args[2]).toBe(k("RGBA8"));
    comp.setPalette("#101010", INKS);
    const sub = named("texSubImage2D").at(-1)!;
    expect(sub.args.slice(2, 6)).toEqual([0, 0, 17, 1]);
    const bytes = sub.args[8] as Uint8Array;
    expect(Array.from(bytes.subarray(0, 4))).toEqual([16, 16, 16, 255]); // paper
    expect(Array.from(bytes.subarray(4, 8))).toEqual([0, 0, 0, 255]); // ink 1
    expect(Array.from(bytes.subarray(8, 12))).toEqual([15, 0, 0, 255]); // ink 2
  });

  it("uploads each layer bitmap once, in one pass, and reuses the texture", () => {
    const { gl, named, k } = fakeGL();
    const comp = createGlCompositor(gl, canvas(), 8, 8);
    comp.setPalette("#ffffff", INKS);
    const a = newBitmap(8, 8);
    const f = frame("f1", [null, null, a]);
    const before = named("texImage2D").length;
    comp.drawFrame("stage", f);
    const full = named("texImage2D").slice(before);
    expect(full).toHaveLength(1);
    expect(full[0]!.args[2]).toBe(k("R8UI"));
    expect(named("drawArrays")).toHaveLength(1);
    comp.drawFrame("stage", f);
    expect(named("texImage2D").length).toBe(before + 1);
    expect(named("drawArrays")).toHaveLength(2);
  });

  it("uploads only the dirty rectangle of a stroke, with the bitmap's row length", () => {
    const { gl, named, k } = fakeGL();
    const comp = createGlCompositor(gl, canvas(), 1920, 1080);
    const bmp = newBitmap(1920, 1080);
    comp.drawFrame("stage", frame("f1", [null, null, bmp]));
    const fullUploads = named("texImage2D").length;
    const subs = named("texSubImage2D").length;
    comp.uploadRect("f1", "a", bmp, 100, 200, 30, 20);
    expect(named("texImage2D").length).toBe(fullUploads);
    const sub = named("texSubImage2D").slice(subs);
    expect(sub).toHaveLength(1);
    expect(sub[0]!.args.slice(2, 6)).toEqual([100, 200, 30, 20]);
    expect(sub[0]!.args[8]).toBe(bmp.data); // no copy of the bitmap
    const storage = named("pixelStorei").map((c) => [c.args[0], c.args[1]]);
    expect(storage).toContainEqual([k("UNPACK_ROW_LENGTH"), 1920]);
    expect(storage).toContainEqual([k("UNPACK_SKIP_PIXELS"), 100]);
    expect(storage).toContainEqual([k("UNPACK_SKIP_ROWS"), 200]);
    // Reset afterwards.
    expect(storage.at(-1)).toEqual([k("UNPACK_SKIP_ROWS"), 0]);
  });

  it("clips the dirty rect to the bitmap and ignores empty ones", () => {
    const { gl, named } = fakeGL();
    const comp = createGlCompositor(gl, canvas(), 16, 16);
    const bmp = newBitmap(16, 16);
    comp.drawFrame("stage", frame("f1", [null, null, bmp]));
    const n = named("texSubImage2D").length;
    comp.uploadRect("f1", "a", bmp, -5, 10, 10, 20);
    expect(named("texSubImage2D").at(-1)!.args.slice(2, 6)).toEqual([0, 10, 5, 6]);
    comp.uploadRect("f1", "a", bmp, 50, 50, 4, 4);
    expect(named("texSubImage2D").length).toBe(n + 1);
  });

  it("falls back to a full upload when the rect belongs to a bitmap it hasn't seen", () => {
    const { gl, named } = fakeGL();
    const comp = createGlCompositor(gl, canvas(), 16, 16);
    const before = named("texImage2D").length;
    comp.uploadRect("f9", "b", newBitmap(16, 16), 1, 1, 2, 2);
    expect(named("texImage2D").length).toBe(before + 1);
  });

  it("binds nothing for hidden or empty layers (the shared empty texture)", () => {
    const { gl, named } = fakeGL();
    const comp = createGlCompositor(gl, canvas(), 8, 8);
    const bmp = newBitmap(8, 8);
    const f = frame("f1", [bmp, bmp, bmp]);
    f.layers[1]!.hidden = true;
    const before = named("texImage2D").length;
    comp.drawFrame("stage", f);
    expect(named("texImage2D").length - before).toBe(2); // c and a only
    expect(comp.textureCount()).toBe(2);
  });

  it("changes the paper entry only when a frame's paper differs", () => {
    const { gl, named } = fakeGL();
    const comp = createGlCompositor(gl, canvas(), 8, 8);
    comp.setPalette("#ffffff", INKS);
    const n = named("texSubImage2D").length;
    comp.drawFrame("stage", frame("f1", [], { paper: "#ffffff" }));
    expect(named("texSubImage2D").length).toBe(n);
    comp.drawFrame("stage", frame("f1", [], { paper: "#000000" }));
    expect(named("texSubImage2D").length).toBe(n + 1);
    expect(Array.from(named("texSubImage2D").at(-1)!.args[8] as Uint8Array)).toEqual([0, 0, 0, 255]);
  });

  it("evicts the oldest textures beyond its budget, never the ones just drawn", () => {
    const { gl, named } = fakeGL();
    const comp = createGlCompositor(gl, canvas(), 4, 4, { maxTextures: 3 });
    for (let i = 0; i < 6; i++) comp.drawFrame("stage", frame(`f${i}`, [null, null, newBitmap(4, 4)]));
    expect(comp.textureCount()).toBe(3);
    expect(named("deleteTexture").length).toBe(3);
  });

  it("draws the Desk in extra passes: backdrop, guide, ghosts farthest first, then the exact ink", () => {
    const { gl, named } = fakeGL();
    const comp = createGlCompositor(gl, canvas(), 8, 8);
    comp.setPalette("#ffffff", INKS);
    const guide = { w: 8, h: 8, data: new Uint8ClampedArray(8 * 8 * 4) };
    const cur = frame("cur", [null, null, newBitmap(8, 8)], { guide });
    const ghosts = ["g1", "g2", "g3"].map((id, i) => ({ frame: frame(id, [null, null, newBitmap(8, 8)]), side: i === 2 ? ("after" as const) : ("before" as const), distance: i + 1 }));
    const onion: OnionFrames = { frames: ghosts, opacity: 0.6, tint: true, photos: false };
    const modes = (): number[] => named("uniform1i").filter((c) => (c.args[0] as { uniform?: string } | null)?.uniform === "u_mode").map((c) => c.args[1] as number);
    comp.drawFrame("desk", cur, onion);
    // Backdrop (4), guide (3), three ghosts (1), the exact ink (2).
    expect(named("drawArrays")).toHaveLength(6);
    expect(modes()).toEqual([4, 3, 1, 1, 1, 2]);
    // Ghosts go farthest first: the 'after' ghost (distance 3) is drawn first, so its tint is the cool one.
    const tints = named("uniform3f").filter((c) => (c.args[0] as { uniform?: string } | null)?.uniform === "u_tint").map((c) => c.args.slice(1) as number[]);
    expect(tints[2]![2]).toBeGreaterThan(tints[2]![0]!);
    expect(tints[3]![0]).toBeGreaterThan(tints[3]![2]!);
    // Blend only for the guide and ghosts.
    const enables = named("enable").length;
    const disables = named("disable").length;
    expect(enables).toBe(4);
    expect(disables).toBeGreaterThanOrEqual(2);
    // The stage never draws the guide or onion.
    const before = named("drawArrays").length;
    comp.drawFrame("stage", cur, onion);
    expect(named("drawArrays").length).toBe(before + 1);
  });

  it("disposes its GPU resources and stops drawing", () => {
    const { gl, named } = fakeGL();
    const comp = createGlCompositor(gl, canvas(), 4, 4);
    comp.drawFrame("stage", frame("f1", [null, null, newBitmap(4, 4)]));
    comp.dispose();
    expect(named("deleteProgram")).toHaveLength(1);
    expect(named("deleteTexture").length).toBeGreaterThanOrEqual(3);
    const n = named("drawArrays").length;
    comp.drawFrame("stage", frame("f1", []));
    expect(named("drawArrays").length).toBe(n);
  });
});

describe("createCompositor", () => {
  it("uses WebGL2 when it's there", () => {
    const { gl } = fakeGL();
    const cv = { width: 0, height: 0, getContext: (t: string) => (t === "webgl2" ? gl : null) } as unknown as HTMLCanvasElement;
    const r = createCompositor(cv, 32, 24);
    expect(r.gl).toBe(true);
    expect([cv.width, cv.height]).toEqual([32, 24]);
  });
  it("falls back to the CPU compositor without WebGL2", () => {
    const cv = { width: 0, height: 0, getContext: () => null } as unknown as HTMLCanvasElement;
    const r = createCompositor(cv, 32, 24);
    expect(r.gl).toBe(false);
    expect(typeof r.compositor.drawFrame).toBe("function");
  });
  it("falls back when shader compilation fails", () => {
    const { gl } = fakeGL({ failShader: true });
    const cv = { width: 0, height: 0, getContext: () => gl } as unknown as HTMLCanvasElement;
    expect(createCompositor(cv, 8, 8).gl).toBe(false);
  });
});

describe("onion helpers", () => {
  it("picks neighbours nearest first, without wrapping unless looping", () => {
    expect(onionNeighbours(5, 2, 2, 1)).toEqual([
      { index: 1, side: "before", distance: 1 },
      { index: 0, side: "before", distance: 2 },
      { index: 3, side: "after", distance: 1 },
    ]);
    expect(onionNeighbours(5, 0, 2, 1)).toEqual([{ index: 1, side: "after", distance: 1 }]);
    expect(onionNeighbours(5, 0, 2, 1, true).map((n) => n.index)).toEqual([4, 3, 1]);
    expect(onionNeighbours(2, 0, 3, 2, true).map((n) => n.index)).toEqual([1]); // no duplicates, never the current frame
    expect(onionNeighbours(1, 0, 3, 2)).toEqual([]);
  });
  it("fades with distance and tints before warm, after cool", () => {
    const near = ghostStyle("before", 1, 0.6, true);
    const far = ghostStyle("before", 3, 0.6, true);
    expect(near.alpha).toBeCloseTo(0.6);
    expect(far.alpha).toBeCloseTo(0.2);
    expect(near.photoAlpha).toBeCloseTo(0.3);
    expect(near.tint![0]).toBeGreaterThan(near.tint![2]);
    expect(ghostStyle("after", 1, 0.6, true).tint![2]).toBeGreaterThan(ghostStyle("after", 1, 0.6, true).tint![0]);
    expect(ghostStyle("after", 1, 0.6, false).tint).toBeNull();
  });
  it("knows when onion skin shows nothing", () => {
    expect(onionActive({ before: 0, after: 0, opacity: 0.5, tint: true, photos: false })).toBe(false);
    expect(onionActive({ before: 1, after: 0, opacity: 0, tint: true, photos: false })).toBe(false);
    expect(onionActive({ before: 1, after: 0, opacity: 0.4, tint: true, photos: false })).toBe(true);
  });
});
