/**
 * Offline rendering with BoardCore: the same samples as live. Runs anywhere
 * (the render worker, vitest); the caller decides where the sound goes.
 */
import { BoardCore } from "./core";
import type { PcmBuffer, SoundPlan, SoundRender } from "./types";

/** Below this (-90 dBFS) a tail is over. */
const SILENCE = Math.pow(10, -90 / 20);
const CHUNK = 8192;
/** This much silence after the end ends the tail early. */
const QUIET_SEC = 4;

export interface RenderOptions {
  /** Applies the live output limiter to the mix (latency removed), to match a capture. */
  safety?: boolean;
  signal?: AbortSignal;
  onProgress?: (fraction: number) => void;
  /** Brings streamed sounds in before they are read. */
  supply?: (core: BoardCore) => Promise<void>;
}

/** Output names, in order: "mix" (if asked), then one per lane (if stems). */
export function outputsOf(plan: SoundPlan): string[] {
  return [...(plan.mix || !plan.stems ? ["mix"] : []), ...(plan.stems ? plan.lanes.map((l) => l.id) : [])];
}

export interface RenderSink {
  /** Consecutive frames of one output. The arrays are reused: copy or send them before resolving. */
  write(output: number, L: Float32Array, R: Float32Array): void | Promise<void>;
}

export interface RenderResult {
  /** The length to keep: frames written beyond it are silence. */
  frames: number;
  peak: number;
}

export async function renderPlan(plan: SoundPlan, buffers: ReadonlyMap<string, PcmBuffer>, sink: RenderSink, opts: RenderOptions = {}): Promise<RenderResult> {
  const sr = plan.sampleRate;
  const core = new BoardCore(sr, { safety: opts.safety });
  core.setPlan(plan, buffers);
  core.startRender();
  const wantMix = plan.mix || !plan.stems;
  const stemCount = plan.stems ? plan.lanes.length : 0;
  const total = Math.max(1, Math.round(plan.seconds * sr));
  const limit = total + Math.round(core.tailSec() * sr);
  const latency = core.latency;
  const mixL = new Float32Array(CHUNK);
  const mixR = new Float32Array(CHUNK);
  const stems = Array.from({ length: stemCount }, () => [new Float32Array(CHUNK), new Float32Array(CHUNK)] as const);
  const quiet = Math.round(Math.min(QUIET_SEC, core.tailSec()) * sr);

  let done = 0; // core frames
  let loud = 0; // one past the last audible output frame
  let peak = 0;
  const scan = (L: Float32Array, R: Float32Array, at: number) => {
    for (let i = 0; i < L.length; i++) {
      const v = Math.max(Math.abs(L[i]!), Math.abs(R[i]!));
      if (v > peak) peak = v;
      if (v > SILENCE && at + i >= loud) loud = at + i + 1;
    }
  };
  while (done < limit + latency) {
    if (opts.signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    const n = Math.min(CHUNK, limit + latency - done);
    if (opts.supply && (done / CHUNK) % 4 === 0) await opts.supply(core);
    core.process(mixL, mixR, n, stems);
    let out = 0;
    if (wantMix) {
      const skip = Math.max(0, Math.min(n, latency - done));
      if (n > skip) {
        const L = mixL.subarray(skip, n);
        const R = mixR.subarray(skip, n);
        scan(L, R, done + skip - latency);
        await sink.write(out, L, R);
      }
      out++;
    }
    const keep = Math.max(0, Math.min(n, limit - done));
    for (let s = 0; s < stemCount && keep > 0; s++) {
      const L = stems[s]![0].subarray(0, keep);
      const R = stems[s]![1].subarray(0, keep);
      scan(L, R, done);
      await sink.write(out + s, L, R);
    }
    done += n;
    opts.onProgress?.(Math.min(1, done / (limit + latency)));
    const written = done - latency;
    if (written >= total && written - Math.max(loud, total) >= quiet) break;
    // Now and then, let a worker hear "cancel" (timers are slow to fire, so not every chunk).
    if ((done / CHUNK) % 16 === 0) await new Promise<void>((r) => setTimeout(r, 0));
  }
  return { frames: Math.min(limit, Math.max(total, loud)), peak };
}

/** Renders into memory. */
export async function renderToArrays(plan: SoundPlan, buffers: ReadonlyMap<string, PcmBuffer>, opts: RenderOptions = {}): Promise<SoundRender> {
  const names = outputsOf(plan);
  const parts: Array<Array<[Float32Array, Float32Array]>> = names.map(() => []);
  const { frames } = await renderPlan(plan, buffers, { write: (o, L, R) => void parts[o]!.push([L.slice(), R.slice()]) }, opts);
  const join = (list: Array<[Float32Array, Float32Array]>): [Float32Array, Float32Array] => {
    const L = new Float32Array(frames);
    const R = new Float32Array(frames);
    let at = 0;
    for (const [l, r] of list) {
      if (at >= frames) break;
      L.set(l.subarray(0, frames - at), at);
      R.set(r.subarray(0, frames - at), at);
      at += l.length;
    }
    return [L, R];
  };
  const out: SoundRender = { sampleRate: plan.sampleRate, frames, stems: {} };
  names.forEach((name, i) => {
    if (i === 0 && (plan.mix || !plan.stems)) out.mix = join(parts[i]!);
    else out.stems[name] = join(parts[i]!);
  });
  return out;
}
