/**
 * How dense each song's ink is at a point of the sheet. Pure. The sheet is 1
 * wide and SHEET tall. `laneValue` is the song at a moment; each layout is a
 * different way of bending time across paper.
 */
import { clamp, hash, noise1, sample, seedOf, smoothstep, stream } from "../common/rand";
import type { PressBlock, PressGroup, PressLaneKind, PressPrint } from "./types";

export const SHEET = 1.2;
const TAU = Math.PI * 2;
const ORDER: PressLaneKind[] = ["bass", "drums", "music", "vocals"];

export interface Voice {
  /** Lanes present, inner to outer. */
  lanes: PressLaneKind[];
  value(lane: number, t: number): number;
}

/** A group's lanes as functions of print time, after blocks. Silence stays silent. */
export function voiceOf(print: PressPrint, gi: number): Voice {
  const g = print.groups[gi] as PressGroup;
  const lanes = ORDER.filter((k) => g.lanes.some((l) => l.kind === k));
  const data = lanes.map((k) => g.lanes.find((l) => l.kind === k)!.energy);
  const scale = data.map((a) => {
    const s = Array.from(a).sort((x, y) => x - y);
    return Math.max(0.2, s[Math.floor(s.length * 0.97)] ?? 1);
  });
  const blocks: PressBlock[][] = lanes.map((k) => (print.blocks ?? []).filter((b) => b.group === gi && b.lane === k));
  const arranged = (print.blocks?.length ?? 0) > 0;
  return {
    lanes,
    value(li, t) {
      const a = data[li];
      if (!a) return 0;
      let at = t;
      if (arranged) {
        const b = blocks[li]!.find((x) => t >= x.from && t < x.to);
        if (!b) return 0;
        at = b.src + (t - b.from);
        at -= Math.floor(at);
      }
      // gamma opens the gap between quiet and loud, so verses and choruses differ
      const v = clamp(sample(a, at * (a.length - 1)) / scale[li]!);
      return v < 0.07 ? 0 : Math.pow(v, 1.5);
    },
  };
}

export type Field = (x: number, y: number) => number;

/** A lane band: `m` is 0..1 across it. Width and weight both carry loudness. */
function inBand(v: number, m: number, soft: number): number {
  if (v <= 0) return 0;
  const half = 0.08 + 0.92 * v;
  const d = Math.abs(m - 0.5) * 2;
  const edge = 1 - smoothstep(half - soft, half + soft, d);
  return edge * (0.2 + 0.8 * Math.pow(v, 0.7)) * (1 - 0.45 * Math.pow(Math.min(1, d / half), 2));
}

/** The song as a bloom: angle is time, rings are stems (inner to outer). */
function ringAt(voice: Voice, turns: number, r: number, inner: number, soft: number): number {
  const n = voice.lanes.length;
  if (!n || r < inner || r >= 1) return 0;
  const k = ((r - inner) / (1 - inner)) * n;
  const li = Math.floor(k);
  const t = turns - Math.floor(turns);
  return inBand(voice.value(li, t), k - li, soft);
}

