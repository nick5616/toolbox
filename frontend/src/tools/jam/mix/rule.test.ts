import { expect, it } from "vitest";
import { dbOf, faderOf } from "./rule";

it("reads the fader both ways", () => {
  expect(dbOf(0.8)).toBeCloseTo(0);
  expect(faderOf(dbOf(0.4))).toBeCloseTo(0.4);
  expect(faderOf(-60)).toBe(0);
});
