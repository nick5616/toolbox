/** A song as the studies see it: stems with curves per bar. */
import { hash, noise1, seedOf } from "@/blocks/looks/common/rand";

export type StemKind = "vocals" | "drums" | "bass" | "other";

export interface Stem {
  id: string;
  kind: StemKind;
  name: string;
  /** Curves hold `perBar` values to a bar. */
  perBar: number;
  energy: Float32Array;
  brightness: Float32Array;
  density: Float32Array;
  low: Float32Array;
  high: Float32Array;
  /** 0..1, -1 unpitched. */
  pitch: Float32Array;
  onsets: { bar: number; strength: number }[];
}

export interface Song {
  name: string;
  bpm: number;
  /** Seconds of bar 0's downbeat. */
  first: number;
  bars: number;
  stems: Stem[];
  seed: number;
}

export const barSeconds = (s: Song): number => (60 / s.bpm) * 4;
export const barOfTime = (s: Song, t: number): number => (t - s.first) / barSeconds(s);
export const timeOfBar = (s: Song, bar: number): number => s.first + bar * barSeconds(s);
export const stemOf = (s: Song, kind: StemKind): Stem | undefined => s.stems.find((x) => x.kind === kind);

/** A made-up song with a real song's shape: intro, verses, choruses, a drop-out. */
export function demoSong(name = "Paper Harbour", seed = 7): Song {
  const bars = 72;
  const perBar = 8;
  const n = bars * perBar;
  const base = seedOf(name, seed);
  //            intro  verse pre  chorus verse chorus bridge last outro
  const form = [8, 12, 4, 8, 12, 8, 8, 8, 4];
  const table: Record<StemKind, number[]> = {
    other: [0.45, 0.4, 0.62, 0.95, 0.5, 0.97, 0.3, 1, 0.35],
    bass: [0, 0.6, 0.7, 0.85, 0.65, 0.9, 0.2, 0.92, 0.4],
    drums: [0, 0.62, 0.8, 0.95, 0.66, 0.96, 0, 1, 0],
    vocals: [0, 0.6, 0.66, 0.9, 0.62, 0.92, 0.5, 0.95, 0.2],
  };
  const section = (bar: number) => {
    let at = 0;
    for (let i = 0; i < form.length; i++) {
      at += form[i] as number;
      if (bar < at) return i;
    }
    return form.length - 1;
  };
  const kinds: StemKind[] = ["other", "bass", "drums", "vocals"];
  const stems = kinds.map((kind, si): Stem => {
    const s = base + si * 977;
    const st: Stem = {
      id: kind,
      kind,
      name: { other: "Keys and guitar", bass: "Bass", drums: "Drums", vocals: "Voice" }[kind],
      perBar,
      energy: new Float32Array(n),
      brightness: new Float32Array(n),
      density: new Float32Array(n),
      low: new Float32Array(n),
      high: new Float32Array(n),
      pitch: new Float32Array(n),
      onsets: [],
    };
    for (let i = 0; i < n; i++) {
      const bar = i / perBar;
      const sec = section(bar);
      const lv = (table[kind] as number[])[sec] as number;
      const phrase = noise1(bar / 2 + si * 9, s);
      const beat = 1 - ((bar * 4) % 1) * (kind === "drums" ? 0.55 : 0.18);
      const breathe = kind === "vocals" ? (noise1(bar * 1.3, s + 5) > 0.34 && bar % 4 < 3.4 ? 1 : 0.05) : 1;
      st.energy[i] = lv * (0.62 + 0.55 * phrase) * beat * breathe;
      st.brightness[i] = { other: 0.7, bass: 0.15, drums: 0.55, vocals: 0.6 }[kind] * (0.7 + 0.4 * lv) * (0.8 + 0.4 * noise1(bar, s + 2));
      st.density[i] = Math.min(1, lv * (0.5 + 0.7 * noise1(bar * 0.8, s + 3)));
      st.low[i] = kind === "bass" ? (st.energy[i] as number) : (st.energy[i] as number) * 0.25;
      st.high[i] = kind === "drums" ? (st.energy[i] as number) : (st.brightness[i] as number) * 0.4;
      st.pitch[i] = kind === "drums" || (st.energy[i] as number) < 0.1 ? -1 : Math.min(1, Math.max(0, 0.35 + 0.35 * noise1(bar * 2.1, s + 4) + (sec % 2 ? 0 : 0.18) + (hash(Math.floor(bar * 4), si, s) - 0.5) * 0.2));
    }
    const step = kind === "drums" ? 0.125 : kind === "vocals" ? 0.375 : 0.5;
    for (let bar = 0; bar < bars; bar += step) {
      const e = st.energy[Math.floor(bar * perBar)] as number;
      if (e > 0.2 && hash(Math.floor(bar * 8), si, s + 8) < 0.75) st.onsets.push({ bar, strength: Math.min(1, e * (bar % 1 === 0 ? 1.1 : 0.7)) });
    }
    return st;
  });
  return { name, bpm: 100, first: 0, bars, stems, seed: base };
}
