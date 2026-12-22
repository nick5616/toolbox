/** Renders a plan in a worker with the live mixer (types.ts SoundRender). */
import { decodeFile, planPaths, throwIfAborted, type Decoder, type UrlFor } from "./decode";
import type { FromRender, ToRender } from "./messages";
import type { PcmBuffer, SoundPlan, SoundRender } from "./types";

export interface RenderSoundOptions {
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Also apply the live output limiter, to compare with a capture. */
  safety?: boolean;
}

/** Decodes every file of the plan at the plan's rate. */
export async function decodePlan(plan: SoundPlan, urlFor: UrlFor, signal?: AbortSignal, onFile?: (done: number, total: number) => void): Promise<PcmBuffer[]> {
  const ctx: Decoder = new OfflineAudioContext(2, 1, plan.sampleRate);
  const out: PcmBuffer[] = [];
  const paths = planPaths(plan);
  for (const path of paths) {
    throwIfAborted(signal);
    out.push(await decodeFile(path, urlFor, ctx));
    onFile?.(out.length, paths.length);
  }
  throwIfAborted(signal);
  return out;
}

export function renderWorker(): Worker {
  return new Worker(new URL("./render.worker.ts", import.meta.url), { type: "module" });
}

export async function renderSound(plan: SoundPlan, urlFor: UrlFor, opts: RenderSoundOptions = {}): Promise<SoundRender> {
  const buffers = await decodePlan(plan, urlFor, opts.signal);
  const worker = renderWorker();
  try {
    return await new Promise<SoundRender>((resolve, reject) => {
      const abort = () => reject(new DOMException("Cancelled", "AbortError"));
      opts.signal?.addEventListener("abort", abort, { once: true });
      worker.onerror = (e) => reject(new Error(e.message || "The sound couldn't be rendered"));
      worker.onmessage = (e: MessageEvent<FromRender>) => {
        const m = e.data;
        if (m.t === "progress") opts.onProgress?.(m.fraction);
        else if (m.t === "done") resolve({ sampleRate: m.sampleRate, frames: m.frames, mix: m.mix, stems: m.stems });
        else if (m.t === "error") reject(new Error(m.message, { cause: m.detail }));
      };
      const msg: ToRender = { t: "render", plan, buffers, safety: opts.safety ?? false };
      worker.postMessage(msg, buffers.flatMap((b) => b.channels.map((c) => c.buffer as ArrayBuffer)));
    });
  } finally {
    worker.terminate();
  }
}
