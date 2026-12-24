/** What the print is doing at a moment. Pure: no clock, no randomness. */
import { hash, smoothstep } from "@/blocks/looks/common/rand";
import { LEVEL_HZ, type ClipLine, type ClipSection, type ClipSpec } from "./types";

export const WIPE_SEC = 0.8;
/** How long a kick takes to snap back. */
export const SNAP_SEC = 0.11;

export function levelAt(data: ArrayLike<number>, t: number): number {
  if (!data.length) return 0;
  const x = Math.max(0, Math.min(data.length - 1, t * LEVEL_HZ));
  const i = Math.floor(x);
  const next = Math.min(data.length - 1, i + 1);
  return data[i]! + (data[next]! - data[i]!) * (x - i);
}

/** The index of the last kick at or before t (-1 = none). */
export function lastKick(kicks: ClipSpec["kicks"], t: number): number {
  let lo = 0;
  let hi = kicks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (kicks[mid]!.at <= t + 1e-6) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** How far out of register each plate is, in 1/1000 of the frame's short side. */
export function slipAt(spec: ClipSpec, t: number): [number, number][] {
  const k = lastKick(spec.kicks, t);
  const kick = k < 0 ? null : spec.kicks[k]!;
  const age = kick ? t - kick.at : 99;
  const push = kick ? kick.amt * Math.exp(-age / SNAP_SEC) : 0;
  return spec.plates.map((_, i) => {
    // the first plate is the key: it moves least
    const reach = (i === 0 ? 6 : 20 + i * 3) * push;
    const a = hash(Math.max(0, k), i, spec.press.seed) * Math.PI * 2;
    const rest: [number, number] = i === 0 ? [0, 0] : [(hash(i, 1, spec.press.seed) - 0.5) * 3, (hash(i, 2, spec.press.seed) - 0.5) * 3];
    return [rest[0] + Math.cos(a) * reach, rest[1] + Math.sin(a) * reach];
  });
}

/** Rings sent out by the last hits: age in seconds and strength. */
export function ripplesAt(spec: ClipSpec, t: number): [number, number][] {
  const k = lastKick(spec.kicks, t);
  return [0, 1, 2].map((back) => {
    const x = spec.kicks[k - back];
    if (!x) return [0, 0];
    const age = t - x.at;
    return [age, x.amt * Math.max(0, 1 - age / 0.9)];
  });
}

export const sectionIndex = (sections: readonly ClipSection[], t: number): number => {
  let i = 0;
  while (i + 1 < sections.length && sections[i + 1]!.from <= t + 1e-6) i++;
  return i;
};

export interface Ground {
  /** The leading plate now, and the one being wiped away. */
  plate: number;
  under: number;
  /** 0..1: how far the squeegee has come. 1 = all there. */
  wipe: number;
}

/** A new song coming in is squeegeed across in its ink. */
export function groundAt(spec: ClipSpec, t: number): Ground {
  const i = sectionIndex(spec.sections, t);
  // the change that is under way: the last one at which the leader differed
  let at = i;
  while (at > 0 && spec.sections[at - 1]!.plate === spec.sections[at]!.plate) at--;
  const plate = spec.sections[i]?.plate ?? 0;
  if (at === 0) return { plate, under: plate, wipe: 1 };
  const wipe = Math.min(1, (t - spec.sections[at]!.from) / WIPE_SEC);
  return { plate, under: spec.sections[at - 1]!.plate, wipe: wipe * wipe * (3 - 2 * wipe) };
}

/** 0..1: how much of a chorus this is, easing in over a third of a second. */
export function liftAt(spec: ClipSpec, t: number): number {
  const i = sectionIndex(spec.sections, t);
  const now = spec.sections[i]?.lift ? 1 : 0;
  const before = i > 0 ? (spec.sections[i - 1]!.lift ? 1 : 0) : now;
  return before + (now - before) * smoothstep(0, 0.35, t - (spec.sections[i]?.from ?? 0));
}

/** The bar being played, fractional, counted from the first of spec.bars. */
export function barAt(spec: ClipSpec, t: number): number {
  const b = spec.bars;
  if (b.length < 2) return t / 2;
  let i = 0;
  while (i < b.length - 2 && b[i + 1]! <= t) i++;
  return i + (t - b[i]!) / Math.max(1e-6, b[i + 1]! - b[i]!);
}

export const LINE_HOLD = 1.4;

/** The line on the poster: the one being sung, held a moment after. */
export function lineAt(lines: readonly ClipLine[], t: number): ClipLine | null {
  let found: ClipLine | null = null;
  for (const l of lines) {
    if (l.at - 0.05 > t) break;
    found = l;
  }
  return found && t < found.end + LINE_HOLD ? found : null;
}

export const NAME_SEC = 2.4;

/** A song's name, announced as it comes in. Null when nothing is being said. */
export function announceAt(spec: ClipSpec, t: number): { name: string; plate: number; age: number; first: boolean } | null {
  const i = sectionIndex(spec.sections, t);
  let at = i;
  while (at > 0 && spec.sections[at - 1]!.plate === spec.sections[at]!.plate) at--;
  const s = spec.sections[at];
  if (!s?.song) return null;
  const age = t - Math.max(0, s.from);
  return age < NAME_SEC ? { name: s.song, plate: s.plate, age, first: at === 0 } : null;
}
