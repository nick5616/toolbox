import { describe, expect, it } from "vitest";
import { pickLabels } from "./labels";
import { buildModel } from "./model";

function model(n: number, hubDeg = 0) {
  const nodes = Array.from({ length: n }, (_, i) => ({ kind: "file", ref: `r${i}`, label: `Label number ${i} with a very long title indeed`, path: "", at: 1, running: false, deg: 0 }));
  const edges = Array.from({ length: hubDeg }, (_, i) => ({ a: 0, b: i + 1, kind: "lineage" }));
  return buildModel({ nodes, edges, total: n, truncated: false, center: -1 }, 10);
}

const base = { width: 800, height: 600, hover: -1, marks: [] as number[], path: [] as number[], zoom: 1 };

describe("pickLabels", () => {
  it("always labels the selection and the hover, clipped", () => {
    const m = model(3);
    const out = pickLabels({ ...base, model: m, project: (i) => [100 + i * 10, 100], selected: 0, hover: 1 });
    expect(out.map((l) => [l.i, l.tone])).toEqual([
      [0, "selected"],
      [1, "hover"],
    ]);
    expect(out[0]!.text.length).toBeLessThanOrEqual(28);
    expect(out[0]!.text.endsWith("…")).toBe(true);
  });

  it("labels the selection's neighbours, skipping ones that would overlap", () => {
    const m = model(5, 4);
    const pos: [number, number][] = [
      [100, 100],
      [400, 100],
      [402, 102], // on top of node 1
      [400, 300],
      [700, 500],
    ];
    const out = pickLabels({ ...base, model: m, project: (i) => pos[i]!, selected: 0 });
    const near = out.filter((l) => l.tone === "near").map((l) => l.i);
    expect(near).toContain(1);
    expect(near).not.toContain(2);
    expect(near).toContain(3);
  });

  it("skips what is off screen", () => {
    const m = model(2);
    const out = pickLabels({ ...base, model: m, project: (i) => [i === 0 ? 100 : 5000, 100], selected: -1, hover: 1, marks: [0, 1] });
    expect(out.map((l) => l.i)).toEqual([0]);
  });

  it("shows hubs only when zoomed in and nothing is selected", () => {
    const m = model(6, 5);
    const project = (i: number): [number, number] => [50 + i * 120, 60 + (i % 2) * 50];
    expect(pickLabels({ ...base, model: m, project, selected: -1, zoom: 0.3 })).toEqual([]);
    const hubs = pickLabels({ ...base, model: m, project, selected: -1, zoom: 1 });
    expect(hubs.map((l) => l.i)).toEqual([0]);
    expect(hubs[0]!.tone).toBe("hub");
    expect(pickLabels({ ...base, model: m, project, selected: 3 }).some((l) => l.tone === "hub")).toBe(false);
  });

  it("caps the count", () => {
    const m = model(50);
    const marks = Array.from({ length: 50 }, (_, i) => i);
    const out = pickLabels({ ...base, model: m, project: (i) => [(i % 5) * 150, Math.floor(i / 5) * 20], selected: -1, marks, max: 5 });
    expect(out.length).toBeLessThanOrEqual(5);
  });
});
