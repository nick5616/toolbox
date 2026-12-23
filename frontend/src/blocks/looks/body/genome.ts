/**
 * What the creature is made like, read from the sound. Pure: the same stems
 * (by their content) always grow the same animal.
 *
 * The whole song picks the body plan, the key picks the pigments, the tempo the
 * gait, and every stem builds one organ system out of its own numbers: nothing
 * on the animal is there without a sound behind it.
 */
import { clamp, hash, seedOf } from "../common/rand";
import type { BodyStemKind } from "./types";

export type RGB = [number, number, number];

/** What one stem's sound body says (arrange.Body, boiled down). */
export interface Dna {
  /** 0..1 spectral centroid. */
  bright: number;
  /** 0..1 flatness. */
  noise: number;
  /** 0..1, -1 unpitched. */
  pitch: number;
  /** Share of energy low and high. */
  low: number;
  high: number;
  /** Hits a second, 0..1 (1 = eight or more). */
  busy: number;
  /** 0..1: how much of the file stays loud. */
  sustain: number;
  /** Hit weight per 16th of a bar (16), 0..1. */
  gait: number[];
  /** From the file's content. */
  seed: number;
}

export interface SongDna {
  tempoBpm: number;
  /** "D minor" ("" = unknown). */
  key?: string;
}

export interface GrowStem {
  id: string;
  kind: BodyStemKind;
  dna?: Dna;
}

export type PlanKind = "medusa" | "lantern" | "chain" | "wing" | "star" | "coil";
export const PLANS: PlanKind[] = ["medusa", "lantern", "chain", "wing", "star", "coil"];

export type SystemKind = "mantle" | "plates" | "heart" | "limbs" | "frills" | "crown" | "halo" | "lace";
export type PlateKind = "comb" | "scale" | "spine" | "bead";
export type HeartKind = "ribbons" | "lure" | "lattice" | "cluster";
export type LimbKind = "tentacle" | "ribbon" | "branch" | "feeler";

export interface Palette {
  name: string;
  /** The mantle: cold body and warm edge. */
  deep: RGB;
  warm: RGB;
  heart: RGB;
  hot: RGB;
  limb: RGB;
  plate: RGB;
  extra: RGB;
}

export interface Organ {
  stem: string;
  system: SystemKind;
  dna: Dna;
}

export interface Genome {
  seed: number;
  plan: PlanKind;
  /** Arms of the radial symmetry (4..9). */
  symmetry: number;
  palette: Palette;
  organs: Organ[];
  /** Proportions, about 1. */
  width: number;
  height: number;
  /** 0..1 wavy edges, warty skin, ribbing. */
  ruffle: number;
  rough: number;
  ribs: number;
  /** Chain segments or coil chambers. */
  segments: number;
  plates: { kind: PlateKind; rows: number; along: number; gait: number[] };
  heart: { kind: HeartKind };
  limbs: { kind: LimbKind; count: number; length: number; curl: number; thick: number };
  /** Beats per movement cycle. */
  period: number;
}

const P = (name: string, deep: RGB, warm: RGB, heart: RGB, hot: RGB, limb: RGB, plate: RGB, extra: RGB): Palette => ({ name, deep, warm, heart, hot, limb, plate, extra });

