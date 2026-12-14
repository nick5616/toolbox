import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  calls: [] as string[],
  instances: [] as Array<Record<string, unknown>>,
  handlers: null as null | Record<string, (...a: number[]) => void>,
  layouts: [] as Array<{ cancel: ReturnType<typeof vi.fn>; progress: (p: Float32Array, f: number) => void }>,
  throwOnCreate: false,
}));

vi.mock("@/atlas/renderer", () => ({
  AtlasRenderer: class {
    onFrame: (() => void) | null = null;
    camera = { cx: 0, cy: 0, zoom: 1 };
    size = { w: 800, h: 600 };
    constructor() {
      if (h.throwOnCreate) throw new Error("WebGL2 isn't available");
      h.instances.push(this as unknown as Record<string, unknown>);
    }
    private rec(name: string, ...a: unknown[]) {
      h.calls.push(`${name}${a.length ? ":" + JSON.stringify(a) : ""}`);
    }
    setLight(l: string) {
      this.rec("light", l);
    }
    setMotion(m: boolean) {
      this.rec("motion", m);
    }
    setPalette() {
      this.rec("palette");
    }
    resize(w: number, hh: number, dpr: number) {
      this.rec("resize", w, hh, dpr);
    }
    setModel(m: { n: number }) {
      this.rec("model", m.n);
    }
    setPositions(p: Float32Array) {
      this.rec("positions", p.length);
    }
    setCamera() {
      this.rec("camera");
    }
    flyTo() {
      this.rec("flyTo");
    }
    framing(nodes?: number[]) {
      this.rec("framing", nodes ?? "all");
      return { cx: 0, cy: 0, zoom: 1 };
    }
    select(i: number) {
      this.rec("select", i);
    }
    setMarks(m: number[]) {
      this.rec("marks", m);
    }
    setPath(p: number[]) {
      this.rec("path", p);
    }
    setRunning(r: number[]) {
      this.rec("running", r);
    }
    setActive(a: boolean) {
      this.rec("active", a);
    }
    project(i: number): [number, number] {
      return [60 + i * 150, 100];
    }
    pick() {
      return -1;
    }
    dispose() {
      this.rec("dispose");
    }
  },
}));
vi.mock("@/atlas/interaction", () => ({
  attachInteraction: (_c: unknown, _r: unknown, hh: Record<string, (...a: number[]) => void>) => {
    h.handlers = hh;
    return () => h.calls.push("detach");
  },
}));
vi.mock("@/atlas/layoutClient", () => ({
  startLayout: (_m: unknown, o: { onProgress?: (p: Float32Array, f: number) => void }) => {
    const run = { cancel: vi.fn(), progress: (p: Float32Array, f: number) => o.onProgress?.(p, f), done: new Promise(() => undefined) };
    h.layouts.push(run);
    return run;
  },
}));

import { buildModel } from "@/atlas/model";
import { AtlasCanvas, type AtlasCanvasProps } from "./AtlasCanvas";

const model = buildModel(
  {
    nodes: [
      { kind: "file", ref: "a", label: "alpha.wav", path: "a", at: 1, running: false, deg: 1 },
      { kind: "note", ref: "b", label: "Beta note", path: "b", at: 1, running: false, deg: 1 },
      { kind: "tool", ref: "c", label: "Gamma", path: "", at: 1, running: false, deg: 1 },
      { kind: "file", ref: "d", label: "delta", path: "d", at: 1, running: false, deg: 1 },
    ],
    edges: [
      { a: 0, b: 1, kind: "embed" },
      { a: 2, b: 0, kind: "made-by" },
      { a: 2, b: 3, kind: "made-by" },
    ],
    total: 4,
    truncated: false,
    center: -1,
  },
  10,
);

function props(over: Partial<AtlasCanvasProps> = {}): AtlasCanvasProps {
  return {
    model,
    mode: "all",
    weekStart: 0,
    active: true,
    selected: -1,
    marks: [],
    path: [],
    running: [],
    onSelect: vi.fn(),
    onOpen: vi.fn(),
    onBackground: vi.fn(),
    onSettle: vi.fn(),
    onUnsupported: vi.fn(),
    ...over,
  };
}

