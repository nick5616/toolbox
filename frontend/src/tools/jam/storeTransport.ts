/**
 * Where each side's playhead is. The mixer reports only the master's; a side
 * that has jumped or looped on its own is worked out from what the mixer said
 * it did, with the same arithmetic.
 *
 * Sides are kept against how far the master has travelled, not where it is: a
 * looping master goes back to the start while a side that has let go of its
 * loop carries on.
 */
export interface SideClock {
  /** side position − master's travel, outside a loop's wrapping. */
  offset: number;
  loopStart: number;
  loopLen: number;
}

/** By stream id; "master" is kept too, for a stream made later. */
export type SideClocks = Record<string, SideClock> & { a: SideClock; b: SideClock; master: SideClock };

const still = (): SideClock => ({ offset: 0, loopStart: 0, loopLen: 0 });
export const restClocks = (streams: readonly string[] = []): SideClocks => Object.fromEntries(["master", "a", "b", ...streams].map((id) => [id, still()])) as SideClocks;

/** The side's timeline position when the master has travelled `master`. */
export function sidePos(clock: SideClock, master: number): number {
  const p = master + clock.offset;
  const len = clock.loopLen;
  if (len <= 0) return p;
  // Either side of the loop: a looping master wraps back under a side that runs ahead of it.
  const into = (((p - clock.loopStart) % len) + len) % len;
  return clock.loopStart + (len - into < 1e-9 ? 0 : into);
}

/** Takes one logged jump or loop; `master` is how far the master had travelled. */
export function follow(clocks: SideClocks, target: string, control: string, value: number, master: number): SideClocks {
  if (control !== "jump" && control !== "loop") return clocks;
  const hit = target === "master" ? Object.keys(clocks) : target in clocks ? [target] : [];
  const out = { ...clocks };
  for (const side of hit) {
    const c = clocks[side]!;
    if (control === "jump") {
      out[side] = { offset: value - master, loopStart: c.loopLen > 0 ? value : c.loopStart, loopLen: c.loopLen };
    } else {
      const pos = sidePos(c, master);
      out[side] = { offset: pos - master, loopStart: c.loopLen === 0 ? pos : c.loopStart, loopLen: value > 0 ? value : 0 };
    }
  }
  return out;
}

/** How far the master has travelled, from the positions it has been seen at. */
export class Odometer {
  private last = 0;
  private gone = 0;
  private len = 0;

  /** The travel when the master is at `pos`, without moving on. */
  at(pos: number): number {
    let d = pos - this.last;
    // Backwards by more than a jitter, inside a loop, is a wrap.
    if (d < 0 && this.len > 0 && -d > Math.min(0.25, this.len) / 2) d = ((d % this.len) + this.len) % this.len;
    return this.gone + d;
  }

  see(pos: number): number {
    this.gone = this.at(pos);
    this.last = pos;
    return this.gone;
  }

  /** A change of the master's own playhead, seen at `pos` just before it. */
  apply(target: string, control: string, value: number, pos: number): number {
    const travelled = this.see(pos);
    if (target === "master" && control === "jump") this.last = value;
    if (target === "master" && control === "loop") this.len = Math.max(0, value);
    return travelled;
  }
}

/**
 * A take being played over: the mixer doesn't report what it replays, so the
 * board works it out from the same events, with the master's playhead beside
 * them. `at` is seconds since the pass began.
 */
export class Replay {
  private events: ReadonlyArray<{ sec: number; target: string; control: string; value: number }>;
  private next = 0;
  private at = 0;
  private pos = 0;
  private rate = 1;
  private loopStart = 0;
  private loopLen = 0;
  private gone = 0;

  constructor(events: ReadonlyArray<{ sec: number; target: string; control: string; value: number }>) {
    this.events = [...events].sort((a, b) => a.sec - b.sec);
  }

  /** The master playhead, after `advance`. */
  get master(): number {
    return this.pos;
  }

  /** How far it has travelled. */
  get travelled(): number {
    return this.gone;
  }

  private run(to: number): void {
    const step = Math.max(0, to - this.at) * this.rate;
    this.pos += step;
    this.gone += step;
    this.at = Math.max(this.at, to);
    const end = this.loopStart + this.loopLen;
    if (this.loopLen > 0 && this.pos >= end) this.pos = this.loopStart + ((this.pos - this.loopStart) % this.loopLen);
  }

  /** A change of the master's own playhead (replayed, or made by hand during the pass). */
  apply(target: string, control: string, value: number): void {
    if (target !== "master") return;
    if (control === "tempo") this.rate = value;
    else if (control === "jump") {
      this.pos = value;
      if (this.loopLen > 0) this.loopStart = value;
    } else if (control === "loop") {
      if (this.loopLen === 0) this.loopStart = this.pos;
      this.loopLen = Math.max(0, value);
    }
  }

  /** Plays up to `to`, handing each event over with how far the master had travelled. Ones taken over by hand are skipped. */
  advance(to: number, each: (e: { target: string; control: string; value: number }, master: number) => void, taken: (target: string, control: string) => boolean): void {
    while (this.next < this.events.length && this.events[this.next]!.sec <= to) {
      const e = this.events[this.next++]!;
      if (e.sec > 0 && taken(e.target, e.control)) continue;
      this.run(e.sec);
      each(e, this.gone);
      this.apply(e.target, e.control, e.value);
    }
    this.run(to);
  }
}
