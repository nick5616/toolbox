import { describe, expect, it } from "vitest";
import { dbOf, faderOf, makeRoom } from "./rule";

const streams = [
  { id: "a", name: "One", fader: 0.8, muted: false },
  { id: "b", name: "Two", fader: 1, muted: false },
];
const stems = [
  { id: "av", stream: "a", role: "lead-vocal" },
  { id: "ab", stream: "a", role: "bass" },
  { id: "bv", stream: "b", role: "lead-vocal" },
  { id: "bb", stream: "b", role: "bass" },
];

describe("the stand-in's making room", () => {
  it("moves nothing until a stream is slid up", () => {
    expect(makeRoom(streams, stems, [], new Set()).pulls).toEqual({});
  });
  it("sinks the others under the one she raised, their voice most", () => {
    const { pulls, heard } = makeRoom(streams, stems, ["b"], new Set());
    expect(pulls.bv).toBeUndefined();
    expect(pulls.av!.db).toBeLessThan(pulls.ab!.db);
    expect(pulls.ab!.low).toBeGreaterThan(0.5);
    expect(pulls.av!.why).toContain("Two");
    expect(heard.a).toBeLessThan(0.8);
    expect(heard.b).toBe(1);
  });
  it("leaves alone what she holds", () => {
    expect(makeRoom(streams, stems, ["b"], new Set(["a"])).pulls).toEqual({});
  });
  it("reads the fader both ways", () => {
    expect(dbOf(0.8)).toBeCloseTo(0);
    expect(faderOf(dbOf(0.4))).toBeCloseTo(0.4);
    expect(faderOf(-60)).toBe(0);
  });
});
