import { describe, expect, it } from "vitest";
import { buildBody, hitBody, STRIDE } from "./geometry";
import { REST, type BodyInput, type BodyStem, type BodyStemKind } from "./types";

const stem = (kind: BodyStemKind, id: string = kind, muted = false): BodyStem => ({ id, kind, level: 0.7, hit: 0.3, bright: 0.5, pitch: 0.5, history: Array.from({ length: 64 }, (_, i) => 0.3 + 0.6 * Math.abs(Math.sin(i / 5))), muted });
const all = [stem("vocals"), stem("drums"), stem("bass"), stem("music")];
const input = (over: Partial<BodyInput> = {}): BodyInput => ({ stems: all, pose: REST, time: 3, beat: 6.4, seed: 11, ...over });
const build = (i: BodyInput) => buildBody(i, 1000, 700);
const used = (i: BodyInput) => build(i).data.slice(0, build(i).count * STRIDE);

describe("the body", () => {
  it("is a pure function of its input", () => {
    expect(used(input())).toEqual(used(input()));
    expect(used(input({ seed: 12 }))).not.toEqual(used(input()));
    expect(used(input()).every(Number.isFinite)).toBe(true);
  });
  it("loses matter when a stem is muted", () => {
    const whole = build(input()).count;
    for (const s of all) {
      const muted = input({ stems: all.map((x) => (x === s ? { ...x, muted: true } : x)) });
      expect(build(muted).count, s.id).toBeLessThan(whole);
      expect(build(muted).organs.map((o) => o.stem)).not.toContain(s.id);
    }
    expect(build(input({ stems: [] })).light.power).toBe(0);
  });
  it("takes up to eight stems", () => {
    const many = input({ stems: [...all, ...Array.from({ length: 6 }, (_, i) => stem("other", `x${i}`))] });
    expect(build(many).organs.length).toBe(8);
  });
  it("can be found by hand, organ by organ", () => {
    const m = build(input({ pose: { ...REST, split: 1 } }));
    const voice = m.organs.find((o) => o.stem === "vocals")!;
    expect(hitBody(m, voice.x, voice.y)).toBe("vocals");
    expect(hitBody(m, 2, 2)).toBeNull();
    // pulled apart, the voice is left of the middle and the band right of it
    expect(voice.x).toBeLessThan(500);
    expect(m.organs.find((o) => o.stem === "bass")!.x).toBeGreaterThan(500);
  });
  it("answers the gestures", () => {
    expect(build(input({ pose: { ...REST, lift: 1 } })).light.y).toBeLessThan(build(input()).light.y);
    expect(build(input({ pose: { ...REST, shake: 1 } })).count).toBeGreaterThan(build(input()).count);
    expect(build(input({ pose: { ...REST, impact: 1 } })).light.power).toBeGreaterThan(build(input()).light.power - 1e-9);
  });
});
