import { describe, expect, it } from "vitest";
import { MAX_ZOOM, MIN_ZOOM, boundsOf, easeCamera, fitBounds, panBy, screenToWorld, worldToScreen, zoomAt } from "./camera";
import { mix, parseColor } from "./color";
import { type LayoutGraph } from "./layout";
import { startLayout, type WorkerLike } from "./layoutClient";
import { NODE_KINDS, buildModel, neighbours, recencyOf, searchLabels, shortestPath, withinHops, type WireGraph } from "./model";
import { SpatialGrid } from "./spatial";

const DAY = 86_400_000;

function graph(): WireGraph {
  // a - b - c - d     e (isolated)    f - g
  const kinds = ["file", "note", "tool", "file", "tag", "file", "project"];
  return {
    nodes: kinds.map((k, i) => ({ kind: k, ref: `r${i}`, label: `Label ${String.fromCharCode(97 + i)}`, at: 1_000_000_000_000 - i * DAY, running: i === 2, deg: 0 })),
    edges: [
      { a: 0, b: 1, kind: "embed" },
      { a: 1, b: 2, kind: "made-by" },
      { a: 2, b: 3, kind: "lineage" },
      { a: 5, b: 6, kind: "project-file" },
      { a: 0, b: 0, kind: "link" }, // self loop: dropped
      { a: 0, b: 99, kind: "link" }, // out of range: dropped
    ],
    total: 7,
    truncated: false,
    center: 1,
  };
}

describe("model", () => {
  const now = 1_000_000_000_000;
  const m = buildModel(graph(), now);

  it("builds typed arrays, dropping bad edges", () => {
    expect(m.n).toBe(7);
    expect(m.edgeCount).toBe(4);
    expect(m.kind[2]).toBe(NODE_KINDS.indexOf("tool"));
    expect(m.running[2]).toBe(1);
    expect(m.ids[1]).toBe("note:r1");
    expect(m.center).toBe(1);
    expect(Array.from(m.deg)).toEqual([1, 2, 2, 1, 0, 1, 1]);
  });

  it("has symmetric adjacency", () => {
    expect(Array.from(neighbours(m, 1)).sort()).toEqual([0, 2]);
    expect(Array.from(neighbours(m, 4))).toEqual([]);
    for (let i = 0; i < m.n; i++) for (const j of neighbours(m, i)) expect(Array.from(neighbours(m, j))).toContain(i);
  });

  it("finds shortest paths", () => {
    expect(shortestPath(m, 0, 3)).toEqual([0, 1, 2, 3]);
    expect(shortestPath(m, 3, 0)).toEqual([3, 2, 1, 0]);
    expect(shortestPath(m, 2, 2)).toEqual([2]);
    expect(shortestPath(m, 0, 4)).toEqual([]);
    expect(shortestPath(m, 0, 5)).toEqual([]);
    expect(shortestPath(m, -1, 5)).toEqual([]);
  });

  it("collects the neighbourhood by hops, nearest first", () => {
    expect(withinHops(m, 0, 1)).toEqual([0, 1]);
    expect(withinHops(m, 0, 2)).toEqual([0, 1, 2]);
    expect(withinHops(m, 0, 9)).toEqual([0, 1, 2, 3]);
    expect(withinHops(m, 4, 2)).toEqual([4]);
  });

  it("searches labels, prefix matches first", () => {
    const g = buildModel({ nodes: ["Synth idea", "My synth", "Garden"].map((l, i) => ({ kind: "note", ref: `n${i}`, label: l, at: 0, running: false, deg: 0 })), edges: [], total: 3, truncated: false, center: -1 }, 0);
    expect(searchLabels(g, "synth")).toEqual([0, 1]);
    expect(searchLabels(g, "  ")).toEqual([]);
    expect(searchLabels(g, "zzz")).toEqual([]);
  });

  it("maps age to brightness", () => {
    expect(recencyOf(now, now)).toBeCloseTo(1, 5);
    expect(recencyOf(now - 45 * DAY, now)).toBeCloseTo(Math.exp(-1), 3);
    expect(recencyOf(now - 3000 * DAY, now)).toBe(0.12);
    expect(recencyOf(0, now)).toBe(0.08);
    expect(recencyOf(now + DAY, now)).toBe(1);
    expect(m.recency[0]!).toBeGreaterThan(m.recency[6]!);
  });

  it("copes with null arrays from Go", () => {
    const e = buildModel({ nodes: null, edges: null, total: 0, truncated: false, center: -1 }, 0);
    expect(e.n).toBe(0);
    expect(e.edgeCount).toBe(0);
  });
});

