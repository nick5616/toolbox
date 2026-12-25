/**
 * Who plays: the board's sliders say how much she wants of every song and every
 * track in it, and this keeps that sounding like a mix. Each kind of sound has
 * so many places (two voices, one drummer…). The most wanted get them, a track
 * that rests gives its place up until it plays again, and those who wait long
 * enough get a turn, so sliding something up is heard and nothing has to be
 * pulled down first.
 *
 * Asked every bar and at every touch. It remembers who is in and since when,
 * and that is all; what comes out goes to the mixer as ordinary recorded
 * controls, so a take plays back as it was heard.
 */
import { tonicOf } from "@/lib/keys";
import type { Pull } from "./types";

export type Kind = "voice" | "drums" | "bass" | "music";
export const KINDS: readonly Kind[] = ["voice", "drums", "bass", "music"];
/** How many of a kind may play at once; 0 = as many as she likes. "all" counts everything. */
export type Limits = Record<Kind | "all", number>;
export const LIMITS: Limits = { voice: 2, drums: 1, bass: 1, music: 2, all: 0 };
export const MOST = 6;

export const limitsOf = (given: Partial<Record<string, number | undefined>> | null | undefined): Limits =>
  Object.fromEntries(Object.entries(LIMITS).map(([k, v]) => [k, typeof given?.[k] === "number" ? Math.max(0, Math.min(16, Math.round(given[k]!))) : v])) as Limits;

export interface SlotStream {
  id: string;
  name: string;
  /** Where it really stands, 0..1: 0 when muted or closed by the crossfader. */
  fader: number;
}

export interface SlotStem {
  id: string;
  stream: string;
  name: string;
  role: string;
  /** Her slider for it, 0..1. */
  want: number;
  /** Its recording's loudness, dB (the engine levels tracks of a kind with each other). */
  loudness: number;
  /** Is it sounding this bar, and in the next one, 0..1? */
  now: number;
  soon: number;
  /** "D minor" as it plays here; "" = unknown. */
  key: string;
  /** Hers: it plays whatever the limits say. */
  held: boolean;
  /** Bars since she last moved its slider or its song's up (Infinity = not lately). */
  touched: number;
}

export interface SlotsInput {
  streams: readonly SlotStream[];
  stems: readonly SlotStem[];
  limits: Limits;
  /** The sliders are only volumes. */
  strict: boolean;
  /** The bar it is. */
  bar: number;
  /** She has just moved something: that is answered now, not at the next line. */
  hand: boolean;
}

/** Who has a place, and since which bar; for the others, since when they wait. */
export type Memory = Map<string, { on: boolean; since: number }>;

export interface Slots {
  pulls: Record<string, Pull>;
  /** Each stream's fader as it comes out, 0..1. */
  heard: Record<string, number>;
  /** How many of each kind play now. */
  playing: Record<Kind, number>;
  /** By stem: "on", "waits" (wanted, no place), "rests" (its recording is silent here). */
  state: Record<string, "on" | "waits" | "rests" | "off">;
}

/** How far a fader is from silence, in dB (its curve: half way is -12). */
export const faderDb = (v: number): number => (v <= 0 ? -60 : Math.max(-60, 40 * Math.log10(v)));
export const faderAt = (db: number): number => (db <= -60 ? 0 : Math.min(1, Math.pow(10, db / 40)));

/** Keys more than two steps apart on the circle of fifths fight. */
export function clashes(a: string, b: string): boolean {
  const at = (k: string): number | null => {
    const p = tonicOf(k);
    return p === null ? null : (p * 7) % 12;
  };
  const x = at(a);
  const y = at(b);
  if (x === null || y === null) return false;
  const d = Math.abs(x - y);
  return Math.min(d, 12 - d) > 2;
}

/** What a stem is; a song that isn't split is everything at once and takes a place of each. */
export function kindsOf(role: string, alone: boolean): readonly Kind[] {
  if (/vocal|voice/.test(role)) return ["voice"];
  if (role === "bass") return ["bass"];
  if (role === "drums" || role === "percussion") return ["drums"];
  return alone ? KINDS : ["music"];
}

/** Drums and basses only change by themselves on these lines, so a groove lasts; the rest on any bar. */
const LINE = 8;
/** How long one of a kind has its place to itself before those who wait gain on it, bars: they don't all change at once. */
const STAY: Record<Kind, number> = { voice: 8, music: 16, drums: 32, bass: 32 };
/** How loud each kind is made, LUFS; only ever turned down to it. */
const LEVEL: Record<Kind, number> = { voice: -13.5, drums: -13.5, bass: -15.5, music: -16 };
const SAID: Record<Kind, [string, string]> = { voice: ["voice", "voices"], drums: ["drum track", "drum tracks"], bass: ["bass", "basses"], music: ["music track", "music tracks"] };
const WANTED = 0.03;

