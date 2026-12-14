/**
 * Starts a layout in the worker (or, without Workers, in slices on the main
 * thread) and reports positions as they settle.
 */
import type { LayoutGraph } from "./layout";
import { runSliced } from "./runner";
import type { ProgressMessage, WorkerRequest } from "./layout.worker";

export interface WorkerLike {
  postMessage(msg: WorkerRequest, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((ev: MessageEvent<ProgressMessage>) => void) | null;
}

export interface LayoutRun {
  /** Resolves with the settled positions (never rejects; a cancelled run never resolves). */
  done: Promise<Float32Array>;
  cancel(): void;
}

export interface StartOptions {
  seed?: number;
  iterations?: number;
  /** Called with every intermediate picture and the last one. */
  onProgress?(pos: Float32Array, fraction: number): void;
  /** Tests inject a worker; null forces the main-thread fallback. */
  makeWorker?: () => WorkerLike | null;
}

let nextId = 1;

function defaultWorker(): WorkerLike | null {
  if (typeof Worker === "undefined") return null;
  try {
    return new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;
  } catch {
    return null;
  }
}

/** Copies only what the layout reads, so the caller's model is never transferred away. */
function graphOf(m: LayoutGraph): LayoutGraph {
  return { n: m.n, edges: m.edges.slice(), edgeCount: m.edgeCount, adjStart: m.adjStart.slice(), adj: m.adj.slice(), deg: m.deg.slice() };
}

export function startLayout(model: LayoutGraph, o: StartOptions = {}): LayoutRun {
  const seed = o.seed ?? 1;
  const worker = (o.makeWorker ?? defaultWorker)();
  let resolve!: (p: Float32Array) => void;
  const done = new Promise<Float32Array>((r) => {
    resolve = r;
  });
  if (!worker) {
    const run = runSliced(graphOf(model), {
      seed,
      iterations: o.iterations,
      onProgress(pos, fin, it, total) {
        o.onProgress?.(pos, total === 0 ? 1 : it / total);
        if (fin) resolve(pos);
      },
    });
    return { done, cancel: () => run.cancel() };
  }
  const id = nextId++;
  worker.onmessage = (ev) => {
    const m = ev.data;
    if (m.id !== id) return;
    o.onProgress?.(m.pos, m.total === 0 ? 1 : m.iteration / m.total);
    if (m.type === "done") {
      resolve(m.pos);
      worker.terminate();
    }
  };
  const g = graphOf(model);
  worker.postMessage({ type: "start", id, seed, iterations: o.iterations, ...g }, [g.edges.buffer, g.adjStart.buffer, g.adj.buffer, g.deg.buffer]);
  return {
    done,
    cancel() {
      worker.onmessage = null;
      worker.terminate();
    },
  };
}
