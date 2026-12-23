/**
 * Where each side's playhead is. The mixer reports only the master's; a side
 * that has jumped or looped on its own is worked out from what the mixer said
 * it did, with the same arithmetic.
 */
export interface SideClock {
  /** side position − master position, outside a loop's wrapping. */
  offset: number;
  loopStart: number;
  loopLen: number;
}

export type SideClocks = Record<"a" | "b", SideClock>;

export const restClocks = (): SideClocks => ({ a: { offset: 0, loopStart: 0, loopLen: 0 }, b: { offset: 0, loopStart: 0, loopLen: 0 } });

/** The side's timeline position when the master is at `master`. */
export function sidePos(clock: SideClock, master: number): number {
  const p = master + clock.offset;
  const end = clock.loopStart + clock.loopLen;
  if (clock.loopLen <= 0 || p < end - 1e-9) return p;
  return clock.loopStart + ((p - clock.loopStart) % clock.loopLen);
}

/** Takes one logged jump or loop; `master` is where the master was. */
export function follow(clocks: SideClocks, target: string, control: string, value: number, master: number): SideClocks {
  if (control !== "jump" && control !== "loop") return clocks;
  const sides: Array<"a" | "b"> = target === "a" || target === "b" ? [target] : target === "master" ? ["a", "b"] : [];
  const out = { ...clocks };
  for (const side of sides) {
    const c = clocks[side];
    if (control === "jump") {
      // A jump of everything leaves both sides where the master is.
      out[side] = { offset: target === "master" ? 0 : value - master, loopStart: c.loopLen > 0 ? value : c.loopStart, loopLen: c.loopLen };
    } else {
      const pos = sidePos(c, master);
      out[side] = { offset: pos - master, loopStart: c.loopLen === 0 ? pos : c.loopStart, loopLen: value > 0 ? value : 0 };
    }
  }
  return out;
}
