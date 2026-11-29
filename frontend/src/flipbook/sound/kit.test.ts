import { describe, expect, it } from "vitest";
import { KIT, RECIPES, renderKit } from "./kit";
import { SAMPLE_RATE, createRng } from "./synth";

/** FNV-1a over the s16 samples, two lanes → 16 hex digits. */
export function hashSamples(x: Float32Array): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x9e3779b9;
  for (let i = 0; i < x.length; i++) {
    const v = Math.round((x[i] as number) * 32767) & 0xffff;
    a = Math.imul(a ^ (v & 0xff), 0x01000193) >>> 0;
    a = Math.imul(a ^ (v >> 8), 0x01000193) >>> 0;
    b = Math.imul(b ^ v, 0x85ebca6b) >>> 0;
    b = (b ^ (b >>> 13)) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

const GOLDEN: Record<string, string> = {
  pop: "683832e45a57be74",
  blip: "a37bfa142be120eb",
  boing: "25774c2c5839b55f",
  whoosh: "632bdd728b4a91b6",
  zap: "129d6ad2e1906fb6",
  thud: "883d661836a763b6",
  click: "d784bdcb5515c73d",
  ding: "747397b4ede7b7e1",
  buzz: "0c20884e2cb5328e",
  swish: "b23775adc85669ac",
  splash: "dac32ff42b511128",
  tick: "7d74e0e0d312d0c4",
  chirp: "25cf986eefd73276",
  rise: "36e2cbbdc83a91f4",
  fall: "985d400e7f43e270",
  wobble: "7ead978cd395a437",
  sparkle: "948c85394694f86a",
  bonk: "58340642a15b2a3a",
  slide: "93cd10b9fc0d024a",
  kick: "dc7803d92af531db",
  snare: "c502537132b7b6ae",
  hat: "8f38a185e41582e8",
  clap: "957b45e7ba4306ef",
  shaker: "45aed5eb0cf55e32",
};

describe("sound kit", () => {
  it("has the 24 sounds of the spec, grouped, each with a recipe", () => {
    expect(KIT).toHaveLength(24);
    expect(new Set(KIT.map((k) => k.id)).size).toBe(24);
    expect(Object.keys(RECIPES).sort()).toEqual(KIT.map((k) => k.id).sort());
    const groups = (g: string) => KIT.filter((k) => k.group === g).map((k) => k.id);
    expect(groups("cartoon")).toEqual(["pop", "blip", "boing", "whoosh", "zap", "thud", "click", "ding", "buzz", "swish", "splash", "tick"]);
    expect(groups("things")).toEqual(["chirp", "rise", "fall", "wobble", "sparkle", "bonk", "slide"]);
    expect(groups("drums")).toEqual(["kick", "snare", "hat", "clap", "shaker"]);
  });

  it("rejects an unknown id", () => {
    expect(() => renderKit("nope")).toThrow();
  });

  for (const k of KIT) {
    describe(k.id, () => {
      const s = renderKit(k.id);
      it("is non-silent, peaks at or below -1 dBFS, lasts at most 2 s and is finite", () => {
        let peak = 0;
        let energy = 0;
        for (const v of s) {
          expect(Number.isFinite(v)).toBe(true);
          peak = Math.max(peak, Math.abs(v));
          energy += v * v;
        }
        expect(peak).toBeGreaterThan(0.1);
        expect(peak).toBeLessThanOrEqual(Math.pow(10, -1 / 20));
        expect(Math.sqrt(energy / s.length)).toBeGreaterThan(0.005);
        expect(s.length / SAMPLE_RATE).toBeLessThanOrEqual(2);
        expect(s.length).toBeGreaterThan(SAMPLE_RATE * 0.04);
      });
      it("is deterministic and matches its pinned hash", () => {
        expect(hashSamples(renderKit(k.id))).toBe(hashSamples(s));
        expect(`${k.id}: "${hashSamples(s)}",`).toBe(`${k.id}: "${GOLDEN[k.id]}",`);
      });
      it("ends quietly (no click)", () => {
        expect(Math.abs(s[s.length - 1] as number)).toBeLessThan(0.02);
      });
    });
  }

  it("the seeded generator repeats and differs by seed", () => {
    const a = createRng(5);
    const b = createRng(5);
    const c = createRng(6);
    const xs = [a(), a(), a()];
    expect(xs).toEqual([b(), b(), b()]);
    expect(xs).not.toEqual([c(), c(), c()]);
    for (const x of xs) expect(x).toBeGreaterThanOrEqual(0);
  });
});
