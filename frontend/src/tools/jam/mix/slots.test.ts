import { describe, expect, it } from "vitest";
import { allot, clashes, faderAt, faderDb, limitsOf, LIMITS, type Limits, type Memory, type SlotStem, type SlotsInput } from "./slots";

const roles = ["lead-vocal", "drums", "bass", "music"];
const stem = (id: string, stream: string, role: string, p: Partial<SlotStem> = {}): SlotStem => ({ id, stream, name: role, role, want: 1, loudness: -18, now: 1, soon: 1, key: "", held: false, touched: Infinity, ...p });
/** Songs with four tracks each: "a.drums"… */
function songs(ids: string[], change: Record<string, Partial<SlotStem>> = {}, more: Partial<SlotsInput> = {}): SlotsInput {
  return {
    streams: ids.map((id) => ({ id, name: id, fader: 1 })),
    stems: ids.flatMap((id) => roles.map((r) => stem(`${id}.${r}`, id, r, change[`${id}.${r}`]))),
    limits: LIMITS,
    strict: false,
    bar: 0,
    hand: false,
    ...more,
  };
}
const on = (out: ReturnType<typeof allot>) => Object.keys(out.state).filter((k) => out.state[k] === "on").sort();

describe("who plays", () => {
  it("never lets more of a kind play than allowed, for as long as it runs", () => {
    const memory: Memory = new Map();
    for (let bar = 0; bar < 200; bar++) {
      const out = allot(songs(["a", "b", "c", "d"], {}, { bar }), memory);
      expect(out.playing).toEqual({ voice: 2, drums: 1, bass: 1, music: 2 });
      expect(out.state["a.drums"] === "on" || out.pulls["a.drums"]!.db === -60).toBe(true);
    }
  });
  it("gives everyone a turn in the end, and changes its drummer only on the eight", () => {
    const memory: Memory = new Map();
    const heard = new Set<string>();
    let drums = "";
    for (let bar = 0; bar < 300; bar++) {
      const list = on(allot(songs(["a", "b", "c"], {}, { bar }), memory));
      list.forEach((x) => heard.add(x));
      const now = list.find((x) => x.endsWith("drums"))!;
      if (drums && now !== drums) expect(bar % 8).toBe(0);
      drums = now;
    }
    expect(heard.size).toBe(12);
  });
  it("brings in what she reaches for, even in the middle of a line", () => {
    const memory: Memory = new Map();
    allot(songs(["a", "b"]), memory);
    expect(on(allot(songs(["a", "b"], {}, { bar: 3 }), memory))).toContain("a.drums");
    const out = allot(songs(["a", "b"], { "b.drums": { touched: 0 } }, { bar: 3, hand: true }), memory);
    expect(on(out)).toContain("b.drums");
    expect(on(out)).not.toContain("a.drums");
    // and one that only starts to play a bar later as well
    const later = allot(songs(["a", "b"], { "a.drums": { touched: 1 } }, { bar: 5 }), memory);
    expect(on(later)).toContain("a.drums");
  });
  it("gives a resting track's place away and takes it back", () => {
    const memory: Memory = new Map();
    allot(songs(["a", "b"]), memory);
    const out = allot(songs(["a", "b"], { "a.drums": { now: 0, soon: 0 } }, { bar: 1 }), memory);
    expect(out.state["a.drums"]).toBe("rests");
    expect(on(out)).toContain("b.drums");
  });
  it("counts everything too, keeps what she holds, and any number is any number", () => {
    const only = (limits: Partial<Limits>, change = {}) => allot(songs(["a", "b", "c"], change, { limits: { ...LIMITS, ...limits } }), new Map());
    expect(on(only({ all: 3 }))).toHaveLength(3);
    expect(only({ voice: 0, drums: 0 }).playing).toEqual({ voice: 3, drums: 3, bass: 1, music: 2 });
    expect(on(only({ drums: 1 }, { "c.drums": { held: true } }))).toContain("c.drums");
  });
  it("leaves everything alone when the sliders are only volumes", () => {
    const out = allot(songs(["a", "b", "c"], { "a.bass": { want: 0 } }, { strict: true }), new Map());
    expect(out.pulls).toEqual({});
    expect(out.playing).toEqual({ voice: 3, drums: 3, bass: 2, music: 3 });
  });
  it("counts a song that isn't split as one of each", () => {
    const out = allot({ ...songs(["a"]), streams: [{ id: "a", name: "a", fader: 1 }, { id: "w", name: "w", fader: 1 }], stems: [stem("w.all", "w", "music", { touched: 0 }), ...songs(["a"]).stems] }, new Map());
    expect(on(out)).toEqual(["a.lead-vocal", "a.music", "w.all"]);
  });
  it("only ever turns down", () => {
    const out = allot(songs(["a", "b"], { "a.music": { loudness: -8 }, "b.music": { loudness: -30 } }), new Map());
    for (const p of Object.values(out.pulls)) expect(p.db).toBeLessThanOrEqual(0);
    expect(out.pulls["a.music"]!.db).toBeLessThan(-6);
  });
});

describe("its sums", () => {
  it("reads limits from an old or odd document", () => {
    expect(limitsOf(undefined)).toEqual(LIMITS);
    expect(limitsOf({ voice: 99, drums: -2 })).toEqual({ ...LIMITS, voice: 16, drums: 0 });
  });
  it("knows which keys fight", () => {
    expect(clashes("C major", "G major")).toBe(false);
    expect(clashes("C major", "F# major")).toBe(true);
    expect(clashes("", "C major")).toBe(false);
  });
  it("takes faders there and back", () => {
    for (const v of [0, 0.2, 0.5, 1]) expect(faderAt(faderDb(v))).toBeCloseTo(v, 5);
  });
});
