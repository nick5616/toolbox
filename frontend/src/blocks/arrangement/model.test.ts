import { describe, expect, it } from "vitest";
import {
  audibleBars, copyBlocks, cutCurve, deleteBlocks, duplicateBlocks, levelAt, moveBlocks, pasteBlocks, readingAt, setLoop, setSpeed,
  slip, snapBar, snapDelta, splitAt, splitBlock, trimEnd, trimStart, valueAt, type Block, type Source,
} from "./model";
import { makeBlock, makeSource } from "./scores";

const src = makeSource("s", "sound", "drums", 8);
const one = { ...makeSource("o", "hit", "one-shot", 0) };

/** A small seeded generator, so failures can be repeated. */
function random(seed: number) {
  let a = seed;
  return () => ((a = (a * 48271) % 2147483647) - 1) / 2147483646;
}

const move = (kind: string, at: number, bars: number, params: Record<string, number> = {}) => ({ id: kind, kind: kind as never, at, bars, amount: 1, params, ref: "", seed: 1 });

/** What is heard from `parts` at timeline bar t: [source position, level, bloom]. */
function heard(parts: readonly Block[], source: Source, t: number) {
  const b = parts.find((p) => t >= p.bar - 1e-9 && t < p.bar + p.bars - 1e-9);
  if (!b) return null;
  const x = t - b.bar;
  const pos = readingAt(b, source, x);
  return pos === null ? null : { pos, level: levelAt(b, x), bloom: valueAt(b.bloom, x, 3) };
}

describe("split", () => {
  it("keeps the sound identical: reading, level and Bloom, over many shapes", () => {
    const r = random(11);
    let cut = 0;
    for (let i = 0; i < 1500; i++) {
      const bars = 1 + Math.floor(r() * 16);
      const loop = r() < 0.5;
      const offset = Math.floor(r() * 8) / 2;
      const b = makeBlock("a", "s", Math.floor(r() * 8), bars, {
        loop,
        loopBars: loop && r() < 0.5 ? 1 + Math.floor(r() * 3) : 0,
        offset,
        speed: [0.5, 1, 2][Math.floor(r() * 3)]!,
        reverse: r() < 0.4,
        gainDb: r() < 0.3 ? -6 : 0,
        gain: r() < 0.5 ? [{ at: 0, v: -12 }, { at: bars * r(), v: 0 }, { at: bars, v: -3 }] : [],
        bloom: r() < 0.5 ? [{ at: bars * 0.25, v: 0 }, { at: bars * 0.75, v: 3 }] : [],
        fadeIn: r() < 0.3 ? bars * r() : 0,
        fadeOut: r() < 0.3 ? bars * r() : 0,
      });
      const at = b.bar + Math.round(r() * bars * 16) / 16;
      const res = splitBlock(b, src, at, new Set(["a"]));
      if ("reason" in res) continue;
      cut++;
      // (A reversed block that ran out of sound loses its silent end.)
      expect(res.parts.reduce((n, p) => n + p.bars, 0)).toBeLessThanOrEqual(b.bars + 1e-9);
      for (let k = 0; k < 97; k++) {
        const t = b.bar + ((k + 0.37) / 97) * b.bars;
        const was = heard([b], src, t);
        const now = heard(res.parts, src, t);
        const where = `case ${i} t ${t} ${JSON.stringify(b)} at ${at} → ${JSON.stringify(res.parts)}`;
        if (!was) {
          expect(now, where).toBeNull();
          continue;
        }
        expect(now, where).not.toBeNull();
        expect(now!.pos, where).toBeCloseTo(was.pos, 6);
        expect(now!.bloom, where).toBeCloseTo(was.bloom, 6);
        // Levels match at the samples a fade is turned into, and closely between.
        expect(Math.abs(now!.level - was.level), where).toBeLessThan(0.02);
      }
    }
    expect(cut).toBeGreaterThan(1000);
  });

  it("gives a loop cut mid-pass the rest of the pass, then the loop again", () => {
    const res = splitBlock(makeBlock("a", "s", 0, 12, { loop: true, loopBars: 4 }), src, 5, new Set(["a"]));
    if ("reason" in res) throw new Error(res.reason);
    expect(res.parts.map((p) => [p.bar, p.bars, p.offset, p.loop])).toEqual([[0, 5, 0, true], [5, 3, 1, false], [8, 4, 0, true]]);
    expect(new Set(res.parts.map((p) => p.id)).size).toBe(3);
  });

  it("divides a filter build where the cut falls, and refuses to cut a stutter", () => {
    const b = makeBlock("a", "s", 0, 8, { moves: [move("filter-build", 0, 8, { from: 0, to: 0.5 })] });
    const res = splitBlock(b, src, 2, new Set());
    if ("reason" in res) throw new Error(res.reason);
    expect(res.parts[0]!.moves![0]!.params).toMatchObject({ from: 0, to: 0.125 });
    expect(res.parts.at(-1)!.moves![0]!.params).toMatchObject({ from: 0.125, to: 0.5 });
    const no = splitBlock(makeBlock("a", "s", 0, 8, { moves: [move("stutter", 1, 2)] }), src, 2, new Set());
    expect("reason" in no && no.reason).toContain("Stutter");
  });

  it("divides effect curves", () => {
    const b = makeBlock("a", "s", 0, 8, { effects: [{ id: "e", effect: "geode", preset: "", at: 2, bars: 4, params: {}, curves: { mix: [{ at: 0, v: 0 }, { at: 4, v: 1 }] }, seed: 1 }] });
    const res = splitBlock(b, src, 4, new Set());
    if ("reason" in res) throw new Error(res.reason);
    expect(res.parts[0]!.effects![0]).toMatchObject({ at: 2, bars: 2, curves: { mix: [{ at: 0, v: 0 }, { at: 2, v: 0.5 }] } });
    expect(res.parts.at(-1)!.effects![0]).toMatchObject({ at: 0, bars: 2, curves: { mix: [{ at: 0, v: 0.5 }, { at: 2, v: 1 }] } });
  });

  it("says why a one-shot can't be split, and leaves locked blocks alone", () => {
    const hit = splitBlock(makeBlock("h", "o", 0, 2, { loop: false }), one, 1, new Set(), 1);
    expect("reason" in hit && hit.reason).toContain("one-shot");
    const blocks = [makeBlock("a", "s", 0, 4)];
    const out = splitAt(blocks, new Set(), 2, new Map([["s", src]]), new Set(["a"]));
    expect(out.blocks).toEqual(blocks);
    expect(out.reason).not.toBeNull();
  });

  it("cuts a curve so both halves read as before", () => {
    const c = [{ at: 1, v: 2 }, { at: 3, v: 4 }];
    const [a, z] = cutCurve(c, 2);
    expect(a).toEqual([{ at: 1, v: 2 }, { at: 2, v: 3 }]);
    expect(z).toEqual([{ at: 0, v: 3 }, { at: 1, v: 4 }]);
  });
});

