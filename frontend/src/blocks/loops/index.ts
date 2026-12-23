/**
 * In blocks/ because Cabinet and Jam both open with them.
 * Cabinet's built-in sounds, computed here (nothing sampled, nothing
 * downloaded): four bars of drums, a bass line, electric keys and a small
 * voice, all in D minor at 104 BPM so they stack, plus the eight note pads.
 */

export const RATE = 48000;
export const LOOP_BPM = 104;
const BEAT = 60 / LOOP_BPM;
export const LOOP_SEC = BEAT * 16;
const FRAMES = Math.round(LOOP_SEC * RATE);

export type LoopId = "drums" | "bass" | "keys" | "voice";
export const LOOPS: { id: LoopId; label: string; tip: string }[] = [
  { id: "drums", label: "Drums", tip: "Kick, snare, hats and a wooden knock. Good for Geode" },
  { id: "bass", label: "Bass", tip: "A low line that walks with the chords" },
  { id: "keys", label: "Keys", tip: "Electric piano chords. Good for the Black Hole" },
  { id: "voice", label: "Voice", tip: "Something that sings without words" },
];

/** One chord a bar. */
export const LOOP_CHORDS = [
  [50, 57, 60, 64, 65],
  [46, 53, 57, 62, 65],
  [53, 57, 60, 64, 67],
  [48, 55, 57, 62, 64],
];

export const PAD_NOTES = [62, 65, 67, 69, 72, 74, 77, 81];
export const PAD_SEC = 1.6;

export interface Stereo {
  L: Float32Array;
  R: Float32Array;
}

const hz = (m: number) => 440 * 2 ** ((m - 69) / 12);
const TAU = Math.PI * 2;

function noise(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 2147483648 - 1;
  };
}

/** Adds `gen(t)` from `at` seconds for `len`, wrapping round the loop so tails stay seamless. */
function add(buf: Stereo, at: number, len: number, pan: number, gen: (t: number) => number): void {
  const n = buf.L.length;
  const start = Math.round(at * RATE);
  const count = Math.round(len * RATE);
  const l = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
  const r = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
  const fade = Math.min(count, 240);
  for (let i = 0; i < count; i++) {
    const v = gen(i / RATE) * Math.min(1, i / 48, (count - i) / fade);
    const j = (start + i) % n;
    buf.L[j]! += v * l;
    buf.R[j]! += v * r;
  }
}

function level(buf: Stereo, peak: number): Stereo {
  let m = 0;
  for (let i = 0; i < buf.L.length; i++) m = Math.max(m, Math.abs(buf.L[i]!), Math.abs(buf.R[i]!));
  const g = m > 0 ? peak / m : 1;
  for (let i = 0; i < buf.L.length; i++) {
    buf.L[i]! *= g;
    buf.R[i]! *= g;
  }
  return buf;
}

const empty = (frames: number): Stereo => ({ L: new Float32Array(frames), R: new Float32Array(frames) });

function drums(): Stereo {
  const b = empty(FRAMES);
  const rnd = noise(17);
  const step = BEAT / 4;
  for (let s = 0; s < 64; s++) {
    const t = s * step + (s % 2 ? step * 0.08 : 0);
    const q = s % 16;
    if (q === 0 || q === 10 || (s >= 32 && q === 7) || s === 62) {
      let ph = 0;
      add(b, t, 0.34, 0, (x) => {
        ph += (TAU * (46 + 130 * Math.exp(-x * 34))) / RATE;
        return Math.sin(ph) * Math.exp(-x * 11) * 0.9;
      });
    }
    if (q === 4 || q === 12) {
      let y = 0;
      add(b, t, 0.2, 0.05, (x) => {
        const n = rnd();
        y += 0.55 * (n - y);
        return (n - y) * Math.exp(-x * 24) * 0.55 + Math.sin(TAU * 191 * x) * Math.exp(-x * 34) * 0.4;
      });
    }
    if (s % 2 === 0 || q === 13) {
      let prev = 0;
      const open = q === 6;
      add(b, t, open ? 0.18 : 0.045, 0.3, (x) => {
        const n = rnd();
        const h = n - prev;
        prev = n;
        return h * Math.exp(-x * (open ? 18 : 90)) * (q % 4 === 2 ? 0.2 : 0.13);
      });
    }
    // a woodblock that answers, so the crystals have something pointed to chew
    if (q === 3 || (q === 14 && s > 30)) add(b, t, 0.09, -0.5, (x) => (Math.sin(TAU * 820 * x) + 0.4 * Math.sin(TAU * 1310 * x)) * Math.exp(-x * 60) * 0.3);
  }
  return level(b, 0.62);
}