/** Deep-sea pigments: two hues and an accent each, nothing neon. */
export const PALETTES: Palette[] = [
  P("abyss amber", [0.19, 0.22, 0.58], [0.96, 0.55, 0.26], [1.0, 0.36, 0.2], [1.0, 0.86, 0.62], [0.44, 0.8, 0.7], [0.82, 0.86, 1.0], [0.92, 0.5, 0.66]),
  P("ghost jade", [0.06, 0.34, 0.36], [0.55, 0.92, 0.66], [0.98, 0.8, 0.42], [1.0, 0.96, 0.8], [0.62, 0.86, 0.9], [0.86, 0.98, 0.82], [0.96, 0.62, 0.45]),
  P("blood ruby", [0.36, 0.05, 0.19], [0.98, 0.34, 0.33], [1.0, 0.62, 0.2], [1.0, 0.9, 0.62], [0.95, 0.56, 0.68], [1.0, 0.82, 0.74], [0.56, 0.48, 0.92]),
  P("ice violet", [0.22, 0.14, 0.5], [0.72, 0.6, 0.98], [0.5, 0.92, 0.95], [0.9, 1.0, 1.0], [0.66, 0.74, 1.0], [0.92, 0.9, 1.0], [0.98, 0.66, 0.82]),
  P("bone and copper", [0.42, 0.24, 0.17], [0.96, 0.64, 0.38], [0.55, 0.9, 0.78], [0.9, 1.0, 0.92], [0.93, 0.86, 0.7], [1.0, 0.92, 0.76], [0.8, 0.4, 0.3]),
  P("ultramarine pearl", [0.05, 0.17, 0.56], [0.4, 0.68, 0.98], [1.0, 0.55, 0.62], [1.0, 0.9, 0.9], [0.84, 0.9, 0.98], [0.62, 0.95, 0.96], [0.99, 0.78, 0.45]),
  P("sulphur moss", [0.13, 0.22, 0.09], [0.76, 0.82, 0.3], [1.0, 0.52, 0.18], [1.0, 0.92, 0.6], [0.56, 0.74, 0.46], [0.96, 0.95, 0.7], [0.55, 0.82, 0.84]),
  P("ink vermilion", [0.09, 0.09, 0.2], [0.42, 0.5, 0.82], [1.0, 0.3, 0.16], [1.0, 0.82, 0.55], [0.96, 0.46, 0.34], [0.82, 0.84, 0.9], [0.95, 0.82, 0.5]),
];

