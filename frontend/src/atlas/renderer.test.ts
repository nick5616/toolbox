import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FORGE_DARK } from "./color";
import { attachInteraction } from "./interaction";
import { buildModel, type WireGraph } from "./model";
import { AtlasRenderer } from "./renderer";

interface Call {
  fn: string;
  args: unknown[];
}

/** A WebGL2 context that records calls and answers "fine" to every query. */
function fakeGL() {
  const calls: Call[] = [];
  const consts: Record<string, number> = { VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4, ARRAY_BUFFER: 5, FLOAT: 6, POINTS: 0, LINES: 1, TRIANGLES: 4, BLEND: 7, ONE: 1, ONE_MINUS_SRC_ALPHA: 771, COLOR_BUFFER_BIT: 16384, STATIC_DRAW: 8, DYNAMIC_DRAW: 9 };
  let loc = 0;
  const gl = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop in consts) return consts[prop];
        return (...args: unknown[]) => {
          calls.push({ fn: prop, args });
          if (prop === "getShaderParameter" || prop === "getProgramParameter") return true;
          if (prop === "getAttribLocation") return loc++;
          if (prop.startsWith("create")) return { id: calls.length };
          return undefined;
        };
      },
    },
  ) as unknown as WebGL2RenderingContext;
  return { gl, calls };
}

function graph(n = 6): WireGraph {
  return {
    nodes: Array.from({ length: n }, (_, i) => ({ kind: i === 0 ? "tool" : "file", ref: `r${i}`, label: `n${i}`, at: 1_000_000_000_000, running: i === 1, deg: 0 })),
    edges: Array.from({ length: n - 1 }, (_, i) => ({ a: i, b: i + 1, kind: "lineage" })),
    total: n,
    truncated: false,
    center: -1,
  };
}

function positions(n: number): Float32Array {
  const p = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    p[i * 2] = i * 50 - 125;
    p[i * 2 + 1] = (i % 2) * 30;
  }
  return p;
}

let raf: ((t: number) => void)[] = [];
beforeEach(() => {
  raf = [];
  vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => raf.push(cb));
  vi.stubGlobal("cancelAnimationFrame", () => {
    raf = [];
  });
});
afterEach(() => vi.unstubAllGlobals());

function flush(t = 16) {
  const cbs = raf;
  raf = [];
  for (const cb of cbs) cb(t);
}

describe("AtlasRenderer", () => {
  function make(n = 6) {
    const { gl, calls } = fakeGL();
    const canvas = document.createElement("canvas");
    const r = new AtlasRenderer(canvas, FORGE_DARK, gl);
    r.resize(800, 600, 2);
    r.setModel(buildModel(graph(n), 1_000_000_000_000), positions(n));
    return { r, calls, canvas };
  }
  const draws = (calls: Call[], mode: number) => calls.filter((c) => c.fn === "drawArrays" && c.args[0] === mode);

  it("sizes the drawing buffer to CSS size × dpr and draws edges, then points", () => {
    const { r, calls, canvas } = make();
    expect(canvas.width).toBe(1600);
    expect(canvas.height).toBe(1200);
    flush();
    expect(draws(calls, 1)[0]?.args[2]).toBe(10); // 5 edges × 2 vertices
    expect(draws(calls, 0)[0]?.args[2]).toBe(6);
    const order = calls.filter((c) => c.fn === "drawArrays").map((c) => c.args[0]);
    expect(order).toEqual([1, 0]); // lines under points
    r.dispose();
  });

  it("draws only when something changed, and animates only running work", () => {
    const { r, calls } = make();
    flush();
    const n = draws(calls, 0).length;
    flush(); // running node (index 1): keeps animating
    expect(draws(calls, 0).length).toBe(n + 1);
    r.setRunning([]);
    flush();
    const m = draws(calls, 0).length;
    flush();
    flush();
    expect(draws(calls, 0).length).toBe(m); // idle: no frames
    r.dispose();
  });

  it("stops while inactive and resumes", () => {
    const { r, calls } = make();
    flush();
    r.setActive(false);
    const n = draws(calls, 0).length;
    flush();
    expect(draws(calls, 0).length).toBe(n);
    r.setActive(true);
    flush();
    expect(draws(calls, 0).length).toBe(n + 1);
    r.dispose();
  });

  it("with reduced motion the light stays but nothing animates", () => {
    const { r, calls } = make();
    r.setMotion(false);
    flush();
    const n = draws(calls, 0).length;
    flush();
    flush();
    expect(draws(calls, 0).length).toBe(n);
    r.dispose();
  });

  it("traces a path as a flow draw and clears it", () => {
    const { r, calls } = make();
    r.setPath([0, 1, 2]);
    flush();
    expect(draws(calls, 4)[0]?.args[2]).toBe(12); // 2 segments × 6 vertices
    r.setPath([]);
    r.setRunning([]);
    calls.length = 0;
    flush();
    expect(draws(calls, 4).length).toBe(0);
    r.dispose();
  });

  it("selects, picks and projects", () => {
    const { r } = make();
    r.setCamera({ cx: 0, cy: 15, zoom: 1 });
    const [sx, sy] = r.project(2);
    expect(sx).toBeCloseTo(375, 0); // node 2 is at x = -25
    expect(r.pick(sx, sy)).toBe(2);
    expect(r.pick(sx + 300, sy + 250)).toBe(-1);
    r.select(2);
    expect(r.selection).toBe(2);
    r.select(-1);
    expect(r.selection).toBe(-1);
    r.dispose();
  });

  it("frames nodes", () => {
    const { r } = make();
    const all = r.framing();
    expect(all.zoom).toBeGreaterThan(0);
    const one = r.framing([3]);
    expect(one.cx).toBe(25);
    r.flyTo(one);
    flush();
    r.setMotion(false);
    r.flyTo(one);
    expect(r.camera.cx).toBe(25);
    r.dispose();
  });

  it("takes new positions and ignores wrong-sized ones", () => {
    const { r, calls } = make();
    const before = calls.filter((c) => c.fn === "bufferData").length;
    r.setPositions(new Float32Array(3));
    expect(calls.filter((c) => c.fn === "bufferData").length).toBe(before);
    r.setPositions(positions(6));
    expect(calls.filter((c) => c.fn === "bufferData").length).toBeGreaterThan(before);
    r.dispose();
  });

  it("uses source-over blending on light themes", () => {
    const { gl, calls } = fakeGL();
    const r = new AtlasRenderer(document.createElement("canvas"), { ...FORGE_DARK, additive: false }, gl);
    r.resize(100, 100, 1);
    r.setModel(buildModel(graph(), 1_000_000_000_000), positions(6));
    flush();
    expect(calls.find((c) => c.fn === "blendFunc")?.args).toEqual([1, 771]);
    r.dispose();
  });

  it("handles 20 000 nodes without work per frame beyond the draw calls", () => {
    const n = 20000;
    const { gl, calls } = fakeGL();
    const r = new AtlasRenderer(document.createElement("canvas"), FORGE_DARK, gl);
    r.resize(1200, 800, 1);
    const g = graph(n);
    g.nodes![1]!.running = false;
    r.setModel(buildModel(g, 1_000_000_000_000), positions(n));
    flush();
    const t = performance.now();
    r.setCamera({ cx: 0, cy: 0, zoom: 0.5 });
    flush();
    expect(performance.now() - t).toBeLessThan(50);
    expect(draws(calls, 0).at(-1)?.args[2]).toBe(n);
    r.dispose();
  });
});