function bass(): Stereo {
  const b = empty(FRAMES);
  const roots = [38, 34, 41, 36];
  const line: [number, number, number][] = [
    [0, 1.2, 0],
    [1.5, 0.4, 0],
    [2, 0.4, 12],
    [2.75, 0.9, 7],
    [3.5, 0.45, 10],
  ];
  roots.forEach((root, bar) => {
    for (const [beat, len, up] of line) {
      const f = hz(root + up);
      let lp = 0;
      let ph = 0;
      add(b, (bar * 4 + beat) * BEAT, len * BEAT, 0, (x) => {
        ph = (ph + f / RATE) % 1;
        const saw = 2 * ph - 1;
        const cut = 0.02 + 0.13 * Math.exp(-x * 9);
        lp += cut * (saw - lp);
        return (lp * 0.9 + Math.sin(TAU * f * x) * 0.55) * Math.exp(-x * 1.6);
      });
    }
  });
  return level(b, 0.5);
}

function keys(): Stereo {
  const b = empty(FRAMES);
  const hits: [number, number][] = [
    [0, 1.3],
    [1.5, 0.5],
    [2.5, 1.2],
  ];
  LOOP_CHORDS.forEach((chord, bar) => {
    hits.forEach(([beat, len], h) => {
      chord.forEach((m, k) => {
        const f = hz(m + (h === 1 && k > 2 ? 12 : 0));
        add(b, (bar * 4 + beat) * BEAT + k * 0.009, len * BEAT + 0.35, (k - 2) * 0.3, (x) => {
          const mod = Math.sin(TAU * f * 2.001 * x) * (1.4 * Math.exp(-x * 7) + 0.18);
          const bell = Math.sin(TAU * f * 11.01 * x) * Math.exp(-x * 30) * 0.06;
          return (Math.sin(TAU * f * x + mod) + bell) * Math.exp(-x * 2.4) * (1 + 0.12 * Math.sin(TAU * 4.6 * x + k)) * 0.16;
        });
      });
    });
  });
  return level(b, 0.5);
}

/** A two-formant "singer": vowels change note by note. */
function voice(): Stereo {
  const b = empty(FRAMES);
  const tune: [number, number, number, number][] = [
    // beat, beats, note, vowel
    [0, 1.4, 62, 0],
    [1.5, 0.5, 65, 1],
    [2, 1.6, 64, 2],
    [4, 1.5, 62, 3],
    [6, 1.8, 57, 0],
    [8, 1, 60, 2],
    [9.5, 0.5, 65, 1],
    [10, 1.8, 69, 0],
    [12, 1.6, 67, 3],
    [14, 1.7, 64, 2],
  ];
  const vowels = [
    [730, 1090],
    [300, 2200],
    [460, 1900],
    [500, 900],
  ];
  for (const [beat, len, note, v] of tune) {
    const f = hz(note);
    const [f1, f2] = vowels[v]!;
    const res = (fc: number, q: number) => {
      const w = (TAU * fc) / RATE;
      const r = Math.exp(-w / (2 * q));
      const a1 = 2 * r * Math.cos(w);
      const a2 = -r * r;
      let y1 = 0;
      let y2 = 0;
      return (x: number) => {
        const y = x * (1 - r) + a1 * y1 + a2 * y2;
        y2 = y1;
        y1 = y;
        return y;
      };
    };
    const a = res(f1!, 8);
    const c = res(f2!, 11);
    let ph = 0;
    add(b, beat * BEAT, len * BEAT, Math.sin(beat) * 0.2, (x) => {
      const vib = 1 + 0.009 * Math.sin(TAU * 5.3 * x) * Math.min(1, x * 3);
      ph = (ph + (f * vib) / RATE) % 1;
      const src = Math.exp(-ph * 5) - 0.2;
      return (a(src) * 1.6 + c(src) * 0.9) * Math.min(1, x * 18) * Math.exp(-x * 0.5);
    });
  }
  return level(b, 0.42);
}

/** A bright FM pluck for a note pad. */
function pluck(note: number): Stereo {
  const b = empty(Math.round(PAD_SEC * RATE));
  const f = hz(note);
  for (let i = 0; i < b.L.length; i++) {
    const x = i / RATE;
    const mod = Math.sin(TAU * f * 3.01 * x) * 2.2 * Math.exp(-x * 8);
    const v = Math.sin(TAU * f * x + mod) * Math.exp(-x * 3.4) * Math.min(1, x * 300) * Math.min(1, (PAD_SEC - x) * 20) * 0.4;
    b.L[i] = v;
    b.R[i] = v;
  }
  return b;
}

const made = new Map<string, Stereo>();
const MAKERS: Record<LoopId, () => Stereo> = { drums, bass, keys, voice };

/** The audio behind a "cabinet:" path (computed once). */
export function builtin(path: string): Stereo | null {
  const [, kind, what] = path.split(":");
  let s = made.get(path);
  if (!s) {
    if (kind === "loop" && what && what in MAKERS) s = MAKERS[what as LoopId]();
    else if (kind === "pad") s = pluck(Number(what));
    else return null;
    made.set(path, s);
  }
  return s;
}

export const loopPath = (id: LoopId) => `cabinet:loop:${id}`;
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
    u = URL.createObjectURL(new Blob([wavBytes(s)], { type: "audio/wav" }));
    urls.set(path, u);
  }
  return u;
}
