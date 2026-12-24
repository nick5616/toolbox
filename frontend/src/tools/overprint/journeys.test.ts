import { describe, expect, it } from "vitest";
import { drawn, patternOf, SHAPES, travel, type Row } from "./journeys";
import type { Doc, Print } from "./model";
import { sitting } from "./sections";
import { clockFor } from "./time";

const song = (id: string) => ({ id, name: id, key: "A minor", tracks: [{ id: `${id}v`, role: "lead-vocal" }, { id: `${id}d`, role: "drums" }, { id: `${id}m`, role: "music" }] });
const doc = { groups: [song("a"), song("b"), song("c")] } as unknown as Doc;
const names = ["Intro", "Verse", "Chorus", "Verse", "Chorus", "Break", "Verse", "Chorus", "Outro"];
const sections = names.map((name, i) => ({ id: `s${i}`, name, bar: i * 8, bars: 8, color: "" }));
const block = (source: string, i: number) => ({ id: `${source}${i}`, source, section: `s${i}`, bar: i * 8, bars: 8, offset: i * 8, loop: false, loopBars: 0, muted: false });
const print = { id: "p", bpm: 120, bars: 72, key: "A minor", sections, songs: [], tunes: [], locked: [], blocks: sections.flatMap((_, i) => ["av", "ad", "am"].map((s) => block(s, i))) } as unknown as Print;
const go = (row: Row, id: string, far = 10, p = print) => travel(doc, p, row, id, far, false, "A minor");
const who = (p: Print, seat: "voice" | "drums" | "band") => sections.map((s) => sitting(doc, p, s, seat).map((g) => g.id).join("+"));

describe("journeys", () => {
  it("draw themselves", () => {
    expect(drawn("climb")).toBe("▁▂▃▄▅▆▇█");
    for (const list of Object.values(SHAPES)) expect(new Set(list.map((x) => x.id)).size).toBe(list.length);
  });
  it("take the tempo somewhere without a jump", () => {
    const p = go("tempo", "climb", 16);
    const legs = clockFor(p).legs;
    expect(legs[0]!.bpm).toBe(120);
    expect(legs[legs.length - 1]!.bpm).toBe(136);
    expect(legs.every((l, i) => !i || (l.bpm >= legs[i - 1]!.bpm && l.bpm - legs[i - 1]!.bpm < 1.5))).toBe(true);
    // another one takes its place
    expect(go("tempo", "climb", 16, go("tempo", "dip", 30)).tunes).toEqual(p.tunes);
  });
  it("lift the key with every chorus", () => {
    const p = go("key", "choruses", 2);
    expect(sections.map((s) => p.tunes.find((t) => t.section === s.id)?.key ?? "")).toEqual(["", "", "A# minor", "A# minor", "B minor", "B minor", "B minor", "B minor", "B minor"]);
  });
  it("move the songs about, and never leave a section empty", () => {
    expect(who(go("voice", "over"), "voice")).toEqual(["a", "a", "a", "a", "a+b", "b", "b", "b", "b"]);
    expect(who(go("drums", "late"), "drums")).toEqual(["", "", "", "a", "a", "a", "a", "a", "a"]);
    expect(who(go("drums", "choruses"), "drums")).toEqual(["", "", "a", "", "a", "", "", "a", ""]);
    for (const row of ["song", "voice", "drums", "band"] as const)
      for (const shape of SHAPES[row]) {
        const p = go(row, shape.id);
        for (const s of sections) expect(p.blocks.some((b) => b.section === s.id), `${row} ${shape.id} ${s.id}`).toBe(true);
      }
  });
  it("leave what is locked", () => {
    const p = go("drums", "late", 0, { ...print, locked: ["ad0"] });
    expect(who(p, "drums").slice(0, 2)).toEqual(["a", ""]);
  });
  it("build a pattern up", () => {
    expect(patternOf(doc, print, "build", false).map((x) => x.style)).toEqual(["none", "none", "light", "light", "back", "back", "floor", "floor", "floor"]);
  });
});