describe("move and trim", () => {
  const b = makeBlock("a", "s", 4, 4, { loop: false, offset: 2 });

  it("never starts before bar 0", () => {
    expect(moveBlocks([b], new Set(["a"]), -9)[0]!.bar).toBe(0);
  });

  it("trims the start without moving the sound, forwards and backwards", () => {
    for (const reverse of [false, true]) {
      const from = { ...b, reverse };
      for (const to of [5, 3, 4.25]) {
        const t = trimStart(from, src, to);
        for (const at of [5.5, 7.9]) expect(readingAt(t, src, at - t.bar)).toBeCloseTo(readingAt(from, src, at - from.bar)!, 9);
      }
    }
  });

  it("trims the end without moving the sound, forwards and backwards", () => {
    for (const reverse of [false, true]) {
      const from = { ...b, reverse };
      for (const end of [6, 9]) {
        const t = trimEnd(from, src, end);
        for (const at of [4.1, 5.9]) expect(readingAt(t, src, at - t.bar)).toBeCloseTo(readingAt(from, src, at - from.bar)!, 9);
      }
    }
  });

  it("stops a trim where the sound runs out", () => {
    expect(trimEnd(b, src, 100).bars).toBe(6);
    expect(trimStart(b, src, 0)).toMatchObject({ bar: 2, offset: 0, bars: 6 });
    expect(trimStart(b, src, 100).bars).toBeCloseTo(1 / 64);
  });

  it("carries moves and curves when the start is trimmed", () => {
    const t = trimStart({ ...b, gain: [{ at: 2, v: -6 }], moves: [move("drop-out", 0, 2), move("fog", 3, 1)] }, src, 6);
    expect(t.gain).toEqual([{ at: 0, v: -6 }]);
    expect(t.moves!.map((m) => [m.kind, m.at, m.bars])).toEqual([["fog", 1, 1]]);
  });

  it("slips within what there is", () => {
    expect(slip(b, src, 1).offset).toBe(1);
    expect(slip(b, src, 100).offset).toBe(0);
    const loop = slip(makeBlock("a", "s", 0, 16, { loop: true, loopBars: 4 }), src, -2);
    expect([loop.offset, loop.loopBars]).toEqual([2, 4]);
  });

  it("keeps the same stretch of sound at another speed", () => {
    expect(setSpeed(b, src, 0.5).bars).toBe(8);
    expect(audibleBars(setSpeed(b, src, 2), src)).toBe(2);
    expect(setLoop(makeBlock("a", "s", 0, 32, { loop: true }), src, false).bars).toBe(8);
  });
});

describe("snapping and copying", () => {
  it("snaps to bar or beat, or not at all", () => {
    expect(snapBar(3.4, "bar")).toBe(3);
    expect(snapBar(3.4, "beat")).toBe(3.5);
    expect(snapBar(3.4, "off")).toBe(3.4);
    // The block lands on the grid even when it started off it.
    expect(1.1 + snapDelta(1.1, 2, "bar")).toBe(3);
  });

  it("pastes with new ids, keeping the spacing", () => {
    const blocks = [makeBlock("a", "s", 2, 2), makeBlock("b", "s", 6, 2)];
    const clip = copyBlocks(blocks, new Set(["a", "b"]))!;
    const out = pasteBlocks(blocks, clip, 16);
    expect(out.blocks.slice(2).map((x) => x.bar)).toEqual([16, 20]);
    expect(new Set(out.blocks.map((x) => x.id)).size).toBe(4);
    expect(duplicateBlocks(blocks, new Set(["a"])).blocks[2]!.bar).toBe(4);
    expect(deleteBlocks(blocks, new Set(["a", "b"]), new Set(["b"])).map((x) => x.id)).toEqual(["b"]);
  });
});
