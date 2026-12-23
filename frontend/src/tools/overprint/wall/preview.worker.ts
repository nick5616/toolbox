/**
 * Renders a few seconds of a print with the live mixer, off the main thread.
 * Decoded songs stay here between renders, so the second preview costs only the
 * mixing; ending the worker gives all of it back.
 */
import { BoardCore } from "@/blocks/live-audio/core";
import type { PcmBuffer, SoundPlan } from "@/blocks/live-audio/types";

export type ToPreview =
  | { t: "buffers"; add: PcmBuffer[]; drop: string[] }
  | { t: "render"; id: number; plan: SoundPlan; from: number; secs: number; urgent: boolean }
  | { t: "hurry"; id: number };

export type FromPreview =
  /** The first moments, sent early so a hover can start on them. */
  | { t: "part"; id: number; L: Float32Array; R: Float32Array }
  | { t: "done"; id: number; L: Float32Array; R: Float32Array }
  | { t: "error"; id: number; message: string };

const held = new Map<string, PcmBuffer>(); // by path
const post = (m: FromPreview, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const CHUNK = 4096;
/** Seconds in the early part: the rest must be mixed before these run out. */
const PART = 3;

/** Renders that someone is waiting on; the others stand aside for them. */
const hurried = new Set<number>();
const live = new Set<number>();
const breathe = () => new Promise((r) => setTimeout(r, 0));

async function render(m: Extract<ToPreview, { t: "render" }>): Promise<void> {
  live.add(m.id);
  if (m.urgent) hurried.add(m.id);
  try {
    const core = new BoardCore(m.plan.sampleRate);
    core.setPlan(m.plan, new Map(m.plan.buffers.flatMap((b) => (held.has(b.path) ? [[b.id, held.get(b.path)!] as const] : []))));
    core.play(m.from);
    const frames = Math.max(1, Math.round(m.secs * m.plan.sampleRate));
    const part = Math.round(PART * m.plan.sampleRate);
    let sent = false;
    const L = new Float32Array(frames);
    const R = new Float32Array(frames);
    const l = new Float32Array(CHUNK);
    const r = new Float32Array(CHUNK);
    for (let at = 0; at < frames; at += CHUNK) {
      while (hurried.size && !hurried.has(m.id)) await breathe();
      const n = Math.min(CHUNK, frames - at);
      core.process(l, r, n);
      L.set(l.subarray(0, n), at);
      R.set(r.subarray(0, n), at);
      if (!sent && at + n >= part && at + n < frames) {
        sent = true;
        const a = L.slice(0, at + n);
        const b = R.slice(0, at + n);
        post({ t: "part", id: m.id, L: a, R: b }, [a.buffer, b.buffer]);
      }
      // let a "hurry" message in
      if ((at / CHUNK) % 4 === 3) await breathe();
    }
    post({ t: "done", id: m.id, L, R }, [L.buffer, R.buffer]);
  } catch (err) {
    post({ t: "error", id: m.id, message: err instanceof Error ? err.message : String(err) });
  } finally {
    hurried.delete(m.id);
    live.delete(m.id);
  }
}

self.onmessage = (e: MessageEvent<ToPreview>) => {
  const m = e.data;
  if (m.t === "buffers") {
    for (const p of m.drop) held.delete(p);
    for (const b of m.add) held.set(b.id, b);
  } else if (m.t === "hurry") {
    if (live.has(m.id)) hurried.add(m.id);
  } else void render(m);
};
