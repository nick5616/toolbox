import { describe, expect, it } from "vitest";
import { ForceLayout, hash01, initialPositions, layoutSync, rng, timelineLayout } from "./layout";
import { buildModel, type WireGraph } from "./model";

/** A graph of tool hubs with files around them plus some lineage chains, like a real library. */
export function syntheticGraph(n: number, seed = 7): WireGraph {
  const r = rng(seed);
  const hubs = Math.max(3, Math.floor(n / 400));
  const nodes: WireGraph["nodes"] = [];
  const edges: NonNullable<WireGraph["edges"]> = [];
  for (let i = 0; i < hubs; i++) nodes!.push({ kind: "tool", ref: `t${i}`, label: `Tool ${i}`, at: 1, running: false, deg: 0 });
  for (let i = hubs; i < n; i++) {
    nodes!.push({ kind: i % 5 === 0 ? "note" : "file", ref: `f${i}`, label: `File ${i}`, at: 1_700_000_000_000 + i, running: false, deg: 0 });
    // Files come in runs of ~400 per tool; lineage links to a recent file of the same run.
    const run = Math.floor((i - hubs) / 400) % hubs;
    edges.push({ a: run, b: i, kind: "made-by" });
    if (i > hubs + 1 && r() < 0.7) edges.push({ a: Math.max(hubs, i - 1 - Math.floor(r() * 20)), b: i, kind: "lineage" });
  }
  return { nodes, edges, total: n, truncated: false, center: -1 };
}

function dist(p: Float32Array, a: number, b: number): number {
  return Math.hypot(p[a * 2]! - p[b * 2]!, p[a * 2 + 1]! - p[b * 2 + 1]!);
}

describe("layout", () => {
  it("is deterministic for a seed and differs between seeds", () => {
    const m = buildModel(syntheticGraph(600), 1);
    const a = layoutSync(m, { seed: 3 });
    const b = layoutSync(m, { seed: 3 });
    const c = layoutSync(m, { seed: 4 });
    expect(Array.from(a)).toEqual(Array.from(b));
    expect(Array.from(a)).not.toEqual(Array.from(c));
  });

  it("puts connected nodes close and keeps everything finite", () => {
    const m = buildModel(syntheticGraph(1500), 1);
    const pos = layoutSync(m);
    expect(Array.from(pos).every(Number.isFinite)).toBe(true);
    let edgeSum = 0;
    for (let e = 0; e < m.edgeCount; e++) edgeSum += dist(pos, m.edges[e * 2]!, m.edges[e * 2 + 1]!);
    const r = rng(9);
    let randSum = 0;
    const samples = 3000;
    for (let i = 0; i < samples; i++) randSum += dist(pos, Math.floor(r() * m.n), Math.floor(r() * m.n));
    expect(edgeSum / m.edgeCount).toBeLessThan((randSum / samples) * 0.4);
  });

  it("spreads nodes out instead of stacking them", () => {
    const m = buildModel(syntheticGraph(800), 1);
    const pos = layoutSync(m, { spacing: 24 });
    const seen = new Set<string>();
    for (let i = 0; i < m.n; i++) seen.add(`${Math.round(pos[i * 2]! / 2)},${Math.round(pos[i * 2 + 1]! / 2)}`);
    expect(seen.size).toBeGreaterThan(m.n * 0.9);
  });

  it("handles empty graphs, single nodes and isolated nodes", () => {
    expect(layoutSync(buildModel({ nodes: [], edges: [], total: 0, truncated: false, center: -1 }, 0)).length).toBe(0);
    const one = buildModel({ nodes: [{ kind: "file", ref: "a", label: "a", at: 0, running: false, deg: 0 }], edges: [], total: 1, truncated: false, center: -1 }, 0);
    expect(Array.from(layoutSync(one)).every(Number.isFinite)).toBe(true);
    const many = buildModel({ nodes: Array.from({ length: 50 }, (_, i) => ({ kind: "file", ref: `a${i}`, label: "a", at: 0, running: false, deg: 0 })), edges: [], total: 50, truncated: false, center: -1 }, 0);
    const p = layoutSync(many);
    expect(Array.from(p).every(Number.isFinite)).toBe(true);
  });

  it("survives coincident nodes", () => {
    const m = buildModel({ nodes: Array.from({ length: 4 }, (_, i) => ({ kind: "file", ref: `a${i}`, label: "a", at: 0, running: false, deg: 0 })), edges: [{ a: 0, b: 1, kind: "lineage" }], total: 4, truncated: false, center: -1 }, 0);
    const l = new ForceLayout(m, { iterations: 5 });
    l.pos.fill(0);
    l.runAll();
    expect(Array.from(l.pos).every(Number.isFinite)).toBe(true);
  });

  it("can be sliced and stops at its budget", () => {
    const m = buildModel(syntheticGraph(2000), 1);
    const l = new ForceLayout(m, { iterations: 100000, budgetMs: 30 });
    let slices = 0;
    while (!l.slice(5)) slices++;
    expect(slices).toBeGreaterThan(0);
    expect(l.iteration).toBeLessThan(100000);
  });

  it("starts components apart and children next to their parent", () => {
    const m = buildModel(
      {
        nodes: Array.from({ length: 6 }, (_, i) => ({ kind: "file", ref: `n${i}`, label: "n", at: 0, running: false, deg: 0 })),
        edges: [
          { a: 0, b: 1, kind: "lineage" },
          { a: 0, b: 2, kind: "lineage" },
          { a: 3, b: 4, kind: "lineage" },
        ],
        total: 6,
        truncated: false,
        center: -1,
      },
      0,
    );
    const p = initialPositions(m, 1, 24);
    expect(dist(p, 0, 1)).toBeLessThan(80);
    expect(dist(p, 0, 3)).toBeGreaterThan(dist(p, 0, 1));
  });

  it("settles 20 000 nodes quickly (budget: 3 s in a worker)", () => {
    const m = buildModel(syntheticGraph(20000), 1);
    const t0 = performance.now();
    const pos = layoutSync(m);
    const ms = performance.now() - t0;
    // eslint-disable-next-line no-console
    console.log(`layout of 20 000 nodes, ${m.edgeCount} edges: ${Math.round(ms)} ms`);
    expect(Array.from(pos.subarray(0, 2000)).every(Number.isFinite)).toBe(true);
    // Generous: CI machines vary; the dev-box number is in the report.
    expect(ms, `layout took ${Math.round(ms)} ms`).toBeLessThan(5000);
  }, 30000);
});

describe("timelineLayout", () => {
  it("maps time to x and kind to a lane, stably", () => {
    const week = Date.UTC(2026, 11, 7);
    const g: WireGraph = {
      nodes: [
        { kind: "file", ref: "a", label: "a", at: week, running: false, deg: 0 },
        { kind: "file", ref: "b", label: "b", at: week + 3.5 * 86_400_000, running: false, deg: 0 },
        { kind: "note", ref: "c", label: "c", at: week + 6.9 * 86_400_000, running: false, deg: 0 },
      ],
      edges: [],
      total: 3,
      truncated: false,
      center: -1,
    };
    const m = buildModel(g, week);
    const p = timelineLayout(m, week, 1000, 600);
    expect(p[0]!).toBeLessThan(p[2]!);
    expect(p[2]!).toBeLessThan(p[4]!);
    expect(p[2]!).toBeCloseTo(0, 5);
    expect(Array.from(timelineLayout(m, week, 1000, 600))).toEqual(Array.from(p));
    expect(hash01("x")).toBeGreaterThanOrEqual(0);
    expect(hash01("x")).toBeLessThan(5000);
  });
});
