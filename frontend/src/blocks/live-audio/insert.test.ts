import { describe, expect, it, vi } from "vitest";
import { Insert, stereo } from "./insert";
import type { SoundInsert } from "./types";

const spec = (off: boolean): SoundInsert => ({ id: "x", device: "reverb", off, params: {}, curves: {}, aux: [], fromSec: 0, toSec: 0, seed: 0 });

/** Blocks the device itself was asked to make over `blocks` blocks. */
function worked(insert: Insert, blocks: number, before?: (k: number) => void, loud = false): number {
  const run = vi.spyOn(insert.dev, "process");
  for (let k = 0; k < blocks; k++) {
    before?.(k);
    const io = stereo();
    if (loud) io.L.fill(0.1);
    insert.process(io, 128, (k * 128) / 48000, ((k + 1) * 128) / 48000, 480);
  }
  return run.mock.calls.length;
}

describe("a device that starts switched off", () => {
  it("doesn't run: there is no tail to ring out, and a board of them would starve the start", () => {
    const insert = Insert.create(spec(true), 48000, 1)!;
    expect(worked(insert, 100)).toBe(0);
    insert.reset();
    expect(worked(insert, 100)).toBe(0);
  });
  it("runs once switched on, and rings its tail out when switched off again", () => {
    const insert = Insert.create(spec(true), 48000, 1)!;
    expect(worked(insert, 20, (k) => (k === 0 ? insert.control("off", 0, 480) : k === 10 ? insert.control("off", 1, 480) : undefined), true)).toBe(20);
  });
  it("rests at once while it has heard nothing: many songs with a room each must be able to start", () => {
    const insert = Insert.create(spec(false), 48000, 1)!;
    expect(worked(insert, 400)).toBeLessThan(20);
    expect(worked(Insert.create(spec(false), 48000, 1)!, 50, undefined, true)).toBe(50);
  });
});
