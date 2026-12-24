/**
 * The window's side of RenderBroker.RenderSound (core/viz/sound.go): render in
 * a worker with the live mixer, stream the sounds to it as it asks, and stream
 * the float frames to Go as they come, waiting for its acks.
 */
import type { FromRender, ToRender } from "@/blocks/live-audio/messages";
import { outputsOf } from "@/blocks/live-audio/render";
import { feedRender, renderWorker } from "@/blocks/live-audio/renderSound";
import { mediaUrl } from "@/blocks/live-audio/ready";
import type { Ready, UrlFor } from "@/blocks/live-audio/store";
import type { SoundPlan } from "@/blocks/live-audio/types";
import { RAW_PREFIX, toBase64 } from "../worker/transport";

export interface SoundDeps {
  worker(): Worker;
  /** Gets a file ready as PCM, and its URL (tests). */
  ready?: Ready;
  urlFor?: UrlFor;
}

export const defaultSoundDeps: SoundDeps = { worker: renderWorker };

export interface SoundRun {
  token: string;
  abort: AbortController;
  /** Set while streaming: Go has written this many bytes. */
  ack?: (bytes: number) => void;
}

export async function answerSound(run: SoundRun, plan: SoundPlan, invoke: (msg: string) => void, deps: SoundDeps = defaultSoundDeps): Promise<void> {
  const signal = run.abort.signal;
  const send = (kind: string, ...parts: Array<string | number>) => invoke([RAW_PREFIX + run.token, kind, ...parts.map(String)].join("|"));
  const progress = (f: number) => send("progress", Math.round(f * 1000), 1000);
  send("start", JSON.stringify({ encoder: "wav-f32", sampleRate: plan.sampleRate, outputs: outputsOf(plan) }));
  progress(0);
  if (signal.aborted) return send("cancelled");

  const worker = deps.worker();
  let feed: ReturnType<typeof feedRender> | null = null;
  try {
    await new Promise<void>((resolve, reject) => {
      let seq = 0;
      let bytes = 0;
      signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
      run.ack = (n) => worker.postMessage({ t: "ack", bytes: n } satisfies ToRender);
      worker.onerror = (e) => reject(new Error(e.message || "The sound couldn't be rendered"));
      worker.onmessage = (e: MessageEvent<FromRender>) => {
        const m = e.data;
        if (signal.aborted || feed!.handle(m)) return;
        if (m.t === "chunk") {
          bytes += m.data.byteLength;
          send("data", seq++, m.output, toBase64(new Uint8Array(m.data)));
        } else if (m.t === "progress") progress(m.fraction);
        else if (m.t === "streamed") {
          send("done", JSON.stringify({ frames: m.frames, bytes, peak: m.peak }));
          resolve();
        } else if (m.t === "error") reject(new Error(`${m.message}. ${m.detail}`));
      };
      feed = feedRender(worker, plan, deps.urlFor ?? mediaUrl, reject, deps.ready);
      worker.postMessage({ t: "stream", plan } satisfies ToRender);
    });
  } finally {
    run.ack = undefined;
    (feed as ReturnType<typeof feedRender> | null)?.close();
    worker.terminate();
  }
}
