/**
 * The window's side of RenderBroker.RenderSound (core/viz/sound.go): render in
 * a worker with the live mixer, stream the sounds to it as it asks, and stream
 * the float frames to Go as they come, waiting for its acks.
 */
import type { FromRender, ToRender } from "@/blocks/live-audio/messages";
import { outputsOf } from "@/blocks/live-audio/render";
import { feedRender, renderWorker } from "@/blocks/live-audio/renderSound";
import { mediaUrl } from "@/blocks/live-audio/ready";
import { sharesFor, splitPlan } from "@/blocks/live-audio/split";
import type { Ready, UrlFor } from "@/blocks/live-audio/store";
import type { SoundPlan } from "@/blocks/live-audio/types";
import { RAW_PREFIX, toBase64 } from "../worker/transport";

export interface SoundDeps {
  worker(): Worker;
  /** Gets a file ready as PCM, and its URL (tests). */
  ready?: Ready;
  urlFor?: UrlFor;
  /** Processor threads to share the work over (tests). */
  cores?: number;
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

  const parts = splitPlan(plan, sharesFor(plan, deps.cores ?? navigator.hardwareConcurrency ?? 1));
  const workers: Worker[] = [];
  const feeds: ReturnType<typeof feedRender>[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      let seq = 0;
      let bytes = 0;
      let left = parts.length;
      let frames = 0;
      let peak = 0;
      const got = new Array<number>(outputsOf(plan).length).fill(0);
      const shares = parts.map(() => 0);
      // Go acks bytes of the whole render; each worker counts its own.
      const flying: { end: number; share: number; done: number }[] = [];
      const credit = parts.map(() => 0);
      const settle = (share: number, n: number) => {
        credit[share]! += n;
        workers[share]!.postMessage({ t: "ack", bytes: credit[share]! } satisfies ToRender);
      };
      signal.addEventListener("abort", () => reject(new DOMException("Cancelled", "AbortError")), { once: true });
      run.ack = (n) => {
        while (flying.length && flying[0]!.end <= n) {
          const f = flying.shift()!;
          settle(f.share, f.done);
        }
      };
      const give = (share: number, output: number, n: number, payload: string) => {
        if (output < 0) return settle(share, n); // it only came along to be listened to
        bytes += n;
        got[output]! += n;
        flying.push({ end: bytes, share, done: n });
        send("data", seq++, output, payload);
      };
      parts.forEach((part, share) => {
        const worker = deps.worker();
        workers.push(worker);
        worker.onerror = (e) => reject(new Error(e.message || "The sound couldn't be rendered"));
        worker.onmessage = (e: MessageEvent<FromRender>) => {
          const m = e.data;
          if (signal.aborted || feeds[share]!.handle(m)) return;
          if (m.t === "chunk") give(share, part.outputs[m.output] ?? m.output, m.data.byteLength, toBase64(new Uint8Array(m.data)));
          else if (m.t === "rest") give(share, part.outputs[m.output] ?? m.output, m.bytes, `z${m.bytes}`);
          else if (m.t === "progress") {
            shares[share] = m.fraction;
            progress(shares.reduce((x, y) => x + y, 0) / shares.length);
          } else if (m.t === "streamed") {
            frames = Math.max(frames, m.frames);
            peak = Math.max(peak, m.peak);
            if (--left) return;
            // a part whose tail ended sooner is silent to the end of the longest
            got.forEach((n, output) => {
              const short = frames * 8 - n;
              if (short > 0 && parts.length > 1) {
                bytes += short;
                send("data", seq++, output, `z${short}`);
              }
            });
            send("done", JSON.stringify({ frames, bytes, peak }));
            resolve();
          } else if (m.t === "error") reject(new Error(`${m.message}. ${m.detail}`));
        };
        feeds.push(feedRender(worker, part.plan, deps.urlFor ?? mediaUrl, reject, deps.ready));
        worker.postMessage({ t: "stream", plan: part.plan } satisfies ToRender);
      });
    });
  } finally {
    run.ack = undefined;
    for (const f of feeds) f.close();
    for (const w of workers) w.terminate();
  }
}
