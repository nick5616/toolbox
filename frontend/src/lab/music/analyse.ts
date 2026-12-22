/** Small analysis in the page: enough to draw from, not the engine's (that's arrange.prepare). Pure. */
import type { Song, Stem, StemKind } from "./song";

export const HOP_HZ = 100;

export interface Frames {
  rms: Float32Array;
  low: Float32Array;
  high: Float32Array;
  bright: Float32Array;
  pitch: Float32Array;
  flux: Float32Array;
}

export function frames(mono: Float32Array, sr: number, pitched: boolean): Frames {
  const hop = Math.max(1, Math.round(sr / HOP_HZ));
  const n = Math.floor(mono.length / hop);
  const f: Frames = { rms: new Float32Array(n), low: new Float32Array(n), high: new Float32Array(n), bright: new Float32Array(n), pitch: new Float32Array(n).fill(-1), flux: new Float32Array(n) };
  const a = 1 - Math.exp((-2 * Math.PI * 200) / sr);
  let lp = 0;
  let prev = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    let l = 0;
    let h = 0;
    let z = 0;
    for (let k = i * hop; k < (i + 1) * hop; k++) {
      const v = mono[k] as number;
      lp += a * (v - lp);
      s += v * v;
      l += lp * lp;
      h += (v - prev) * (v - prev);
      if (v >= 0 !== prev >= 0) z++;
      prev = v;
    }
    f.rms[i] = Math.sqrt(s / hop);
    f.low[i] = Math.sqrt(l / hop);
    f.high[i] = Math.sqrt(h / hop);
    f.bright[i] = Math.min(1, Math.sqrt((z / hop) * (sr / 2) / 6000));
  }
  for (let i = 1; i < n; i++) {
    f.flux[i] = Math.max(0, Math.log(1e-4 + (f.rms[i] as number)) - Math.log(1e-4 + (f.rms[i - 1] as number))) * (f.rms[i] as number) + Math.max(0, (f.high[i] as number) - (f.high[i - 1] as number));
  }
  if (pitched) pitchTrack(mono, sr, f);
  return f;
}

/** Autocorrelation on a decimated copy, every 50 ms. */
function pitchTrack(mono: Float32Array, sr: number, f: Frames) {
  const dec = Math.max(1, Math.round(sr / 8000));
  const rate = sr / dec;
  const x = new Float32Array(Math.floor(mono.length / dec));
  for (let i = 0; i < x.length; i++) {
    let s = 0;
    for (let k = 0; k < dec; k++) s += mono[i * dec + k] as number;
    x[i] = s / dec;
  }
  const win = 320;
  const lo = Math.floor(rate / 800);
  const hi = Math.ceil(rate / 90);
  for (let i = 0; i < f.rms.length; i += 5) {
    const at = Math.floor((i / HOP_HZ) * rate);
    if (at + win + hi >= x.length || (f.rms[i] as number) < 0.01) continue;
    let e = 0;
    for (let k = 0; k < win; k++) e += (x[at + k] as number) ** 2;
    let best = 0;
    let lag = 0;
    for (let l = lo; l <= hi; l++) {
      let c = 0;
      let e2 = 0;
      for (let k = 0; k < win; k += 2) {
        c += (x[at + k] as number) * (x[at + k + l] as number);
        e2 += (x[at + k + l] as number) ** 2;
      }
      const v = c / Math.sqrt((e / 2) * e2 + 1e-9);
      if (v > best + 0.01) {
        best = v;
        lag = l;
      }
    }
    if (best > 0.55 && lag) {
      const p = Math.min(1, Math.max(0, Math.log2(rate / lag / 90) / Math.log2(800 / 90)));
      for (let k = i; k < Math.min(f.rms.length, i + 5); k++) f.pitch[k] = p;
    }
  }
}

/** Tempo and first downbeat from a drum (or whole) onset envelope. */
export function beatGrid(flux: Float32Array): { bpm: number; first: number } {
  const n = flux.length;
  let best = 0;
  let bpm = 120;
  for (let b = 70; b <= 180; b += 0.25) {
    const lag = (60 / b) * HOP_HZ;
    let c = 0;
    for (const m of [1, 2, 4]) {
      for (let i = Math.ceil(lag * m); i < n; i += 2) c += (flux[i] as number) * (flux[Math.round(i - lag * m)] as number);
    }
    // a gentle preference for the middle of the range
    c *= Math.exp(-((Math.log2(b / 120) / 0.9) ** 2));
    if (c > best) {
      best = c;
      bpm = b;
    }
  }
  const beat = (60 / bpm) * HOP_HZ;
  let phase = 0;
  let top = -1;
  for (let p = 0; p < beat * 4; p += 1) {
    let s = 0;
    for (let k = p; k < n; k += beat * 4) s += (flux[Math.round(k)] ?? 0) + 0.5 * (flux[Math.round(k + beat * 2)] ?? 0);
    if (s > top) {
      top = s;
      phase = p;
    }
  }
  return { bpm, first: phase / HOP_HZ };
}