describe("camera", () => {
  const cam = { cx: 100, cy: -50, zoom: 2 };
  it("round-trips world and screen", () => {
    const [sx, sy] = worldToScreen(cam, 800, 600, 120, -40);
    const [wx, wy] = screenToWorld(cam, 800, 600, sx, sy);
    expect(wx).toBeCloseTo(120, 6);
    expect(wy).toBeCloseTo(-40, 6);
    expect(worldToScreen(cam, 800, 600, 100, -50)).toEqual([400, 300]);
  });
  it("zooms about the pointer", () => {
    const next = zoomAt(cam, 800, 600, 200, 100, 1.5);
    expect(next.zoom).toBeCloseTo(3);
    const [bx, by] = screenToWorld(cam, 800, 600, 200, 100);
    const [ax, ay] = screenToWorld(next, 800, 600, 200, 100);
    expect(ax).toBeCloseTo(bx, 6);
    expect(ay).toBeCloseTo(by, 6);
    expect(zoomAt(cam, 800, 600, 0, 0, 1e9).zoom).toBe(MAX_ZOOM);
    expect(zoomAt(cam, 800, 600, 0, 0, 1e-9).zoom).toBe(MIN_ZOOM);
  });
  it("pans by pixels", () => {
    expect(panBy(cam, 20, -10)).toEqual({ cx: 90, cy: -45, zoom: 2 });
  });
  it("fits bounds with padding and handles nothing", () => {
    const pos = new Float32Array([0, 0, 1000, 500]);
    const c = fitBounds(boundsOf(pos), 1000, 600, 50);
    expect(c.cx).toBe(500);
    expect(c.cy).toBe(250);
    expect(c.zoom).toBeCloseTo(0.9, 5);
    expect(fitBounds(null, 100, 100)).toEqual({ cx: 0, cy: 0, zoom: 1 });
    expect(boundsOf(pos, [1])).toEqual({ minX: 1000, minY: 500, maxX: 1000, maxY: 500 });
    expect(boundsOf(new Float32Array(0))).toBeNull();
    expect(fitBounds(boundsOf(pos, [1]), 800, 600).zoom).toBeLessThanOrEqual(2.5);
  });
  it("eases and then lands exactly", () => {
    const a = { cx: 0, cy: 0, zoom: 1 };
    const b = { cx: 100, cy: 0, zoom: 4 };
    let c = a;
    for (let i = 0; i < 80 && c !== b; i++) c = easeCamera(c, b, 0.2);
    expect(c).toBe(b);
  });
});

describe("spatial grid", () => {
  const pos = new Float32Array([0, 0, 10, 0, 100, 100, 101, 100, -50, -50]);
  const grid = new SpatialGrid(pos, 20);
  it("finds the nearest within a radius", () => {
    expect(grid.nearest(1, 1, 5)).toBe(0);
    expect(grid.nearest(9, 1, 5)).toBe(1);
    expect(grid.nearest(100.4, 100, 5)).toBe(2);
    expect(grid.nearest(50, 50, 5)).toBe(-1);
    expect(grid.nearest(-49, -49, 3)).toBe(4);
  });
  it("lets the preferred node win a close call", () => {
    expect(grid.nearest(100.5, 100, 5)).toBe(2);
    expect(grid.nearest(100.5, 100, 5, (i) => (i === 3 ? 1 : 0))).toBe(3);
  });
  it("copes with empty and single-point sets", () => {
    expect(new SpatialGrid(new Float32Array(0), 10).nearest(0, 0, 100)).toBe(-1);
    expect(new SpatialGrid(new Float32Array([5, 5]), 10).nearest(5, 6, 3)).toBe(0);
  });
});

describe("colour", () => {
  it("parses token values", () => {
    expect(parseColor("#ff8c42")).toEqual([1, 140 / 255, 66 / 255]);
    expect(parseColor("#fff")).toEqual([1, 1, 1]);
    expect(parseColor(" rgb(255, 0, 51) ")).toEqual([1, 0, 51 / 255]);
    expect(parseColor("rgba(0 0 0 / 50%)")).toEqual([0, 0, 0]);
    expect(parseColor("color-mix(in srgb, red, blue)")).toBeNull();
    expect(mix([0, 0, 0], [1, 1, 1], 0.5)).toEqual([0.5, 0.5, 0.5]);
  });
});

describe("layout client", () => {
  const g: LayoutGraph = (() => {
    const m = buildModel(graph(), 0);
    return m;
  })();

  it("runs on the main thread without Workers and keeps the model's arrays", async () => {
    const seen: number[] = [];
    const run = startLayout(g, { seed: 2, iterations: 20, makeWorker: () => null, onProgress: (_p, f) => seen.push(f) });
    const pos = await run.done;
    expect(pos.length).toBe(g.n * 2);
    expect(seen.at(-1)).toBe(1);
    expect(g.edges.length).toBeGreaterThan(0); // not transferred away
  });

  it("talks to a worker and terminates it when done", async () => {
    const posted: unknown[] = [];
    let terminated = false;
    const worker: WorkerLike = {
      onmessage: null,
      postMessage(msg) {
        posted.push(msg);
        const id = (msg as { id: number }).id;
        queueMicrotask(() => {
          worker.onmessage?.({ data: { type: "progress", id, pos: new Float32Array(g.n * 2), iteration: 5, total: 10 } } as MessageEvent);
          worker.onmessage?.({ data: { type: "done", id: id + 1000, pos: new Float32Array(0), iteration: 10, total: 10 } } as MessageEvent); // another run's: ignored
          worker.onmessage?.({ data: { type: "done", id, pos: new Float32Array(g.n * 2).fill(7), iteration: 10, total: 10 } } as MessageEvent);
        });
      },
      terminate() {
        terminated = true;
      },
    };
    const fractions: number[] = [];
    const run = startLayout(g, { seed: 5, makeWorker: () => worker, onProgress: (_p, f) => fractions.push(f) });
    const pos = await run.done;
    expect(pos[0]).toBe(7);
    expect(fractions).toEqual([0.5, 1]);
    expect(terminated).toBe(true);
    expect((posted[0] as { type: string; seed: number }).type).toBe("start");
    expect((posted[0] as { seed: number }).seed).toBe(5);
  });

  it("cancels the worker", () => {
    let terminated = false;
    const worker: WorkerLike = { onmessage: null, postMessage() {}, terminate: () => void (terminated = true) };
    startLayout(g, { makeWorker: () => worker }).cancel();
    expect(terminated).toBe(true);
    expect(worker.onmessage).toBeNull();
  });
});
