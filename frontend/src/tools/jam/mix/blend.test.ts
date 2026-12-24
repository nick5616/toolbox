import { describe, expect, it } from "vitest";
import { blend, clashes, faderDb, type BlendInput, type BlendStem } from "./blend";

const roles = ["drums", "bass", "music", "lead-vocal"];
function mix(faders: number[], opts: Partial<BlendInput> = {}): BlendInput {
  const streams = faders.map((fader, i) => ({ id: `s${i}`, name: `Song ${i}`, fader }));
  const stems: BlendStem[] = streams.flatMap((s) => roles.map((role) => ({ id: `${s.id}-${role}`, stream: s.id, name: role, role, level: -14, now: 1, key: "", held: false })));
  return { streams, stems, strict: false, phrase: 0, ...opts };
}
/** A stem's output in dB, as the mixer would make it (the low cut aside). */
const out = (m: BlendInput, id: string): number => {
  const stem = m.stems.find((s) => s.id === id)!;
  const f = m.streams.find((s) => s.id === stem.stream)!.fader;
  return f <= 0 ? -120 : faderDb(f) + (blend(m).pulls[id]?.db ?? 0);
};
/** The whole mix in dB against one song at full. */
const total = (m: BlendInput): number => {
  const b = blend(m);
  let p = 0;
  for (const s of m.stems) {
    const f = m.streams.find((x) => x.id === s.stream)!.fader;
    const low = b.pulls[s.id]?.low ?? 0;
    const lows: Record<string, number> = { bass: 0.7, drums: 0.4, music: 0.15 };
    if (f > 0) p += 0.25 * 10 ** ((faderDb(f) + (b.pulls[s.id]?.db ?? 0)) / 10) * (1 - (lows[s.role] ?? 0) * low);
  }
  return 10 * Math.log10(p);
};

describe("blend", () => {
  it("leaves one song alone, and everything when strict", () => {
    expect(blend(mix([0.7, 0, 0])).pulls).toEqual({});
    expect(blend(mix([1, 1, 1], { strict: true })).pulls).toEqual({});
  });

  it("keeps about equal loudness whatever the faders", () => {
    for (const rest of [[1], [1, 1], [1, 1, 1, 1, 1, 1, 1], [0.6, 0.3]])
      for (let v = 0; v <= 1.001; v += 0.05) expect(Math.abs(total(mix([v, ...rest])) - faderDb(Math.max(v, ...rest)))).toBeLessThan(1.5);
  });

  it("is continuous, never turns a rising stem down or the others up", () => {
    for (const phrase of [0, 1, 2, 3])
      for (const rest of [[1], [1, 0.6, 0.3], [0.5, 0.5]]) {
        const ids = mix([0, ...rest], { phrase }).stems.map((s) => s.id);
        let was = new Map(ids.map((id) => [id, out(mix([0.02, ...rest], { phrase }), id)]));
        for (let v = 0.04; v <= 1.001; v += 0.02) {
          const m = mix([v, ...rest], { phrase });
          for (const id of ids) {
            const now = out(m, id);
            const d = now - was.get(id)!;
            if (id.startsWith("s0-")) expect(d, `${id} at ${v} rest ${rest}`).toBeGreaterThan(-0.05);
            else {
              expect(d, `${id} at ${v} rest ${rest} phrase ${phrase}`).toBeLessThan(0.5);
              expect(d).toBeGreaterThan(-6);
            }
            was.set(id, now);
          }
        }
      }
  });

  it("trades voices and keeps one bass, by phrase", () => {
    for (const phrase of [0, 1]) {
      const b = blend(mix([1, 1], { phrase }));
      const voices = ["s0", "s1"].map((s) => b.pulls[`${s}-lead-vocal`]?.db ?? 0);
      expect(Math.max(...voices) - Math.min(...voices)).toBeGreaterThan(10);
      const lows = ["s0", "s1"].map((s) => b.pulls[`${s}-bass`]?.low ?? 0);
      expect(Math.min(...lows)).toBeLessThan(0.15);
      expect(Math.max(...lows)).toBeGreaterThan(0.85);
    }
  });

  it("only ducks a voice while the other sings, and leaves held stems alone", () => {
    const m = mix([0.5, 1]);
    const quiet = { ...m, stems: m.stems.map((s) => (s.id === "s1-lead-vocal" ? { ...s, now: 0 } : s)) };
    expect(blend(quiet).pulls["s0-lead-vocal"]!.db).toBeGreaterThan(blend(m).pulls["s0-lead-vocal"]!.db + 8);
    const held = { ...m, stems: m.stems.map((s) => (s.id === "s0-bass" ? { ...s, held: true } : s)) };
    expect(blend(held).pulls["s0-bass"]).toBeUndefined();
    expect(blend(m).pulls["s0-lead-vocal"]!.why).toContain("Song 1");
  });

  it("knows which keys fight", () => {
    expect(clashes("C major", "A minor")).toBe(false);
    expect(clashes("C major", "F# major")).toBe(true);
  });
});