const quantile = (a: Float32Array, q: number) => {
  const s = Float32Array.from(a).sort();
  return s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0;
};

export function toStem(kind: StemKind, f: Frames, bpm: number, first: number, bars: number, loud: number): Stem {
  const perBar = 8;
  const n = bars * perBar;
  const barFrames = (240 / bpm) * HOP_HZ;
  const st: Stem = {
    id: kind,
    kind,
    name: { vocals: "Voice", drums: "Drums", bass: "Bass", other: "The rest" }[kind],
    perBar,
    energy: new Float32Array(n),
    brightness: new Float32Array(n),
    density: new Float32Array(n),
    low: new Float32Array(n),
    high: new Float32Array(n),
    pitch: new Float32Array(n).fill(-1),
    onsets: [],
  };
  // Scaled within the stem, but a stem far quieter than the song stays small.
  const top = Math.max(quantile(f.rms, 0.98), loud * 0.22);
  const topLow = Math.max(quantile(f.low, 0.98), 1e-4);
  const topHigh = Math.max(quantile(f.high, 0.98), 1e-4);
  const thr = Math.max(quantile(f.flux, 0.93), top * 0.05);
  let lastOnset = -20;
  for (let i = 1; i < f.flux.length - 1; i++) {
    const v = f.flux[i] as number;
    if (v > thr && v >= (f.flux[i - 1] as number) && v >= (f.flux[i + 1] as number) && i - lastOnset > 8) {
      lastOnset = i;
      st.onsets.push({ bar: (i - first * HOP_HZ) / barFrames, strength: Math.min(1, (v / (thr * 3)) ** 0.7) });
    }
  }
  for (let b = 0; b < n; b++) {
    const a = Math.max(0, Math.floor(first * HOP_HZ + (b / perBar) * barFrames));
    const z = Math.min(f.rms.length, Math.floor(first * HOP_HZ + ((b + 1) / perBar) * barFrames));
    let e = 0;
    let l = 0;
    let h = 0;
    let br = 0;
    let p = 0;
    let pn = 0;
    for (let i = a; i < z; i++) {
      e += (f.rms[i] as number) ** 2;
      l += f.low[i] as number;
      h += f.high[i] as number;
      br += f.bright[i] as number;
      if ((f.pitch[i] as number) >= 0) {
        p += f.pitch[i] as number;
        pn++;
      }
    }
    const c = Math.max(1, z - a);
    const E = Math.sqrt(e / c) / (top || 1);
    st.energy[b] = E < 0.05 ? 0 : Math.min(1, E);
    st.low[b] = Math.min(1, l / c / topLow);
    st.high[b] = Math.min(1, h / c / topHigh);
    st.brightness[b] = br / c;
    st.pitch[b] = pn > c / 4 ? p / pn : -1;
  }
  let oi = 0;
  const sorted = st.onsets;
  for (let b = 0; b < n; b++) {
    const from = b / perBar - 0.5;
    while (oi < sorted.length && (sorted[oi] as { bar: number }).bar < from) oi++;
    let c = 0;
    for (let k = oi; k < sorted.length && (sorted[k] as { bar: number }).bar < from + 1; k++) c++;
    st.density[b] = (st.energy[b] as number) > 0 ? Math.min(1, c / 8) : 0;
  }
  return st;
}

export function buildSong(name: string, parts: { kind: StemKind; mono: Float32Array; sr: number }[], seed: number): Song {
  const fr = parts.map((p) => ({ kind: p.kind, f: frames(p.mono, p.sr, p.kind !== "drums"), sec: p.mono.length / p.sr }));
  const drums = fr.find((x) => x.kind === "drums") ?? fr[0]!;
  const grid = beatGrid(drums.f.flux);
  const sec = Math.max(...fr.map((x) => x.sec));
  const bars = Math.max(1, Math.ceil((sec - grid.first) / (240 / grid.bpm)));
  const loud = Math.max(...fr.map((x) => quantile(x.f.rms, 0.98)));
  return { name, bpm: grid.bpm, first: grid.first, bars, seed, stems: fr.map((x) => toStem(x.kind, x.f, grid.bpm, grid.first, bars, loud)) };
}
