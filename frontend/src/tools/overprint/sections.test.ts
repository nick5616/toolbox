import { describe, expect, it } from "vitest";
import type { Doc, Print } from "./model";
import { nudgeVoice, sitting, swapSeat } from "./sections";

const song = (id: string) => ({ id, name: id, tracks: [{ id: `${id}v`, role: "lead-vocal" }, { id: `${id}d`, role: "drums" }] });
const doc = { groups: [song("a"), song("b")] } as unknown as Doc;
const block = (source: string, section: string, bar: number, offset: number) => ({ id: source + section, source, section, bar, bars: 8, offset, loop: false, loopBars: 0, muted: false });
const print = { id: "p", sections: [{ id: "s1", name: "Verse: a", bar: 0, bars: 8 }, { id: "s2", name: "Verse: b", bar: 8, bars: 8 }], blocks: [block("av", "s1", 0, 16), block("ad", "s1", 0, 4), block("bv", "s2", 8, 24), block("bd", "s2", 8, 32)] } as unknown as Print;

describe("a section's seats", () => {
  it("go round the songs, then empty, then back", () => {
    let p = print;
    const who = () => sitting(doc, p, p.sections[0]!, "drums").map((g) => g.id);
    p = swapSeat(doc, p, "s1", "drums");
    expect(who()).toEqual(["b"]);
    expect(p.blocks.find((b) => b.source === "bd" && b.section === "s1")).toMatchObject({ bar: 0, bars: 8, offset: 32 });
    p = swapSeat(doc, p, "s1", "drums");
    expect(who()).toEqual([]);
    p = swapSeat(doc, p, "s1", "drums");
    expect(who()).toEqual(["a"]);
  });
  it("nudge only the voice of that section", () => {
    const p = nudgeVoice(doc, print, "s2", 0.25);
    expect(p.blocks.map((b) => b.bar)).toEqual([0, 0, 8.25, 8]);
  });
});
