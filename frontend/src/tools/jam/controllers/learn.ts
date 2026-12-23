/**
 * Learn: watches what a control sends for a moment and says what it is. Knobs
 * that send a position are absolute; encoders that send "one more, one more"
 * are relative; a pad or button tapped toggles and held holds.
 */
import { messageKey, type Msg } from "./midi";

export type Mode = "absolute" | "relative" | "toggle" | "hold";

export interface Learned {
  message: string;
  mode: Mode;
}

/** How long a knob is watched after its first message. */
export const WATCH_MS = 450;
/** A button down longer than this was meant as a hold. */
export const HOLD_MS = 450;

const RELATIVE = (v: number) => (v >= 1 && v <= 8) || v >= 120 || (v >= 56 && v <= 72);

export interface LearnOptions {
  /** The control only makes sense while held (freeze, the body's hands). */
  momentary?: boolean;
}

export class Learner {
  private first: Msg | null = null;
  private since = 0;
  private values: number[] = [];
  /** Controller numbers seen on the first message's channel. */
  private seen = new Set<number>();
  private releasedAt: number | null = null;

  constructor(private readonly opts: LearnOptions = {}) {}

  get started(): boolean {
    return this.first !== null;
  }

  push(m: Msg, now: number): void {
    if (!this.first) {
      // a release left over from the touch before is not a control
      if (m.kind === "note" && m.value === 0) return;
      this.first = m;
      this.since = now;
    }
    const f = this.first;
    if (m.ch !== f.ch || m.kind !== f.kind) return;
    if (m.kind === "cc") {
      this.seen.add(m.num);
      if (m.num === f.num) this.values.push(m.value);
    } else if (m.num === f.num) {
      this.values.push(m.value);
      if (m.kind === "note" && m.value === 0) this.releasedAt = now;
    }
  }

  /** null = not sure yet: ask again later. */
  result(now: number): Learned | null {
    const f = this.first;
    if (!f) return null;
    const held = now - this.since;
    const button = (released: boolean): Learned | null => {
      if (this.opts.momentary) return { message: messageKey(f), mode: "hold" };
      if (released) return { message: messageKey(f), mode: "toggle" };
      return held >= HOLD_MS ? { message: messageKey(f), mode: "hold" } : null;
    };
    if (f.kind === "rt") return { message: messageKey(f, 0), mode: "toggle" };
    if (f.kind === "note") return button(this.releasedAt !== null);
    if (f.kind === "bend") return held >= WATCH_MS ? { message: messageKey(f), mode: "absolute" } : null;

    // controllers: 0..31 with their other half 32..63 is one fine knob
    const msb = f.num < 32 ? f.num : f.num < 64 ? f.num - 32 : -1;
    if (msb >= 0 && this.seen.has(msb) && this.seen.has(msb + 32)) return held >= WATCH_MS ? { message: `cc14:${msb}:${f.ch}`, mode: "absolute" } : null;
    const v = this.values;
    if (v.every((x) => x === 0 || x === 127) && !(v.length >= 3 && v.some((x, i) => i > 0 && x === v[i - 1]))) {
      // a button: 127 then 0, or only ever 127
      const released = v.includes(0) && v.includes(127);
      if (released) return button(held < HOLD_MS);
      if (v.length === 1 && v[0] === 127 && held >= HOLD_MS) return { message: messageKey(f), mode: this.opts.momentary ? "hold" : "toggle" };
    }
    // an encoder repeats itself; a position is only sent when it changes
    const repeats = v.some((x, i) => i > 0 && x === v[i - 1]);
    if (repeats && v.every(RELATIVE)) return { message: messageKey(f), mode: "relative" };
    if (held < WATCH_MS) return null;
    // one noisy step is not a hand
    if (v.length < 2 || Math.max(...v) - Math.min(...v) < 3) return null;
    return { message: messageKey(f), mode: "absolute" };
  }

  /** Nothing usable came of it (a knob that only trembled): start again. */
  stale(now: number): boolean {
    return this.first !== null && now - this.since > 3000;
  }
}

/** An encoder's step: two's complement, or counted from 64. */
export function relativeDelta(value: number): number {
  if (value >= 33 && value <= 95) return value - 64;
  return value < 64 ? value : value - 128;
}
