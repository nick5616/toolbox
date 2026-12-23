import { describe, expect, it } from "vitest";
import { clearSpan, copyBlocks, cutLines, leadOf, moveBlocks, slice, slip, snapBar, splitAt, tighten, trimEnd, trimStart } from "./edit";
import { emptyBlock, type Block, type Print } from "./model";

const uid = () => {
  let n = 0;
  return () => `n${n++}`;
};
const print = (...blocks: Block[]) => ({ id: "p", bars: 16, bpm: 120, blocks, sections: [], locked: [] }) as unknown as Print;
const at = (p: Print) => [...p.blocks].sort((a, b) => a.bar - b.bar).map((b) => [b.bar, b.bars, b.offset]);
const one = () => emptyBlock("a", "v", 4, 8, 16);

describe("editing by hand", () => {
  it("splits without moving the sound, off the bar too", () => {
    const got = splitAt(print({ ...one(), fadeIn: 0.5, fadeOut: 1 }), ["a"], 5.3125, uid());
    expect(at(got)).toEqual([
      [4, 1.3125, 16],
      [5.3125, 6.6875, 17.3125],
    ]);
    expect(got.blocks.map((b) => [b.fadeIn, b.fadeOut])).toEqual([
      [0.5, 0],
      [0, 1],
    ]);
  });

  it("splits a gait change and a reversed block where they read", () => {
    expect(at(splitAt(print({ ...one(), speed: 2 }), ["a"], 6, uid()))[1]).toEqual([6, 6, 20]);
    const back = splitAt(print({ ...one(), reverse: true }), ["a"], 6, uid());
    expect(at(back)).toEqual([
      [4, 2, 22],
      [6, 6, 16],
    ]);
  });

  it("unrolls a loop to cut inside it", () => {
    const loop = { ...emptyBlock("l", "v", 0, 8, 4), loop: true, loopBars: 2 };
    expect(at(print(...slice(loop, 3, 8, uid())))).toEqual([
      [3, 1, 5],
      [4, 2, 4],
      [6, 2, 4],
    ]);
  });

  it("trims both edges; the left edge can't reach before the file", () => {
    expect(at(trimStart(print(one()), "a", 6, uid()))).toEqual([[6, 6, 18]]);
    expect(at(trimStart(print(emptyBlock("a", "v", 4, 8, 1)), "a", 0, uid()))).toEqual([[3, 9, 0]]);
    expect(at(trimEnd(print(one()), "a", 4.5, uid()))).toEqual([[4, 0.5, 16]]);
  });

  it("slips the sound inside the block", () => {
    expect(at(slip(print(one()), ["a"], 0.25))).toEqual([[4, 8, 15.75]]);
  });

  it("moves several together and covers what they land on", () => {
    const got = moveBlocks(print(emptyBlock("a", "v", 0, 2, 0), emptyBlock("b", "v", 2, 2, 8), emptyBlock("c", "v", 6, 4, 20)), ["a", "b"], 3, uid());
    expect(at(got)).toEqual([
      [3, 2, 0],
      [5, 2, 8],
      [7, 3, 21],
    ]);
    expect(moveBlocks(print(one()), ["a"], -10, uid()).blocks[0]!.bar).toBe(0);
  });

  it("copies", () => {
    const p = print(one());
    const got = copyBlocks(p, p.blocks, 8, uid());
    expect(at(got.print)).toEqual([
      [4, 8, 16],
      [12, 8, 16],
    ]);
    expect(got.print.bars).toBe(20);
  });

  it("cuts into lines that stay where they are, and tightens them to the beat", () => {
    const lines: [number, number][] = [
      [16.0625, 17],
      [18.3125, 20],
    ];
    const got = cutLines(print(one()), "a", lines, uid());
    expect(at(got.print)).toEqual([
      [4.0625, 1.0625, 16.0625],
      [6.3125, 1.8125, 18.3125],
    ]);
    const tight = tighten(got.print, got.ids, 0.25, () => 0, uid());
    expect(at(tight).map((x) => x[0])).toEqual([4, 6.25]);
  });

  it("lands a first word on the beat", () => {
    const lead = leadOf(one(), [[16.1, 17]]);
    expect(lead).toBeCloseTo(0.1);
    expect(snapBar(4.93, "words", lead) + lead).toBeCloseTo(5);
    expect(snapBar(4.93, "off")).toBe(4.93);
    expect(snapBar(4.93, "beat")).toBe(5);
  });

  it("keeps both halves of a covered block apart", () => {
    const got = clearSpan([one()], "v", 6, 7);
    expect(new Set(got.map((b) => b.id)).size).toBe(2);
  });
});
