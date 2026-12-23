/**
 * The note pads: the only sound Cabinet makes on its own, and only when you
 * press one. Everything else that goes in is a file you brought.
 */
export const RATE = 48000;
export const PAD_NOTES = [62, 65, 67, 69, 72, 74, 77, 81];
export const PAD_SEC = 1.6;

export interface Stereo {
  L: Float32Array;
  R: Float32Array;
}

function pluck(note: number): Stereo {
  const n = Math.round(PAD_SEC * RATE);
  const b = { L: new Float32Array(n), R: new Float32Array(n) };
  const f = 440 * 2 ** ((note - 69) / 12);
  const TAU = Math.PI * 2;
  for (let i = 0; i < n; i++) {
    const x = i / RATE;
    const mod = Math.sin(TAU * f * 3.01 * x) * 2.2 * Math.exp(-x * 8);
    const v = Math.sin(TAU * f * x + mod) * Math.exp(-x * 3.4) * Math.min(1, x * 300) * Math.min(1, (PAD_SEC - x) * 20) * 0.4;
    b.L[i] = v;
    b.R[i] = v;
  }
  return b;
}

const made = new Map<string, Stereo>();

/** The audio behind a "cabinet:pad:<note>" path (computed once). */
export function builtin(path: string): Stereo | null {
  const [, kind, what] = path.split(":");
  if (kind !== "pad") return null;
  let s = made.get(path);
  if (!s) made.set(path, (s = pluck(Number(what))));
  return s;
}

export const padPath = (note: number) => `cabinet:pad:${note}`;

/** 16-bit stereo WAV bytes, for the engine's decoder. */
export function wavBytes(s: Stereo): ArrayBuffer {
  const n = s.L.length;
  const out = new ArrayBuffer(44 + n * 4);
  const v = new DataView(out);
  const text = (at: number, t: string) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + n * 4, true);
  text(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 4, true);
  v.setUint16(32, 4, true);
  v.setUint16(34, 16, true);
  text(36, "data");
  v.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) {
    v.setInt16(44 + i * 4, Math.round(Math.max(-1, Math.min(1, s.L[i]!)) * 32767), true);
    v.setInt16(46 + i * 4, Math.round(Math.max(-1, Math.min(1, s.R[i]!)) * 32767), true);
  }
  return out;
}

const urls = new Map<string, string>();
export function builtinUrl(path: string): string | null {
  let u = urls.get(path);
  if (!u) {
    const s = builtin(path);
    if (!s) return null;
    urls.set(path, (u = URL.createObjectURL(new Blob([wavBytes(s)], { type: "audio/wav" }))));
  }
  return u;
}
