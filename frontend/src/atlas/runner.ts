/**
 * Runs a ForceLayout in short slices so the thread that hosts it (the layout
 * worker, or the main thread when there is no Worker) can still receive
 * messages and be cancelled between slices.
 */
import { ForceLayout, type LayoutGraph, type LayoutOptions } from "./layout";

export interface SlicedRun {
  cancel(): void;
}

export interface SlicedOptions extends LayoutOptions {
  /** Called with a copy of the positions every `progressMs`, and once at the end. */
  onProgress(pos: Float32Array, done: boolean, iteration: number, total: number): void;
  sliceMs?: number;
  progressMs?: number;
  schedule?: (fn: () => void) => void;
}

export function runSliced(g: LayoutGraph, o: SlicedOptions): SlicedRun {
  const layout = new ForceLayout(g, o);
  const schedule = o.schedule ?? ((fn) => void setTimeout(fn, 0));
  const sliceMs = o.sliceMs ?? 14;
  const progressMs = o.progressMs ?? 120;
  let cancelled = false;
  let lastPost = performance.now();
  // The very first picture: the structured start, before any force acts.
  o.onProgress(layout.pos.slice(), false, 0, layout.iterations);
  const tick = () => {
    if (cancelled) return;
    const done = layout.slice(sliceMs);
    const now = performance.now();
    if (done || now - lastPost >= progressMs) {
      lastPost = now;
      o.onProgress(layout.pos.slice(), done, layout.iteration, layout.iterations);
    }
    if (!done) schedule(tick);
  };
  schedule(tick);
  return {
    cancel() {
      cancelled = true;
    },
  };
}
