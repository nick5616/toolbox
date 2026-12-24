import { expect, it } from "vitest";
import { matched, movedBy, shiftKey, sitsBest } from "./keys";

it("moves a song into the host's key the short way", () => {
  expect(matched("G major", "D# major")).toBe(4);
  expect(matched("G major", "E minor")).toBe(0);
  expect(matched("C major", "F# major")).toBe(-6);
  expect(matched("C major", "")).toBe(0);
  for (const k of ["A minor", "F# major", "Bb minor"]) expect(matched("D major", shiftKey(k, matched("D major", k)))).toBe(0);
});
it("goes no further than three semitones when only close is asked", () => {
  expect(sitsBest("C major", "C# major")).toBe(-1);
  expect(Math.abs(sitsBest("C major", "F# major"))).toBeLessThanOrEqual(3);
});
it("leaves drums alone unless they are tuned by hand", () => {
  expect(movedBy("drums", undefined, 3)).toBe(0);
  expect(movedBy("drums", { key: "hand", semitones: -2 }, 3)).toBe(-2);
  expect(movedBy("bass", undefined, 3)).toBe(3);
  expect(movedBy("bass", { key: "own", semitones: 5 }, 3)).toBe(0);
});
