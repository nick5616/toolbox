import { describe, expect, it } from "vitest";
import { buildBody, STRIDE } from "./geometry";
import { assign, dnaFromBody, grow, parseKey, PLANS, type GrowStem, type SoundBodyData } from "./genome";
import { REST, type BodyStem, type BodyStemKind } from "./types";

/** A sound body as arrange.prepare would write it, made from one number. */
const sound = (seed: number, over: Partial<SoundBodyData> = {}): SoundBodyData => {
  const wave = (n: number, f: number) => { const base = ((seed * 7919 + Math.round(f * 100) * 31) % 97) / 97; return Array.from({ length: n }, (_, i) => Math.max(0, Math.min(1, base + 0.3 * Math.sin(i * f + seed)))); };
  return { durationMs: 8000, envelope: wave(512, 0.07), brightness: wave(128, 0.11), noise: wave(128, 0.3), pitch: wave(128, 0.05), low: wave(128, 0.02), high: wave(128, 0.4), onsets: Array.from({ length: 10 + (seed % 30) }, (_, i) => i * 250), gait: wave(16, 1.7), seed: seed * 2654435761, ...over };
};
const kinds: BodyStemKind[] = ["drums", "bass", "vocals", "music"];
const song = (n: number): GrowStem[] => kinds.map((kind, i) => ({ id: `c${i}`, kind, dna: dnaFromBody(sound(n * 10 + i)) }));
const playing = (stems: GrowStem[]): BodyStem[] => stems.map((s) => ({ id: s.id, kind: s.kind, level: 0.6, hit: 0.2, bright: 0.5, pitch: 0.5, history: Array.from({ length: 64 }, (_, i) => 0.5 + 0.4 * Math.sin(i / 4)) }));

describe("what it grows from", () => {
  it("is the same animal from the same files, whatever order they arrive in", () => {
    const a = grow(song(3), { tempoBpm: 110, key: "D minor" });
    const b = grow([...song(3)].reverse(), { tempoBpm: 110, key: "D minor" });
    expect(b).toEqual(a);
  });
  it("makes plainly different animals from different songs", () => {
    const all = Array.from({ length: 40 }, (_, i) => grow(song(i), { tempoBpm: 80 + (i % 9) * 12 }));
    expect(new Set(all.map((g) => g.plan)).size).toBeGreaterThanOrEqual(5);
    expect(new Set(all.map((g) => g.palette.name)).size).toBeGreaterThanOrEqual(6);
    expect(new Set(all.map((g) => g.limbs.kind)).size).toBeGreaterThanOrEqual(3);
  });
  it("gives every stem its own organ, and unnamed loops still make a whole one", () => {
    const loops = song(2).map((s) => ({ ...s, kind: "other" as const }));
    expect(assign(loops, 1).map((o) => o.system)).toEqual(["mantle", "plates", "heart", "limbs"]);
    const eight = [...song(2), ...song(5).map((s) => ({ ...s, id: `x${s.id}`, kind: "other" as const }))];
    const organs = assign(eight, 1);
    expect(new Set(organs.map((o) => o.stem)).size).toBe(8);
    expect(new Set(organs.map((o) => o.system)).size).toBe(8);
  });
  it("reads keys", () => {
    expect(parseKey("F# minor")).toEqual({ root: 6, minor: true });
    expect(parseKey("Bbmaj7")).toEqual({ root: 10, minor: false });
    expect(parseKey("")).toBeNull();
  });
});

describe("every body plan", () => {
  for (const plan of PLANS) {
    it(`${plan}: builds finite triangles on the stage, and muting a stem removes its matter`, () => {
      const stems = song(7);
      const genome = { ...grow(stems, { tempoBpm: 100 }), plan };
      const build = (muted: string) => buildBody({ stems: playing(stems).map((s) => ({ ...s, muted: s.id === muted })), pose: REST, time: 4.2, beat: 7.3, seed: 1, genome }, 1100, 600);
      const whole = build("");
      const count = whole.count;
      expect(whole.data.subarray(0, count * STRIDE).every(Number.isFinite)).toBe(true);
      expect(count).toBeGreaterThan(8000);
      expect(count).toBeLessThan(110_000);
      expect(whole.bounds.x0).toBeGreaterThan(0);
      expect(whole.bounds.x1).toBeLessThan(1100);
      for (const s of stems) expect(build(s.id).count, s.id).toBeLessThan(count);
    });
  }
});