const NOTES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function parseKey(key: string | undefined): { root: number; minor: boolean } | null {
  const m = /^\s*([A-G])([#b♯♭]?)\s*(.*)$/.exec(key ?? "");
  if (!m) return null;
  const root = (NOTES[m[1]!]! + (m[2] === "#" || m[2] === "♯" ? 1 : m[2] === "b" || m[2] === "♭" ? 11 : 0)) % 12;
  return { root, minor: /^(m(?!aj)|min)/i.test(m[3] ?? "") };
}

/** A made-up but steady sound, for stems that haven't been listened to. */
export function dnaFromName(id: string, kind: BodyStemKind, seed: number): Dna {
  const s = seedOf(id, seed);
  const h = (n: number) => hash(n, 3, s);
  const base: Record<BodyStemKind, Partial<Dna>> = {
    bass: { bright: 0.12, low: 0.7, busy: 0.3, sustain: 0.6, noise: 0.15 },
    drums: { bright: 0.55, low: 0.35, busy: 0.7, sustain: 0.15, noise: 0.6, pitch: -1 },
    vocals: { bright: 0.4, low: 0.1, busy: 0.35, sustain: 0.45, noise: 0.2 },
    music: { bright: 0.45, low: 0.2, busy: 0.4, sustain: 0.55, noise: 0.25 },
    other: { bright: 0.5, low: 0.2, busy: 0.4, sustain: 0.4, noise: 0.35 },
  };
  const gait = Array.from({ length: 16 }, (_, i) => (i % 4 === 0 ? 0.9 : h(20 + i) > 0.6 ? h(40 + i) : 0));
  return { bright: h(1), noise: h(2) * 0.5, pitch: h(4), low: h(5) * 0.5, high: h(6) * 0.3, busy: h(7), sustain: h(8), gait, seed: s, ...base[kind] };
}

/** The parts of arrange.Body the animal reads (arrays may be null when empty). */
export interface SoundBodyData {
  durationMs: number;
  envelope: number[] | null;
  brightness: number[] | null;
  noise: number[] | null;
  pitch: number[] | null;
  low: number[] | null;
  high: number[] | null;
  onsets: number[] | null;
  gait: number[] | null;
  seed: number;
}

export function dnaFromBody(b: SoundBodyData): Dna {
  const env = b.envelope ?? [];
  // Means weighted by loudness: what it is like while it sounds.
  const weighted = (a: number[] | null) => {
    let sum = 0;
    let n = 0;
    (a ?? []).forEach((v, i) => {
      const k = env[Math.floor((i * env.length) / Math.max(1, a!.length))] ?? 1;
      sum += v * k;
      n += k;
    });
    return n > 0 ? sum / n : 0;
  };
  const voiced = (b.pitch ?? []).filter((v) => v >= 0).sort((x, y) => x - y);
  const gait = b.gait ?? [];
  const top = Math.max(1e-6, ...gait);
  return {
    bright: clamp(weighted(b.brightness)),
    noise: clamp(weighted(b.noise)),
    pitch: voiced.length >= (b.pitch?.length ?? 0) * 0.25 && voiced.length ? voiced[Math.floor(voiced.length / 2)]! : -1,
    low: clamp(weighted(b.low)),
    high: clamp(weighted(b.high)),
    busy: clamp((b.onsets?.length ?? 0) / Math.max(1, b.durationMs / 1000) / 8),
    sustain: env.length ? env.filter((v) => v > 0.5).length / env.length : 0,
    gait: Array.from({ length: 16 }, (_, i) => clamp((gait[i] ?? 0) / top)),
    seed: b.seed >>> 0,
  };
}

const ORDER: SystemKind[] = ["mantle", "plates", "heart", "limbs", "frills", "crown", "halo", "lace"];

/**
 * Which stem builds which organ. Names are believed first; organs nobody is
 * named for go to whoever sounds most like them, so even four unnamed loops
 * make a whole animal.
 */
export function assign(stems: GrowStem[], seed: number): Organ[] {
  const list = stems.slice(0, 8).map((s) => ({ s, dna: s.dna ?? dnaFromName(s.id, s.kind, seed) }));
  const taken = new Map<SystemKind, (typeof list)[number]>();
  const free = new Set(list);
  const give = (system: SystemKind, x: (typeof list)[number]) => {
    taken.set(system, x);
    free.delete(x);
  };
  const named: Array<[BodyStemKind, SystemKind]> = [
    ["bass", "mantle"],
    ["drums", "plates"],
    ["vocals", "heart"],
    ["music", "limbs"],
  ];
  for (const [kind, system] of named) {
    const x = list.find((e) => e.s.kind === kind && free.has(e));
    if (x) give(system, x);
  }
  const wants: Array<[SystemKind, (d: Dna) => number]> = [
    ["mantle", (d) => d.low * 1.5 + d.sustain - d.bright],
    ["plates", (d) => d.busy * 1.5 + d.noise - d.sustain],
    ["limbs", (d) => d.sustain + (1 - d.noise) * 0.4],
    ["heart", (d) => (d.pitch >= 0 ? 0.5 + d.pitch : 0) - d.low],
  ];
  for (const [system, score] of wants) {
    if (taken.has(system) || !free.size) continue;
    give(system, [...free].sort((a, b) => score(b.dna) - score(a.dna) || a.dna.seed - b.dna.seed)[0]!);
  }
  let next = 4;
  for (const x of [...free]) {
    while (next < ORDER.length && taken.has(ORDER[next]!)) next++;
    if (next >= ORDER.length) break;
    give(ORDER[next]!, x);
  }
  return ORDER.filter((o) => taken.has(o)).map((system) => ({ stem: taken.get(system)!.s.id, system, dna: taken.get(system)!.dna }));
}

const mean = (a: number[], d: number) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : d);

export function grow(stems: GrowStem[], song: SongDna, fallbackSeed = 1): Genome {
  const organs = assign(stems, fallbackSeed);
  // The animal is seeded by what the files contain, never by their order.
  const seed = organs.length ? organs.map((o) => o.dna.seed >>> 0).sort((a, b) => a - b).reduce((h, x) => Math.imul(h ^ x, 0x01000193) >>> 0, 0x811c9dc5) : fallbackSeed;
  const by = (system: SystemKind) => organs.find((o) => o.system === system)?.dna;
  const dnas = organs.map((o) => o.dna);
  const bright = mean(dnas.map((d) => d.bright), 0.4);
  const noise = mean(dnas.map((d) => d.noise), 0.3);
  const sustain = mean(dnas.map((d) => d.sustain), 0.5);
  const busy = mean(dnas.map((d) => d.busy), 0.4);
  const low = mean(dnas.map((d) => d.low), 0.3);
  const tempo = clamp(((song.tempoBpm || 120) - 70) / 100);
  const key = parseKey(song.key);
  const r = (n: number) => hash(n, 11, seed);

  // Each plan has a kind of song it likes; the content's own luck does the rest.
  // (The ranges are where real stems fall, so every trait can tip the choice.)
  const n = (v: number, lo: number, hi: number) => clamp((v - lo) / (hi - lo));
  const likes: Record<PlanKind, number> = {
    medusa: n(sustain, 0.55, 0.95) * 0.3 + (1 - n(busy, 0.2, 0.6)) * 0.3,
    lantern: (1 - n(noise, 0.05, 0.4)) * 0.35 + (1 - Math.abs(tempo - 0.45) * 2) * 0.25,
    chain: (1 - n(tempo, 0.15, 0.7)) * 0.35 + n(low, 0.3, 0.6) * 0.25,
    wing: n(bright, 0.18, 0.45) * 0.4 + n(tempo, 0.4, 0.9) * 0.2,
    star: n(busy, 0.3, 0.65) * 0.3 + n(noise, 0.15, 0.55) * 0.3,
    coil: (key?.minor ? 0.3 : 0.1) + (1 - n(bright, 0.1, 0.4)) * 0.3,
  };
  const plan = [...PLANS].sort((a, b) => likes[b] + r(PLANS.indexOf(b)) * 0.8 - likes[a] - r(PLANS.indexOf(a)) * 0.8)[0]!;

  // Pigment from the key: fifths walk round the palettes, so neighbouring keys differ.
  const fifth = key ? (key.root * 7) % 12 : Math.floor(r(20) * 12);
  const palette = PALETTES[(fifth + (key?.minor ? 3 : 0) + Math.floor(r(21) * 2) * 4) % PALETTES.length]!;

  const mantle = by("mantle");
  const drums = by("plates");
  const voice = by("heart");
  const music = by("limbs");
  const gait = drums?.gait ?? Array.from({ length: 16 }, (_, i) => (i % 4 === 0 ? 1 : 0.2));
  const perBar = gait.filter((v) => v > 0.2).length;
  const symmetry = clamp(Math.round(4 + (perBar || 4) / 3 + r(30) * 2), 4, 9);

  const pick = <T>(likes: Array<[T, number]>, salt: number): T => [...likes].map(([k, v], i) => [k, v + hash(i, salt, seed) * 0.6] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const plates = {
    kind: pick<PlateKind>(
      [
        ["comb", 0.1 + n(drums?.bright ?? 0.3, 0.12, 0.5) * 0.6],
        ["scale", n(drums?.low ?? 0.6, 0.6, 1) * 0.5],
        ["spine", n(drums?.noise ?? 0.5, 0.4, 0.75) * 0.7],
        ["bead", (1 - n(drums?.busy ?? 0.4, 0.25, 0.65)) * 0.5],
      ],
      31,
    ),
    rows: clamp(plan === "wing" ? symmetry + 1 : symmetry + Math.floor(r(32) * 3), 4, 10),
    along: clamp(Math.round(8 + (drums?.busy ?? 0.4) * 22), 8, 30),
    gait,
  };
  const heart = {
    kind: pick<HeartKind>(
      [
        ["ribbons", n(voice?.sustain ?? 0.6, 0.4, 0.9) * 0.5],
        ["lure", n(voice?.pitch ?? 0.5, 0.4, 0.65) * 0.5],
        ["lattice", n(voice?.bright ?? 0.4, 0.35, 0.6) * 0.5],
        ["cluster", n(voice?.busy ?? 0.3, 0.1, 0.65) * 0.5],
      ],
      33,
    ),
  };
  const limbKind = pick<LimbKind>(
    [
      ["tentacle", 0.1 + n(music?.sustain ?? 0.7, 0.6, 1) * 0.25],
      ["ribbon", (1 - n(music?.noise ?? 0.2, 0, 0.5)) * 0.35],
      ["branch", 0.1 + n(music?.noise ?? 0.2, 0, 0.6) * 0.6],
      ["feeler", n(music?.busy ?? 0.3, 0.25, 0.65) * 0.55],
    ],
    34,
  );
  const dense = music?.busy ?? 0.4;
  const limbs = {
    kind: limbKind,
    count: Math.round({ tentacle: 22 + dense * 40, ribbon: 6 + dense * 8, branch: 7 + dense * 7, feeler: 12 + dense * 16 }[limbKind]),
    length: 0.75 + (music?.sustain ?? 0.5) * 0.75 + r(35) * 0.3,
    curl: 0.3 + (music?.pitch !== undefined && music.pitch >= 0 ? music.pitch : r(36)) * 0.7,
    thick: 0.7 + (music?.low ?? 0.3) * 0.9,
  };
  return {
    seed,
    plan,
    symmetry,
    palette,
    organs,
    width: 0.86 + (mantle?.low ?? low) * 0.3 + (r(40) - 0.5) * 0.16,
    height: 0.86 + (1 - (mantle?.busy ?? busy)) * 0.24 + (r(41) - 0.5) * 0.2,
    ruffle: clamp((mantle?.bright ?? bright) * 0.6 + r(42) * 0.6),
    rough: clamp((mantle?.noise ?? noise) * 1.2 + noise * 0.3),
    ribs: clamp(Math.round(symmetry * (1 + Math.floor(r(43) * 2))), 4, 16),
    segments: clamp(Math.round(4 + (mantle?.busy ?? busy) * 4 + r(44)), 4, 8),
    plates,
    heart,
    limbs,
    period: (song.tempoBpm || 120) > 140 ? 2 : sustain > 0.6 ? 2 : 1,
  };
}

const PLAN_WORDS: Record<PlanKind, string> = { medusa: "bell", lantern: "lantern", chain: "chain of bells", wing: "winged swimmer", star: "many-armed star", coil: "coiled shell" };
const SYSTEM_WORDS: Record<SystemKind, (g: Genome) => string> = {
  mantle: () => "its body",
  plates: (g) => ({ comb: "its comb rows", scale: "its scales", spine: "its spines", bead: "its beads of light" })[g.plates.kind],
  heart: (g) => ({ ribbons: "its folded heart", lure: "its lure", lattice: "its glass heart", cluster: "its cluster of sacs" })[g.heart.kind],
  limbs: (g) => ({ tentacle: "its tentacles", ribbon: "its long veils", branch: "its branching arms", feeler: "its jointed feelers" })[g.limbs.kind],
  frills: () => "its frills",
  crown: () => "its crown",
  halo: () => "the small ones around it",
  lace: () => "its lace",
};

/** What a stem is on this animal, in words: "its scales". */
export const organWords = (g: Genome, stem: string): string => {
  const o = g.organs.find((x) => x.stem === stem);
  return o ? SYSTEM_WORDS[o.system](g) : "part of it";
};

export const describeGenome = (g: Genome): string => `A ${PLAN_WORDS[g.plan]}, ${g.symmetry}-fold, in ${g.palette.name}`;
