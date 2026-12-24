import { expect, it } from "vitest";
import { toHex, toLab } from "./oklab";
import { pickArt } from "./songArt";

const far = (a: string, b: string) => Math.hypot(...toLab(a).map((v, i) => v - toLab(b)[i]!));

it("reads and writes colours", () => {
  for (const c of ["#ff4394", "#2fc1c8", "#15121b", "#ffffff"]) expect(far(toHex(toLab(c)), c)).toBeLessThan(0.01);
});
it("keeps the art's hue and makes it readable", () => {
  const c = pickArt(["#10204a"], []);
  const [L, a, b] = toLab(c);
  const [, a0, b0] = toLab("#10204a");
  expect(L).toBeGreaterThan(0.5);
  expect(Math.abs(Math.atan2(b, a) - Math.atan2(b0, a0))).toBeLessThan(0.15);
});
it("tells songs of one album apart", () => {
  const got: string[] = [];
  for (let i = 0; i < 5; i++) got.push(pickArt(["#e02030", "#20a0d0"], got));
  for (const [i, x] of got.entries()) for (const y of got.slice(i + 1)) expect(far(x, y)).toBeGreaterThan(0.05);
});
it("has nothing to say without art", () => expect(pickArt([], ["#ff0000"])).toBe(""));