export function allot(input: SlotsInput, memory: Memory): Slots {
  const heard: Record<string, number> = Object.fromEntries(input.streams.map((s) => [s.id, s.fader]));
  const pulls: Record<string, Pull> = {};
  const playing: Record<Kind, number> = { voice: 0, drums: 0, bass: 0, music: 0 };
  const state: Slots["state"] = {};
  const streams = new Map(input.streams.map((s) => [s.id, s]));
  const count = new Map<string, number>();
  for (const s of input.stems) count.set(s.stream, (count.get(s.stream) ?? 0) + 1);
  const all = input.stems.map((s) => ({ s, kinds: kindsOf(s.role, count.get(s.stream) === 1), want: (streams.get(s.stream)?.fader ?? 0) * s.want }));

  for (const id of [...memory.keys()]) if (!all.some((x) => x.s.id === id)) memory.delete(id);
  if (input.strict) {
    for (const x of all) {
      state[x.s.id] = x.want < WANTED ? "off" : x.s.now > 0 ? "on" : "rests";
      if (state[x.s.id] === "on") for (const k of x.kinds) playing[k]++;
    }
    return { pulls, heard, playing, state };
  }

  // what is there already says which key and which band the rest should suit
  const was = (id: string) => memory.get(id)?.on ?? false;
  const band = all.filter((x) => was(x.s.id) && x.kinds.includes("music") && x.want >= WANTED).sort((a, b) => b.want - a.want)[0];
  const score = (x: (typeof all)[number]): number => {
    const m = memory.get(x.s.id);
    const bars = m ? input.bar - m.since : 0;
    let v = x.want;
    // what she just reached for comes first, and wears off
    if (x.s.touched < 16) v += 0.6 * (1 - x.s.touched / 16);
    if (m?.on) v += 0.25 - Math.min(0.45, Math.max(0, bars - Math.max(...x.kinds.map((k) => STAY[k]))) * 0.02);
    else if (m) v += Math.min(0.4, bars * 0.015) * Math.min(1, x.want * 2);
    if (band && band !== x && !x.kinds.includes("drums")) {
      if (clashes(band.s.key, x.s.key)) v -= 0.25;
      if (band.s.stream === x.s.stream) v += 0.08;
    }
    return v;
  };

  const free: Limits = { ...input.limits };
  const room = (kinds: readonly Kind[]) => (input.limits.all === 0 || free.all > 0) && kinds.every((k) => input.limits[k] === 0 || free[k] > 0);
  const take = (x: (typeof all)[number]) => {
    for (const k of x.kinds) free[k]--;
    free.all--;
  };
  const asks = all.filter((x) => {
    if (x.want < WANTED) state[x.s.id] = "off";
    // a rest gives the place up; it is back as soon as it plays again
    else if (x.s.now <= 0.02 && x.s.soon <= 0.02 && !x.s.held) state[x.s.id] = "rests";
    else return true;
    return false;
  });
  const on = new Set<string>();
  const seat = (list: typeof asks) => {
    for (const x of list) {
      if (on.has(x.s.id) || !(x.s.held || room(x.kinds))) continue;
      on.add(x.s.id);
      take(x);
    }
  };
  const ranked = asks.map((x) => ({ x, v: score(x) + (x.s.held ? 10 : 0) })).sort((a, b) => b.v - a.v || (a.x.s.id < b.x.s.id ? -1 : 1)).map((y) => y.x);
  seat(ranked.filter((x) => x.s.held));
  // between lines a groove stays as it is: nobody is thrown out of it but by her
  const asked = (k: Kind) => ranked.some((y) => !was(y.s.id) && y.s.touched <= 8 && y.kinds.includes(k));
  if (!input.hand && input.bar % LINE !== 0) seat(ranked.filter((x) => was(x.s.id) && x.kinds.some((k) => (k === "drums" || k === "bass") && !asked(k))));
  seat(ranked);

  const inIt = all.filter((x) => on.has(x.s.id));
  for (const x of inIt) for (const k of x.kinds) playing[k]++;
  // level with each other, the most wanted of a kind in front, and no louder for being many
  const crowd = Math.max(0, 10 * Math.log10(Math.max(1, inIt.length) / 6)) * 0.7;
  for (const x of all) {
    const id = x.s.id;
    const m = memory.get(id);
    const now = on.has(id);
    if (!m || m.on !== now) memory.set(id, { on: now, since: input.bar });
    if (now) {
      state[id] = "on";
      if (x.s.held) continue;
      const kind = x.kinds[0]!;
      const front = inIt.filter((y) => y.kinds.includes(kind)).sort((a, b) => b.want - a.want || (a.s.id < b.s.id ? -1 : 1))[0];
      const level = x.kinds.length > 1 ? -10.5 : LEVEL[kind];
      const even = Math.max(-9, Math.min(0, level - x.s.loudness));
      const behind = front && front !== x ? (kind === "music" ? -2.5 : -1.5) : 0;
      const db = even + behind - crowd;
      if (db < -0.3) pulls[id] = { db, low: kind === "bass" || kind === "drums" ? (front && front !== x ? 0.6 : 0) : 0, why: behind ? `sits behind ${front!.s.name} · ${streams.get(front!.s.stream)!.name}` : "level with the rest" };
    } else {
      if (state[id] !== "off" && state[id] !== "rests") state[id] = "waits";
      const full = x.kinds.find((k) => input.limits[k] > 0 && free[k] <= 0);
      if (state[id] === "rests" && room(x.kinds)) continue; // nobody needs its place: it may come back by itself
      const why = state[id] === "waits" ? (full ? `waits its turn: ${input.limits[full]} ${SAID[full][input.limits[full] === 1 ? 0 : 1]} at once` : `waits its turn: ${input.limits.all} tracks at once`) : "";
      if (state[id] !== "off") pulls[id] = { db: -60, low: 0, why };
    }
  }

  const sum = new Map<string, { in: number; out: number }>();
  for (const x of all) {
    const t = sum.get(x.s.stream) ?? { in: 0, out: 0 };
    const own = faderAt(faderDb(x.s.want)) ** 2;
    t.in += own;
    t.out += state[x.s.id] === "rests" ? own : own * 10 ** ((pulls[x.s.id]?.db ?? 0) / 10);
    sum.set(x.s.stream, t);
  }
  for (const [id, t] of sum) heard[id] = (streams.get(id)?.fader ?? 0) * (t.in > 0 ? faderAt(10 * Math.log10(Math.max(1e-6, t.out / t.in))) : 1);
  return { pulls, heard, playing, state };
}
