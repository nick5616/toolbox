// Finds where a piece of audio sits inside a song by cross-correlating the samples (8 kHz mono, decoded by FFmpeg).
// The demo video uses it to put a song under footage at exactly the part the footage plays: the Visualizer
// showcase renders carry the song they were rendered on.
import { spawnSync } from "node:child_process";
import { findFfmpeg } from "./record.mjs";

const RATE = 8000;

/** Mono 8 kHz samples of `file`, from `fromSec` for at most `durSec` (0 = to the end). */
export function decode(file, fromSec = 0, durSec = 0) {
  const exe = findFfmpeg(process.env.TOOLBOX_TOOLS_DIR) ?? "ffmpeg";
  const args = ["-v", "error"];
  if (fromSec > 0) args.push("-ss", fromSec.toFixed(3));
  args.push("-i", file);
  if (durSec > 0) args.push("-t", durSec.toFixed(3));
  args.push("-vn", "-ac", "1", "-ar", String(RATE), "-f", "f32le", "-");
  const r = spawnSync(exe, args, { maxBuffer: 1 << 30, windowsHide: true });
  if (r.status !== 0) throw new Error(`decoding ${file}: ${r.stderr}`);
  const b = Buffer.from(r.stdout);
  return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 4));
}

/** Best normalised correlation of `a` inside `b` over lags [0, maxLag] (every `step`; every `stride`-th sample). */
function best(a, b, maxLag, step = 1, stride = 1) {
  let top = -Infinity;
  let lag = 0;
  let na = 0;
  for (let i = 0; i < a.length; i += stride) na += a[i] * a[i];
  for (let k = 0; k <= maxLag && k + a.length <= b.length; k += step) {
    let s = 0;
    let nb = 0;
    for (let i = 0; i < a.length; i += stride) {
      s += a[i] * b[k + i];
      nb += b[k + i] * b[k + i];
    }
    const c = s / (Math.sqrt(na * nb) || 1);
    if (c > top) {
      top = c;
      lag = k;
    }
  }
  return { lag, score: top };
}

/**
 * Where `clip` (a file whose sound is a piece of `song`) starts inside `song`, in seconds, searched within
 * ±radius of `approxSec`, and how sure (the normalised correlation: ~1 for the same audio, < 0.8 = not found).
 */
export function locate(clip, song, approxSec, radius = 2) {
  const PROBE_AT = 2; // skip a possible fade-in at the start of the clip
  const a = decode(clip, PROBE_AT, 3);
  const from = Math.max(0, approxSec - radius);
  const b = decode(song, from + PROBE_AT, 2 * radius + 3.5);
  const r = best(a, b, Math.round(2 * radius * RATE), 1, 4);
  return { sec: from + r.lag / RATE, score: r.score };
}

/** Integrated loudness of the files played together, in LUFS (FFmpeg's ebur128). */
export function loudness(files) {
  const exe = findFfmpeg(process.env.TOOLBOX_TOOLS_DIR) ?? "ffmpeg";
  const args = ["-hide_banner", "-nostats"];
  for (const f of files) args.push("-i", f);
  const mix = files.length > 1 ? `amix=inputs=${files.length}:normalize=0,` : "";
  args.push("-filter_complex", `${mix}ebur128`, "-f", "null", "-");
  const r = spawnSync(exe, args, { encoding: "utf8", maxBuffer: 1 << 26, windowsHide: true });
  const m = [...(r.stderr ?? "").matchAll(/^\s+I:\s+(-?[\d.]+) LUFS/gm)].pop();
  return m ? Number(m[1]) : null;
}