describe("interaction", () => {
  function setup() {
    const { gl } = fakeGL();
    const canvas = document.createElement("canvas");
    canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
    const r = new AtlasRenderer(canvas, FORGE_DARK, gl);
    r.resize(800, 600, 1);
    r.setModel(buildModel(graph(), 1_000_000_000_000), positions(6));
    r.setCamera({ cx: 0, cy: 15, zoom: 1 });
    const h = { onSelect: vi.fn(), onOpen: vi.fn(), onHover: vi.fn(), onBackground: vi.fn(), onCamera: vi.fn() };
    const off = attachInteraction(canvas, r, h);
    const ev = (type: string, x: number, y: number, extra: Record<string, unknown> = {}) => {
      const e = new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true, cancelable: true });
      Object.assign(e, { pointerId: 1 }, extra);
      canvas.dispatchEvent(e);
      return e;
    };
    return { r, canvas, h, off, ev };
  }

  it("selects on click and clears on empty space", () => {
    const { r, h, ev } = setup();
    const [x, y] = r.project(2);
    ev("pointerdown", x, y);
    ev("pointerup", x, y);
    expect(h.onSelect).toHaveBeenCalledWith(2);
    ev("pointerdown", 700, 500);
    ev("pointerup", 700, 500);
    expect(h.onBackground).toHaveBeenCalledTimes(1);
  });

  it("pans on drag without selecting", () => {
    const { r, h, ev } = setup();
    const [x, y] = r.project(2);
    ev("pointerdown", x, y);
    ev("pointermove", x + 40, y);
    ev("pointerup", x + 40, y);
    expect(h.onSelect).not.toHaveBeenCalled();
    expect(r.camera.cx).toBeCloseTo(-40, 5);
    expect(h.onCamera).toHaveBeenCalled();
  });

  it("zooms with the wheel and opens on double-click", () => {
    const { r, h, ev, canvas } = setup();
    const e = new WheelEvent("wheel", { clientX: 400, clientY: 300, deltaY: -200, cancelable: true });
    canvas.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    expect(r.camera.zoom).toBeGreaterThan(1);
    const [x, y] = r.project(3);
    ev("dblclick", x, y);
    expect(h.onOpen).toHaveBeenCalledWith(3);
  });

  it("stops listening when detached", () => {
    const { r, h, ev, off } = setup();
    off();
    const [x, y] = r.project(2);
    ev("pointerdown", x, y);
    ev("pointerup", x, y);
    expect(h.onSelect).not.toHaveBeenCalled();
  });
});
