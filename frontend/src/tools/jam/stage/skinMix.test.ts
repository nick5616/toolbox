import { describe, expect, it } from "vitest";
import { nothingWorn, songLevels, wear, type SongLevel } from "./skinMix";

const stems = [
  { id: "d1", side: "a" },
  { id: "v1", side: "a" },
  { id: "d2", side: "b" },
];
const songs = [
  { id: "a", fader: 1, muted: false },
  { id: "b", fader: 0.5, muted: false },
];
const levels = (values: Record<string, number> = {}, heard: Record<string, number> = {}) => Object.fromEntries(songLevels(songs, stems, values, heard).map((x) => [x.id, x.level]));

describe("songLevels", () => {
  it("follows the faders, or where the blend put them", () => {
    expect(levels()).toEqual({ a: 1, b: 0.5 });
    expect(levels({}, { a: 0.3 }).a).toBeCloseTo(0.3);
  });
  it("is silent behind the crossfader and counts muted and soloed stems", () => {
    expect(levels({ "master/xfade": -1 })).toEqual({ a: 1, b: 0 });
    expect(levels({ "master/xfade": 1 }).a).toBe(0);
    expect(levels({ "d1/mute": 1 }).a).toBeCloseTo(0.5);
    expect(levels({ "d2/solo": 1 })).toEqual({ a: 0, b: 0.5 });
    expect(levels({ "a/mute": 1 }).a).toBe(0);
  });
});

const song = (id: string, level: number, picture = true): SongLevel => ({ id, level, picture });
const settled = (list: SongLevel[], from = nothingWorn(4)) => wear(from, list, 1);

describe("wear", () => {
  it("shares the flesh by loudness, leaving the coverless their part bare", () => {
    const two = settled([song("a", 1), song("b", 1)]);
    expect(two.ids.slice(0, 2)).toEqual(["a", "b"]);
    expect(two.shares.slice(0, 2)).toEqual([0.5, 0.5]);
    expect(two.bare).toBe(0);
    const half = settled([song("a", 1), song("b", 1, false)]);
    expect(half.shares[0]).toBeCloseTo(0.5);
    expect(half.bare).toBeCloseTo(0.5);
  });
  it("takes at most the loudest four", () => {
    const many = settled([1, 2, 3, 4, 5, 6].map((n) => song(`s${n}`, n / 6)));
    expect([...many.ids].sort()).toEqual(["s3", "s4", "s5", "s6"]);
    expect(many.shares.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
  });
  it("keeps a song in its place, drains one gone quiet and drops one gone", () => {
    const first = settled([song("a", 0.5), song("b", 1)]);
    const flipped = settled([song("a", 1), song("b", 0.5)], first);
    expect(flipped.ids).toEqual(first.ids);
    const fading = wear(first, [song("a", 1), song("b", 0)], 0.5);
    const at = fading.ids.indexOf("b");
    expect(fading.shares[at]).toBeGreaterThan(0.1);
    expect(settled([song("a", 1)], first).ids.filter(Boolean)).toEqual(["a"]);
  });
});
