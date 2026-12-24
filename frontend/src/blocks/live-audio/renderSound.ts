/** Renders a plan in a worker with the live mixer (types.ts SoundRender). */
import type { UrlFor } from "./decode";
import type { FromRender, ToRender } from "./messages";
import { soundFile } from "./ready";
import { Store, type Ready } from "./store";
import type { SoundPlan, SoundRender } from "./types";

export interface RenderSoundOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Also apply the live output limiter, to compare with a capture. */
  safety?: boolean;
  /** Gets a file ready as PCM (tests); the app's service by default. */
  ready?: Ready;
}

export function renderWorker(): Worker {
  return new Worker(new URL("./render.worker.ts", import.meta.url), { type: "module" });
}

/**
 * Feeds a render worker: streams the sounds to it as it asks for them. A file
 * that can't be read fails the render by name, rather than leaving a hole.
 */
export function feedRender(worker: Worker, plan: SoundPlan, urlFor: UrlFor, fail: (e: Error) => void, ready: Ready = soundFile) {
  const store = new Store({
    ready,
    urlFor,
    // an export only ever needs the next few seconds
    budget: 128 * 1024 * 1024,
    send: (m, transfer) => worker.postMessage(m, transfer ?? []),
    bad: (name, cause) => fail(new Error(`Couldn't read the sound in ${name}`, { cause })),
  });
  for (const b of plan.buffers) if (b.file) store.files.set(b.path, b.file);
  return {
    /** Answers the worker's "need"; true if that was it. */
    handle(m: FromRender): boolean {
      if (m.t !== "need") return false;
      void store.want("render", m.list, Infinity).then(() => worker.postMessage({ t: "got" } satisfies ToRender));
      return true;
    },
    close: () => store.close(),
  };
}

export async function renderSound(plan: SoundPlan, urlFor: UrlFor, opts: RenderSoundOptions = {}): Promise<SoundRender> {
  const worker = renderWorker();
  let feed: ReturnType<typeof feedRender> | null = null;
  try {
    return await new Promise<SoundRender>((resolve, reject) => {
      const abort = () => reject(new DOMException("Cancelled", "AbortError"));
      if (opts.signal?.aborted) return abort();
      opts.signal?.addEventListener("abort", abort, { once: true });
      worker.onerror = (e) => reject(new Error(e.message || "The sound couldn't be rendered"));
      feed = feedRender(worker, plan, urlFor, reject, opts.ready);
      worker.onmessage = (e: MessageEvent<FromRender>) => {
        const m = e.data;
        if (feed!.handle(m)) return;
        if (m.t === "progress") opts.onProgress?.(m.fraction);
        else if (m.t === "done") resolve({ sampleRate: m.sampleRate, frames: m.frames, mix: m.mix, stems: m.stems });
        else if (m.t === "error") reject(new Error(m.message, { cause: m.detail }));
      };
      worker.postMessage({ t: "render", plan, safety: opts.safety ?? false } satisfies ToRender);
    });
  } finally {
    (feed as ReturnType<typeof feedRender> | null)?.close();
    worker.terminate();
  }
}
