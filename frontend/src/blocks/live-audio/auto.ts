/**
 * What is done to a lane from outside its own strip, so her own levels are never
 * written over: an automatic gain and low cut (Jam's blend), an in/out gate,
 * the deck it has been moved to with how far along it reads, and a fitted copy
 * of its sound to change to. All set by ordinary logged controls ("auto.db",
 * "auto.low", "in", "to", "shift", "fit"), so a render follows them.
 */
import { Biquad } from "../dsp/lib/filters";
import { Ramp } from "../dsp/lib/math";
import type { Clip } from "./sources";
import type { StereoBlock } from "./types";

/** The automatic gain and filter move at this pace, whatever glide was asked. */
export const AUTO_SEC = 0.06;
/** Below about this the low cut takes things out. */
const LOW_HZ = 220;
/** A clip whose id ends in this and a number is a copy of the lane's sound made at a tempo and a tuning: heard while "fit" is that number (0 = the sound itself). */
export const FITTED = "#fit";
const COPY = /#fit(\d*)$/;
/** Which copy a clip belongs to: 0 = none. */
export const copyOf = (clipId: string): number => {
  const m = COPY.exec(clipId);
  return m ? Number(m[1] || 1) : 0;
};

/** Deck numbers on the wire: 1 = "a", 2 = "b", n = "s<n>". */
export const deckId = (n: number): string => (n === 1 ? "a" : n === 2 ? "b" : `s${Math.round(n)}`);
export const deckNumber = (id: string): number => (id === "a" ? 1 : id === "b" ? 2 : Number(id.slice(1)) || 1);

export class AutoLane {
  gain = new Ramp(1);
  low = new Ramp(0);
  gate = new Ramp(1);
  shift = 0;
  /** Frames left of a move's crossfade, and where it came from. */
  move = 0;
  fromSide = "";
  fromShift = 0;
  planSide = "";
  fit = 0;
  /** Let out for good: a lane that has left never plays again, so none of its sound is kept. */
  left = false;
  plain: Clip[] = [];
  copies = new Map<number, Clip[]>();
  /** Takes a plan's clips: the sound itself and its copies. */
  sort(clips: Clip[]): void {
    this.plain = [];
    this.copies = new Map();
    for (const c of clips) {
      const n = copyOf(c.id);
      if (!n) this.plain.push(c);
      else this.copies.set(n, [...(this.copies.get(n) ?? []), c]);
    }
  }

  private filters: [Biquad, Biquad] | null = null;

  constructor(private readonly sampleRate: number) {}

  clips(): Clip[] {
    return this.copies.get(this.fit) ?? this.plain;
  }

  /** Crossfades towards a high-passed copy by how far the low cut is in. */
  lowCut(io: StereoBlock, n: number): void {
    const from = this.low.value;
    const to = this.low.skip(n);
    if (from === 0 && to === 0) {
      this.filters?.forEach((f) => f.reset());
      return;
    }
    this.filters ??= [new Biquad().set("highpass", this.sampleRate, LOW_HZ), new Biquad().set("highpass", this.sampleRate, LOW_HZ)];
    const step = (to - from) / n;
    const [l, r] = this.filters;
    for (let i = 0; i < n; i++) {
      const k = from + step * (i + 1);
      const x = io.L[i]!;
      const y = io.R[i]!;
      io.L[i] = x + k * (l.tick(x) - x);
      io.R[i] = y + k * (r.tick(y) - y);
    }
  }
}
