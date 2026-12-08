import { describe, expect, it, vi } from "vitest";
import { createClient, type ClientDeps, type WorkerLike } from "./client";
import type { Finder } from "./finder";
import { createWorkerHandler, type FromWorker, type ToWorker } from "./protocol";
import type { FaceData } from "../types";

const DATA: FaceData = { w: 10, h: 10, faces: [] };
const bitmap = () => ({ width: 10, height: 10, close: vi.fn() }) as unknown as ImageBitmap;
const PNG = () => new Uint8Array([1, 2, 3]);
const bytes = () => ({ face: new Uint8Array(4), parts: new Uint8Array(4) });
const wasm = { loader: "l", binary: "b" };

describe("worker handler", () => {
  function setup(finder: Finder) {
    const out: FromWorker[] = [];
    const makeFinder = vi.fn(async () => finder);
    const handle = createWorkerHandler({
      post: (m) => void out.push(m),
      makeFinder,
      makePhoto: () => ({ width: 1, height: 1, draw: () => ({ image: null, w: 1, h: 1 }) }),
    });
    return { out, handle, makeFinder };
  }
  const find = (id: number, models = bytes()): Extract<ToWorker, { type: "find" }> => ({ type: "find", id, photo: bitmap(), maxFaces: 3, wasm, models });

  it("answers a find with progress then the result, and builds the finder once", async () => {
    const { out, handle, makeFinder } = setup({
      find: async (_p, run) => (run?.onProgress?.(0.5, "x"), { data: DATA, partsPng: PNG() }),
    });
    await handle(find(1));
    await handle({ ...find(2), models: undefined });
    expect(makeFinder).toHaveBeenCalledTimes(1);
    expect(out.map((m) => `${m.type}:${m.id}`)).toEqual(["progress:1", "result:1", "progress:2", "result:2"]);
  });

  it("reports init failures (no models) and run failures separately", async () => {
    const a = setup({ find: async () => ({ data: DATA, partsPng: PNG() }) });
    await a.handle({ ...find(1), models: undefined });
    expect(a.out[0]).toMatchObject({ type: "error", phase: "init" });
    const b = setup({
      find: async () => {
        throw new Error("boom");
      },
    });
    await b.handle(find(1));
    expect(b.out[0]).toMatchObject({ type: "error", phase: "run", message: "boom" });
  });

  it("an abort message cancels the running find", async () => {
    const { out, handle } = setup({
      find: (_p, run) =>
        new Promise((_res, rej) => run?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("Cancelled"), { name: "AbortError" })))),
    });
    const p = handle(find(7));
    await new Promise((r) => setTimeout(r, 0));
    await handle({ type: "abort", id: 7 });
    await p;
    expect(out[0]).toMatchObject({ type: "error", name: "AbortError" });
  });
});

describe("client", () => {
  class FakeWorker implements WorkerLike {
    onmessage: WorkerLike["onmessage"] = null;
    onerror: WorkerLike["onerror"] = null;
    sent: ToWorker[] = [];
    terminated = false;
    constructor(readonly script: (w: FakeWorker, m: ToWorker) => void) {}
    postMessage(m: ToWorker) {
      this.sent.push(m);
      queueMicrotask(() => this.script(this, m));
    }
    terminate() {
      this.terminated = true;
    }
    reply(m: FromWorker) {
      this.onmessage?.({ data: m });
    }
  }

  function deps(over: Partial<ClientDeps> = {}): ClientDeps & { main: ReturnType<typeof vi.fn> } {
    const main = vi.fn(async () => ({ data: DATA, partsPng: PNG() }));
    return {
      makeWorker: () => null,
      models: async () => bytes(),
      wasm: () => wasm,
      cloneBitmap: async (b) => b,
      runOnMain: main,
      ...over,
      main,
    } as ClientDeps & { main: ReturnType<typeof vi.fn> };
  }
  const ok = (w: FakeWorker, m: ToWorker) => {
    if (m.type !== "find") return;
    w.reply({ type: "progress", id: m.id, fraction: 0.5, what: "w" });
    w.reply({ type: "result", id: m.id, data: DATA, partsPng: PNG() });
  };

  it("uses the worker, sends models only the first time, and forwards progress", async () => {
    const w = new FakeWorker(ok);
    const c = createClient(deps({ makeWorker: () => w }));
    const seen: string[] = [];
    await c.find(bitmap(), { onProgress: (_f, what) => seen.push(what) });
    await c.find(bitmap());
    expect(seen).toContain("w");
    const finds = w.sent.filter((m): m is Extract<ToWorker, { type: "find" }> => m.type === "find");
    expect(finds[0]?.models).toBeDefined();
    expect(finds[1]?.models).toBeUndefined();
  });

  it("runs on the calling thread when there is no worker", async () => {
    const d = deps();
    await createClient(d).find(bitmap());
    expect(d.main).toHaveBeenCalledTimes(1);
  });

  it("falls back to the calling thread when the worker can't start or fails to init, and stays there", async () => {
    const w = new FakeWorker((fw, m) => {
      if (m.type === "find") fw.reply({ type: "error", id: m.id, phase: "init", name: "Error", message: "no webgl" });
    });
    const d = deps({ makeWorker: () => w });
    const c = createClient(d);
    await c.find(bitmap());
    await c.find(bitmap());
    expect(d.main).toHaveBeenCalledTimes(2);
    expect(w.sent).toHaveLength(1);
    expect(w.terminated).toBe(true);
  });

  it("falls back when the worker script errors", async () => {
    const w = new FakeWorker((fw) => fw.onerror?.({}));
    const d = deps({ makeWorker: () => w });
    await createClient(d).find(bitmap());
    expect(d.main).toHaveBeenCalledTimes(1);
  });

  it("rejects run errors from the worker instead of falling back", async () => {
    const w = new FakeWorker((fw, m) => {
      if (m.type === "find") fw.reply({ type: "error", id: m.id, phase: "run", name: "Error", message: "bad photo" });
    });
    const d = deps({ makeWorker: () => w });
    await expect(createClient(d).find(bitmap())).rejects.toThrow("bad photo");
    expect(d.main).not.toHaveBeenCalled();
  });

  it("abort rejects with AbortError and ends the worker; the next find gets a fresh one with models", async () => {
    const workers: FakeWorker[] = [];
    const make = () => {
      const w = new FakeWorker(workers.length === 0 ? () => undefined : ok);
      workers.push(w);
      return w;
    };
    const c = createClient(deps({ makeWorker: make }));
    const ctl = new AbortController();
    const p = c.find(bitmap(), { signal: ctl.signal });
    await new Promise((r) => setTimeout(r, 0));
    ctl.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]?.terminated).toBe(true);
    await c.find(bitmap());
    const second = workers[1]?.sent[0];
    expect(second?.type === "find" && second.models).toBeTruthy();
  });

  it("an already-aborted signal rejects at once", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const d = deps();
    await expect(createClient(d).find(bitmap(), { signal: ctl.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(d.main).not.toHaveBeenCalled();
  });
});
