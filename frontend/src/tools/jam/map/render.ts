/**
 * A version heard and written through the same mixer as the live take: the
 * worker renders it (with the output limiter, so it matches what was played),
 * the window plays the result or sends it to disk.
 */
import { renderSound } from "@/blocks/live-audio";
import type { SoundPlan, SoundRender } from "@/blocks/live-audio/types";
import { JamService, type Jam } from "@/lib/api";
import { urlFor } from "../store";
import { base64, toPcm24 } from "../storeRecorder";

export type Stereo = [Float32Array, Float32Array];

/** Exactly the version's length (renders run on while effects ring; a capture stops with the take). */
export function fit(side: Float32Array, frames: number): Float32Array {
  if (side.length === frames) return side;
  const out = new Float32Array(frames);
  out.set(side.subarray(0, frames));
  return out;
}

export async function renderVersion(r: Jam.Rendering, opts: { signal?: AbortSignal; onProgress?: (f: number) => void; tails?: boolean } = {}): Promise<{ mix: Stereo; sampleRate: number }> {
  const plan = r.plan as unknown as SoundPlan;
  const out = await renderSound(plan, urlFor, { safety: true, signal: opts.signal, onProgress: opts.onProgress });
  const frames = opts.tails ? out.frames : Math.round((r.lengthMs / 1000) * out.sampleRate);
  const [l, rr] = out.mix!;
  return { mix: [fit(l, frames), fit(rr, frames)], sampleRate: out.sampleRate };
}

/** One part alone, through its strip and everything played on it, without the limiter. */
export async function renderStem(r: Jam.Rendering, lane: string, frames: number, signal?: AbortSignal): Promise<Stereo> {
  const plan = r.plan as unknown as SoundPlan;
  const only: SoundPlan = { ...plan, lanes: plan.lanes.filter((l) => l.id === lane), master: [], mix: true, stems: false };
  const out: SoundRender = await renderSound(only, urlFor, { signal });
  return [fit(out.mix![0], frames), fit(out.mix![1], frames)];
}

export function interleave([l, r]: Stereo): Float32Array {
  const out = new Float32Array(l.length * 2);
  for (let i = 0; i < l.length; i++) {
    out[i * 2] = l[i]!;
    out[i * 2 + 1] = r[i]!;
  }
  return out;
}

const PIECE = 786_432; // bytes per call (1 MB of base64): 6 MB/s through the QA bridge

/** Sends bytes to Go in pieces and returns the upload's token. */
export async function upload(bytes: Uint8Array, signal?: AbortSignal): Promise<string> {
  const token = await JamService.UploadBegin();
  try {
    for (let at = 0, seq = 0; at < bytes.length; at += PIECE, seq++) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      await JamService.UploadChunk(token, seq, base64(bytes.subarray(at, at + PIECE)));
    }
  } catch (e) {
    void JamService.UploadCancel(token);
    throw e;
  }
  return token;
}

export async function exportAudio(spec: Jam.AudioExport, pcm: Stereo): Promise<Jam.File> {
  const token = await upload(toPcm24(interleave(pcm)));
  return JamService.ExportAudio(token, spec);
}
