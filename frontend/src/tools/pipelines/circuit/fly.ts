// "Fly to the module" requests (§B3.2): the Needs-you panel asks, the run graph answers.
// A request made before the graph mounts waits for it.

export interface FlyRequest {
  runId: string;
  stepId: string;
}

let pending: FlyRequest | null = null;
const subs = new Set<(r: FlyRequest) => void>();

export function requestFly(runId: string, stepId: string): void {
  const r = { runId, stepId };
  if (subs.size === 0) pending = r;
  else for (const s of [...subs]) s(r);
}

/** Subscribes a run graph; returns the unsubscribe. A waiting request for `runId` is delivered at once. */
export function onFly(runId: string, cb: (r: FlyRequest) => void): () => void {
  const handler = (r: FlyRequest) => {
    if (r.runId === runId) cb(r);
  };
  subs.add(handler);
  if (pending && pending.runId === runId) {
    const r = pending;
    pending = null;
    queueMicrotask(() => cb(r));
  }
  return () => {
    subs.delete(handler);
  };
}
