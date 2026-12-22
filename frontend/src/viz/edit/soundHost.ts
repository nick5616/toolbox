/**
 * The window's side of RenderBroker.RenderSound (core/viz/sound.go): decode the
 * plan's files here (workers have no decoder), render in a worker with the live
 * mixer, and stream the float frames to Go as they come, waiting for its acks.
 */
import type { UrlFor } from "@/blocks/live-audio/decode";
import type { FromRender, ToRender } from "@/blocks/live-audio/messages";
import { outputsOf } from "@/blocks/live-audio/render";
import { decodePlan, renderWorker } from "@/blocks/live-audio/renderSound";
import type { PcmBuffer, SoundPlan } from "@/blocks/live-audio/types";
import { RAW_PREFIX, toBase64 } from "../worker/transport";

export interface SoundDeps {
  decode(plan: SoundPlan, urlFor: UrlFor, signal: AbortSignal, onFile: (done: number, total: number) => void): Promise<PcmBuffer[]>;
  worker(): Worker;
}

export const defaultSoundDeps: SoundDeps = { decode: decodePlan, worker: renderWorker };

/** Decoding is the first part of the progress bar. */
const DECODE_SHARE = 0.2;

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
  // The plan's paths are already /media URLs.
  const buffers = await deps.decode(plan, (u) => Promise.resolve(u), signal, (done, total) => progress((DECODE_SHARE * done) / total));
  if (signal.aborted) return send("cancelled");

  const worker = deps.worker();
  try {
    await new Promise<void>((resolve, reject) => {
      let seq = 0;
      let bytes = 0;
      signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
      run.ack = (n) => worker.postMessage({ t: "ack", bytes: n } satisfies ToRender);
      worker.onerror = (e) => reject(new Error(e.message || "The sound couldn't be rendered"));
      worker.onmessage = (e: MessageEvent<FromRender>) => {
        const m = e.data;
        if (signal.aborted) return;
        if (m.t === "chunk") {
          bytes += m.data.byteLength;
          send("data", seq++, m.output, toBase64(new Uint8Array(m.data)));
        } else if (m.t === "progress") progress(DECODE_SHARE + (1 - DECODE_SHARE) * m.fraction);
        else if (m.t === "streamed") {
          send("done", JSON.stringify({ frames: m.frames, bytes, peak: m.peak }));
          resolve();
        } else if (m.t === "error") reject(new Error(`${m.message}. ${m.detail}`));
      };
      worker.postMessage({ t: "stream", plan, buffers } satisfies ToRender, buffers.flatMap((b) => b.channels.map((c) => c.buffer as ArrayBuffer)));
    });
  } finally {
    run.ack = undefined;
    worker.terminate();
  }
}