/** The fields of a print, one per group. */
export function fieldsOf(print: PressPrint, soft = 0.06): Field[] {
  const rnd = stream(seedOf(print.id, print.seed));
  const r = [rnd(), rnd(), rnd(), rnd(), rnd(), rnd()];
  const cy = SHEET * 0.47;
  const R = 0.43;
  const n = print.groups.length;
  return print.groups.map((_, gi): Field => {
    const voice = voiceOf(print, gi);
    const second = gi % 2 === 1;
    const rot = print.angle + gi * (0.6 + r[0]!);
    const disc = (cx: number, dy: number, rad: number, turn: number, petals = 0, depth = 0, inner = 0.1): Field => (x, y) => {
      const px = x - cx;
      const py = y - dy;
      const th = Math.atan2(py, px);
      let d = Math.hypot(px, py) / rad;
      if (petals) d /= 1 - depth + depth * Math.pow(Math.abs(Math.cos(((th + turn) * petals) / 2)), 0.6);
      return ringAt(voice, (th + turn) / TAU + 0.25, d, inner, soft);
    };
    switch (print.layout) {
      case "round": {
        const off = (0.07 + 0.08 * r[1]!) * (n === 1 ? 0 : 1);
        const a = print.angle;
        const s = gi - (n - 1) / 2;
        return disc(0.5 + Math.cos(a) * off * s * 2, cy + Math.sin(a) * off * s * 2, R - off * 0.55, rot);
      }
      case "split": {
        const a = print.angle * 0.5 - 0.3 + r[1]! * 0.6;
        const whole = disc(0.5, cy, R, rot);
        return (x, y) => {
          const side = (x - 0.5) * Math.cos(a) + (y - cy) * Math.sin(a);
          return (second ? side > -0.02 : side < 0.02) ? whole(x, y) : 0;
        };
      }
      case "petals": {
        const petals = 3 + Math.floor(r[2]! * 6);
        return disc(0.5, cy, R * (second ? 0.76 : 1.05), print.angle + (second ? Math.PI / petals : 0), petals, 0.46 + 0.14 * r[3]!, 0.08);
      }
      case "bands": {
        const slope = Math.sin(print.angle) * 0.22;
        const lanes = voice.lanes.length;
        const h = SHEET * (n > 1 ? 0.58 : 0.8);
        const y0 = SHEET * 0.07 + (n > 1 ? (gi / (n - 1)) * SHEET * 0.23 : 0);
        return (x, y) => {
          const yy = y - (x - 0.5) * slope;
          const k = ((yy - y0) / h) * lanes;
          const li = lanes - 1 - Math.floor(k);
          if (k < 0 || k >= lanes || x < 0.08 || x > 0.92) return 0;
          const t = (x - 0.08) / 0.84;
          return inBand(voice.value(li, second ? 1 - t : t), k - Math.floor(k), soft);
        };
      }
      case "nested":
        return second ? disc(0.5 + (r[1]! - 0.5) * 0.08, cy + (r[2]! - 0.5) * 0.08, R * 0.66, rot) : disc(0.5, cy, R * 1.03, rot, 0, 0, 0.54);
      case "scattered": {
        if (second) return disc(0.5, cy, R, rot, 3 + Math.floor(r[4]! * 3), 0.4);
        const spots = [
          [0.27, 0.24, 0.19],
          [0.53, 0.55, 0.25],
          [0.74, 0.8, 0.17],
        ].map(([x, y, s], i) => disc(x! + (r[i]! - 0.5) * 0.14, y! * SHEET + (r[i + 3]! - 0.5) * 0.1, s!, rot + i * 2.1));
        return (x, y) => Math.max(spots[0]!(x, y), spots[1]!(x, y), spots[2]!(x, y));
      }
      case "weave": {
        // warp is one song, weft the other; where they cross, a third colour
        const lanes = voice.lanes.length;
        const vertical = !second;
        const tilt = Math.sin(print.angle) * 0.14;
        const rep = 2;
        return (x, y) => {
          const u = vertical ? x - (y - cy) * tilt : y / SHEET - (x - 0.5) * tilt;
          const w = vertical ? y / SHEET : x;
          if (u < 0.09 || u >= 0.91 || w < 0.07 || w > 0.93) return 0;
          const k = ((u - 0.09) / 0.82) * lanes * rep + (gi > 1 ? 0.5 : 0);
          const li = Math.floor(k) % lanes;
          const t = (w - 0.07) / 0.86;
          return inBand(voice.value(li, t), k - Math.floor(k), soft * 1.5);
        };
      }
      case "spiral": {
        // one groove cut from the middle out; the second song winds the other way
        const turns = 3 + Math.floor(r[1]! * 2) + (second ? -1 : 0);
        const dir = second ? -1 : 1;
        const lanes = voice.lanes.length;
        const inner = 0.07;
        return (x, y) => {
          const px = x - 0.5 - (second ? (r[2]! - 0.5) * 0.09 : 0);
          const py = y - cy - (second ? (r[3]! - 0.5) * 0.14 : 0);
          const d = Math.hypot(px, py) / (R * (second ? 0.86 : 1.1));
          if (d < inner || d > 1) return 0;
          const a = ((Math.atan2(py, px) * dir + print.angle) / TAU + 1) % 1;
          const k = ((d - inner) / (1 - inner)) * turns - a;
          if (k < 0 || k >= turns - 0.02) return 0;
          const turn = Math.floor(k);
          const t = (turn + a) / turns;
          const m = k - turn;
          if (m > 0.86) return 0;
          const li = Math.floor((m / 0.86) * lanes);
          return inBand(voice.value(li, t), (m / 0.86) * lanes - li, soft * 2);
        };
      }
      case "rays": {
        // a seed head: angle is time, each stem stacks outward on the one below
        const spokes = 44 + Math.floor(r[1]! * 24);
        const lanes = voice.lanes.length;
        const core = second ? 0.05 : 0.1;
        return (x, y) => {
          const px = x - 0.5;
          const py = y - cy;
          const d = Math.hypot(px, py) / (R * 1.14);
          if (d < core) return 0;
          const a = ((Math.atan2(py, px) + rot) / TAU + 2) % 1;
          const s = a * spokes + (second ? 0.5 : 0);
          const spoke = Math.floor(s);
          const t = (spoke + 0.5) / spokes;
          const across = Math.abs(s - spoke - 0.5) * 2;
          let at = core;
          for (let li = 0; li < lanes; li++) {
            const v = voice.value(li, t);
            const len = v * ((1 - core) / lanes) * (second ? 0.95 : 1.25);
            if (d < at + len) {
              const along = (d - at) / len;
              return across < 0.4 + 0.6 * along * v ? 0.25 + 0.75 * v * (1 - along * 0.3) : 0;
            }
            at += len + (v > 0 ? 0.012 : 0);
          }
          return 0;
        };
      }
      case "mirror": {
        // mountains and their reflection: one song stands, the other hangs below
        const lanes = voice.lanes.length;
        const line = cy + SHEET * (r[1]! - 0.5) * 0.08 + SHEET * 0.02;
        const up = !second;
        return (x, y) => {
          if (x < 0.07 || x > 0.93) return 0;
          const t = (x - 0.07) / 0.86;
          let d = (up ? line - y : y - line) + SHEET * 0.07;
          d += Math.sin(print.angle) * (x - 0.5) * 0.08;
          if (d < 0) return 0;
          let at = 0;
          for (let li = 0; li < lanes; li++) {
            const v = voice.value(li, t);
            const len = v * ((SHEET * 0.45) / lanes);
            if (d < at + len) return 0.3 + 0.7 * v * (1 - ((d - at) / len) * 0.55);
            at += len + SHEET * 0.012;
          }
          return 0;
        };
      }
    }
  });
}

/** A print from a seed: which layout and which way round. */
export function layoutFor(seed: number): { layout: PressPrint["layout"]; angle: number } {
  const all: PressPrint["layout"][] = ["round", "split", "petals", "bands", "nested", "scattered", "weave", "spiral", "rays", "mirror"];
  return { layout: all[Math.floor(hash(seed, 1) * all.length)]!, angle: noise1(seed * 0.73, 3) * TAU };
}
