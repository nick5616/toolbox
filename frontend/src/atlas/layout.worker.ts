/// <reference lib="webworker" />
/**
 * The layout worker: receives the graph's arrays, runs the force layout in
 * slices and posts positions back (transferred, so no copy on the way).
 */
import { runSliced, type SlicedRun } from "./runner";
import type { LayoutGraph } from "./layout";

export interface StartMessage extends LayoutGraph {
  type: "start";
  id: number;
  seed: number;
  iterations?: number;
}
export interface CancelMessage {
  type: "cancel";
  id: number;
}
export type WorkerRequest = StartMessage | CancelMessage;
export interface ProgressMessage {
  type: "progress" | "done";
  id: number;
  pos: Float32Array;
  iteration: number;
  total: number;
}

let current: { id: number; run: SlicedRun } | null = null;

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const msg = ev.data;
  if (msg.type === "cancel") {
    if (current?.id === msg.id) current.run.cancel();
    return;
  }
  current?.run.cancel();
  const id = msg.id;
  current = {
    id,
    run: runSliced(msg, {
      seed: msg.seed,
      iterations: msg.iterations,
      onProgress(pos, done, iteration, total) {
        const out: ProgressMessage = { type: done ? "done" : "progress", id, pos, iteration, total };
        (self as unknown as Worker).postMessage(out, [pos.buffer]);
      },
    }),
  };
};