beforeEach(() => {
  h.calls.length = 0;
  h.instances.length = 0;
  h.layouts.length = 0;
  h.handlers = null;
  h.throwOnCreate = false;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => setTimeout(() => cb(0), 0));
  vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));
});

describe("AtlasCanvas", () => {
  it("creates one renderer, sizes it and hands it the model and a layout", () => {
    const p = props();
    const { unmount } = render(<AtlasCanvas {...p} />);
    expect(h.instances).toHaveLength(1);
    expect(h.calls).toContain("model:[4]");
    expect(h.layouts).toHaveLength(1);
    expect(p.onSettle).toHaveBeenCalledWith(0);
    unmount();
    expect(h.calls).toContain("dispose");
    expect(h.calls).toContain("detach");
  });

  it("follows the layout's progress, frames the first picture and reports settling", () => {
    const p = props();
    render(<AtlasCanvas {...p} />);
    act(() => h.layouts[0]!.progress(new Float32Array(8), 0.4));
    expect(h.calls).toContain("positions:[8]");
    expect(h.calls.filter((c) => c.startsWith("framing")).length).toBe(1);
    act(() => h.layouts[0]!.progress(new Float32Array(8), 1));
    expect(p.onSettle).toHaveBeenLastCalledWith(1);
    // Settled and the user never moved the camera: frame again once.
    expect(h.calls.filter((c) => c.startsWith("framing")).length).toBe(2);
  });

  it("doesn't pull the camera back after the user moved it", () => {
    render(<AtlasCanvas {...props()} />);
    act(() => h.layouts[0]!.progress(new Float32Array(8), 0.4));
    act(() => h.handlers!.onCamera!());
    act(() => h.layouts[0]!.progress(new Float32Array(8), 1));
    expect(h.calls.filter((c) => c.startsWith("framing")).length).toBe(1);
  });

  it("cancels the layout when the graph changes", () => {
    const { rerender } = render(<AtlasCanvas {...props()} />);
    const first = h.layouts[0]!;
    rerender(<AtlasCanvas {...props({ model: buildModel({ nodes: [], edges: [], total: 0, truncated: false, center: -1 }, 0) })} />);
    expect(first.cancel).toHaveBeenCalled();
  });

  it("passes selection, matches, the path, running work and visibility to the renderer", () => {
    const { rerender } = render(<AtlasCanvas {...props()} />);
    rerender(<AtlasCanvas {...props({ selected: 2, marks: [1], path: [2, 0], running: [2], active: false })} />);
    expect(h.calls).toContain("select:[2]");
    expect(h.calls).toContain("marks:[[1]]");
    expect(h.calls).toContain("path:[[2,0]]");
    expect(h.calls).toContain("running:[[2]]");
    expect(h.calls).toContain("active:[false]");
  });

  it("draws a few labels for the selection and its neighbours, not for everything", () => {
    render(<AtlasCanvas {...props({ selected: 0 })} />);
    const labels = document.querySelectorAll("span[class*=label]");
    const texts = [...labels].map((l) => l.textContent);
    expect(texts).toContain("alpha.wav");
    expect(texts).toContain("Beta note");
    expect(texts).toContain("Gamma");
    expect(texts).not.toContain("delta");
  });

  it("forwards clicks and double-clicks", () => {
    const p = props();
    render(<AtlasCanvas {...p} />);
    h.handlers!.onSelect!(2);
    h.handlers!.onOpen!(3);
    h.handlers!.onBackground!();
    expect(p.onSelect).toHaveBeenCalledWith(2);
    expect(p.onOpen).toHaveBeenCalledWith(3);
    expect(p.onBackground).toHaveBeenCalled();
  });

  it("the Timeline is laid out without a layout run", () => {
    render(<AtlasCanvas {...props({ mode: "timeline", weekStart: 0 })} />);
    expect(h.layouts).toHaveLength(0);
    expect(h.calls).toContain("model:[4]");
  });

  it("says when WebGL2 isn't there", () => {
    h.throwOnCreate = true;
    const p = props();
    render(<AtlasCanvas {...p} />);
    expect(p.onUnsupported).toHaveBeenCalledWith("WebGL2 isn't available");
    expect(screen.getByLabelText(/Atlas: your notes/)).toBeTruthy();
  });
});
