/** Offline renders off the main thread, into memory or streamed in chunks. */
import type { FromRender, ToRender } from "./messages";
import type { BoardCore } from "./core";
import { renderPlan, renderToArrays } from "./render";
import { Shelf } from "./shelf";
import type { Wanted } from "./store";
import type { SoundPlan } from "./types";
import { MAX_IN_FLIGHT } from "@/viz/worker/transport";

const post = (m: FromRender, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

const abort = new AbortController();
let sent = 0;
let acked = 0;
let wake: (() => void) | null = null;

/** Interleaved chunks of about 1 MiB go to the main thread. */
const STREAM_FRAMES = 131072;
/** -160 dBFS: below what the 24-bit files it ends in can hold. */
const NOTHING = 1e-8;

const shelf = new Shelf();
let got: (() => void) | null = null;

/** Asks the main thread for whatever the next few seconds read and isn't here. */
async function supply(core: BoardCore): Promise<void> {
  const list: Wanted[] = [];
  let short = false;
  core.wants(3, (buf, k) => {
    list.push([buf.id, k, 0]);
    if (!buf.pieces![buf.hop! >= buf.frames ? 0 : k] && buf.frames > 0) short = true;
  });
  if (!short || abort.signal.aborted) return;
  await new Promise<void>((r) => {
    got = r;
    post({ t: "need", list });
  });
}

let shown = 0;
const onProgress = (fraction: number) => {
  if (fraction - shown < 0.01 && fraction < 1) return;
  shown = fraction;
  post({ t: "progress", fraction });
};

async function stream(plan: SoundPlan): Promise<void> {
  const pending = new Map<number, { data: Float32Array; n: number; loud: boolean }>();
  const flush = async (output: number) => {
    const p = pending.get(output);
    if (!p || !p.n) return;
    const n = p.n * 2;
    p.n = 0;
    sent += n * 4;
    if (p.loud) {
      const data = p.data.slice(0, n);
      post({ t: "chunk", output, data: data.buffer }, [data.buffer]);
    } else post({ t: "rest", output, bytes: n * 4 });
    p.loud = false;
    while (sent - acked > MAX_IN_FLIGHT && !abort.signal.aborted) await new Promise<void>((r) => (wake = r));
  };
  const result = await renderPlan(
    plan,
    shelf.forPlan(plan),
    {
      async write(output, L, R) {
        let p = pending.get(output);
        if (!p) pending.set(output, (p = { data: new Float32Array(STREAM_FRAMES * 2), n: 0, loud: false }));
        for (let i = 0; i < L.length; i++) {
          const l = L[i]!;
          const r = R[i]!;
          p.data[p.n * 2] = l;
          p.data[p.n * 2 + 1] = r;
          if (l > NOTHING || l < -NOTHING || r > NOTHING || r < -NOTHING) p.loud = true;
          if (++p.n === STREAM_FRAMES) await flush(output);
        }
      },
    },
    { signal: abort.signal, onProgress, supply },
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
    got?.();
    return;
  }
  if (m.t === "got") return got?.();
  if (m.t === "open" || m.t === "piece" || m.t === "drop") return void shelf.take(m);
  try {
    if (m.t === "stream") await stream(m.plan);
    else {
      const r = await renderToArrays(m.plan, shelf.forPlan(m.plan), { safety: m.safety, signal: abort.signal, onProgress, supply });
      const transfer = [...(r.mix ?? []), ...Object.values(r.stems).flat()].map((a) => a.buffer as ArrayBuffer);
      post({ t: "done", ...r }, transfer);
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    post({ t: "error", message: abort.signal.aborted ? "Cancelled" : "The sound couldn't be rendered", detail: message });
  }
};
