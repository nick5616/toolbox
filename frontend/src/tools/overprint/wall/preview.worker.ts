/**
 * Renders a few seconds of a print with the live mixer, off the main thread.
 * Decoded songs stay here between renders, so the second preview costs only the
 * mixing; ending the worker gives all of it back.
 */
import { BoardCore } from "@/blocks/live-audio/core";
import type { PcmBuffer, SoundPlan } from "@/blocks/live-audio/types";

export type ToPreview =
  | { t: "buffers"; add: PcmBuffer[]; drop: string[] }
  | { t: "render"; id: number; plan: SoundPlan; from: number; secs: number };

export type FromPreview = { t: "done"; id: number; L: Float32Array; R: Float32Array } | { t: "error"; id: number; message: string };

const held = new Map<string, PcmBuffer>(); // by path
const post = (m: FromPreview, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const CHUNK = 4096;

self.onmessage = (e: MessageEvent<ToPreview>) => {
  const m = e.data;
  if (m.t === "buffers") {
    for (const p of m.drop) held.delete(p);
    for (const b of m.add) held.set(b.id, b);
    return;
  }
  try {
    const core = new BoardCore(m.plan.sampleRate);
    core.setPlan(m.plan, new Map(m.plan.buffers.flatMap((b) => (held.has(b.path) ? [[b.id, held.get(b.path)!] as const] : []))));
    core.play(m.from);
    const frames = Math.max(1, Math.round(m.secs * m.plan.sampleRate));
    const L = new Float32Array(frames);
    const R = new Float32Array(frames);
    const l = new Float32Array(CHUNK);
    const r = new Float32Array(CHUNK);
    for (let at = 0; at < frames; at += CHUNK) {
      const n = Math.min(CHUNK, frames - at);
      core.process(l, r, n);
      L.set(l.subarray(0, n), at);
      R.set(r.subarray(0, n), at);
    }
    post({ t: "done", id: m.id, L, R }, [L.buffer, R.buffer]);
  } catch (err) {
    post({ t: "error", id: m.id, message: err instanceof Error ? err.message : String(err) });
  }
};
