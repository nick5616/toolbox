import { describe, expect, it } from "vitest";
import type { SoundPlan } from "@/blocks/live-audio/types";
import type { Fx } from "@/blocks/rack/chain";
import { chained, chainOf, copyChain, onlyChains, setChain, turns } from "./chains";
import { editPart, emptyDoc, normPart, type Doc, type Part } from "./model";

const part = (id: string, more: Partial<Part> = {}): Part => ({ id, path: `/${id}.wav`, name: id, role: "drums" as Part["role"], bars: 4, key: "", grid: {} as Part["grid"], leaveAs: false, friends: [], gainDb: 0, color: 0, ...more });
const echo: Fx = { id: "e", device: "echo", off: false, params: { mix: 0.5 } };
const doc = (): Doc => ({ ...emptyDoc(), parts: [part("a"), part("b"), part("c", { leaveAs: true })] });
const plan = (): SoundPlan => ({ seed: 7, lanes: ["drums/a", "drums/a#2", "drums/b", "drums/c"].map((id) => ({ id, inserts: [] })) }) as unknown as SoundPlan;
const lanes = [
  { id: "drums/a", source: "a" },
  { id: "drums/a#2", source: "a" },
  { id: "drums/b", source: "b" },
  { id: "drums/c", source: "c" },
];

describe("a part's own chain", () => {
  it("goes on every lane of its part, the whole way through, and on nobody else's", () => {
    const was = plan();
    const d = setChain(setChain(doc(), "a", [echo, { id: "n", device: "no-such", off: false, params: {} }]), "c", [echo]);
    const got = chained(was, lanes, d.parts);
    expect(got.lanes.map((l) => l.inserts.map((x) => x.id))).toEqual([["e"], ["e"], [], []]);
    expect(got.lanes[0]?.inserts[0]).toMatchObject({ device: "echo", off: false, fromSec: 0, toSec: 0, seed: 7, params: { mix: 0.5 } });
    expect(was.lanes[0]?.inserts).toEqual([]);
  });

  it("leaves no trace when emptied, and copies under IDs of its own", () => {
    const d = setChain(doc(), "a", [echo]);
    expect("effects" in setChain(d, "a", []).parts[0]!).toBe(false);
    const copied = copyChain(d, "a", new Set(["a", "b"]));
    expect(copied.parts[0]).toBe(d.parts[0]);
    expect(chainOf(copied.parts[1])[0]).toMatchObject({ device: "echo", params: { mix: 0.5 } });
    expect(chainOf(copied.parts[1])[0]?.id).not.toBe("e");
    expect(chainOf(copied.parts[2])).toEqual([]);
  });

  it("tells a chain edit from a change of the piece", () => {
    const d = doc();
    expect(onlyChains(d, setChain(d, "a", [echo]))).toBe(true);
    expect(onlyChains(d, editPart(d, "a", { gainDb: -3 }))).toBe(false);
    expect(onlyChains(d, { ...d, tempoBpm: 90 })).toBe(false);
  });

  it("says which knobs moved, and when more than knobs did", () => {
    const d = setChain(doc(), "a", [echo]);
    const turned = setChain(d, "a", [{ ...echo, params: { mix: 0.8 } }]);
    expect(turns(d.parts, turned.parts)).toEqual({ turns: [{ part: "a", control: "e.mix", value: 0.8 }], knobsOnly: true });
    // back to the default is a turn too
    expect(turns(d.parts, setChain(d, "a", [{ ...echo, params: {} }]).parts).turns[0]?.control).toBe("e.mix");
    expect(turns(d.parts, setChain(d, "a", [{ ...echo, off: true }]).parts).knobsOnly).toBe(false);
    expect(turns(d.parts, setChain(d, "a", []).parts).knobsOnly).toBe(false);
  });

  it("opens an old piece unchanged", () => {
    const { effects, ...old } = { ...part("a"), effects: null };
    expect(effects).toBeNull();
    expect("effects" in normPart(old as unknown as Parameters<typeof normPart>[0])).toBe(false);
  });
});
