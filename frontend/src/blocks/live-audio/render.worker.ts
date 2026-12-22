/** Offline renders off the main thread, into memory or streamed in chunks. */
import type { FromRender, ToRender } from "./messages";
import { renderPlan, renderToArrays } from "./render";
import type { PcmBuffer, SoundPlan } from "./types";
import { MAX_IN_FLIGHT } from "@/viz/worker/transport";

const post = (m: FromRender, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

const abort = new AbortController();
let sent = 0;
let acked = 0;
let wake: (() => void) | null = null;

/** Interleaved chunks of about 1 MiB go to the main thread. */
const STREAM_FRAMES = 131072;

function byId(plan: SoundPlan, buffers: PcmBuffer[]): Map<string, PcmBuffer> {
  const paths = new Map(buffers.map((b) => [b.id, b]));
  return new Map(plan.buffers.flatMap((b) => (paths.has(b.path) ? [[b.id, paths.get(b.path)!] as const] : [])));
}

let shown = 0;
const onProgress = (fraction: number) => {
  if (fraction - shown < 0.01 && fraction < 1) return;
  shown = fraction;
  post({ t: "progress", fraction });
};

async function stream(plan: SoundPlan, buffers: PcmBuffer[]): Promise<void> {
  const pending = new Map<number, { data: Float32Array; n: number }>();
  const flush = async (output: number) => {
    const p = pending.get(output);
    if (!p || !p.n) return;
    const data = p.data.slice(0, p.n * 2);
    p.n = 0;
    sent += data.byteLength;
    post({ t: "chunk", output, data: data.buffer }, [data.buffer]);
    while (sent - acked > MAX_IN_FLIGHT && !abort.signal.aborted) await new Promise<void>((r) => (wake = r));
  };
  const result = await renderPlan(
    plan,
    byId(plan, buffers),
    {
      async write(output, L, R) {
        let p = pending.get(output);
        if (!p) pending.set(output, (p = { data: new Float32Array(STREAM_FRAMES * 2), n: 0 }));
        for (let i = 0; i < L.length; i++) {
          p.data[p.n * 2] = L[i]!;
          p.data[p.n * 2 + 1] = R[i]!;
          if (++p.n === STREAM_FRAMES) await flush(output);
        }
      },
    },
    { signal: abort.signal, onProgress },
  );
  for (const output of pending.keys()) await flush(output);
  post({ t: "streamed", frames: result.frames, peak: result.peak });
}

self.onmessage = async (e: MessageEvent<ToRender>) => {
  const m = e.data;
  if (m.t === "ack") {
    acked = Math.max(acked, m.bytes);
    wake?.();
    return;
  }
  if (m.t === "cancel") {
    abort.abort();
    wake?.();
    return;
  }
  try {
    if (m.t === "stream") await stream(m.plan, m.buffers);
    else {
      const r = await renderToArrays(m.plan, byId(m.plan, m.buffers), { safety: m.safety, signal: abort.signal, onProgress });
      const transfer = [...(r.mix ?? []), ...Object.values(r.stems).flat()].map((a) => a.buffer as ArrayBuffer);
      post({ t: "done", ...r }, transfer);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    post({ t: "error", message: abort.signal.aborted ? "Cancelled" : "The sound couldn't be rendered", detail: message });
  }
};
