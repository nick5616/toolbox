import { describe, expect, it } from "vitest";
import { BoardCore } from "./core";
import { clip, lane, loopSound, plan } from "./fixtures";
import { renderToArrays } from "./render";

const SR = 48000;

describe("BoardCore", () => {
  it("plays a clip bit for bit", async () => {
    const a = loopSound("a", 1, SR, 1);
    const r = await renderToArrays(plan([lane("a", [clip("a", 1)])], 1), new Map([["a", a]]));
    expect(r.frames).toBe(SR);
    for (let i = 0; i < SR; i += 7) expect(r.mix![0][i]).toBe(a.channels[0]![i]! / 32768);
  });

  it("reports levels and history", () => {
    const a = loopSound("a", 1, SR, 1);
    const core = new BoardCore(SR);
    core.setPlan(plan([lane("a", [clip("a", 1)], { side: "a" })], 1), new Map([["a", a]]));
    core.play();
    const L = new Float32Array(SR / 2);
    const R = new Float32Array(SR / 2);
    core.process(L, R, SR / 2);
    expect(core.levels("a").peak).toBeGreaterThan(0.05);
    expect(core.levels("master").rms).toBeGreaterThan(0.01);
    expect(Math.max(...core.history("a", 0.5))).toBeGreaterThan(0.1);
    expect(core.position).toBeCloseTo(0.5, 2);
  });
});
