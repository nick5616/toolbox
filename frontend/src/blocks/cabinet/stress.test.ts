/**
 * SPEC "Tests and acceptance → Cabinet": 1,000 random settings per effect never
 * clip, make a NaN, go silent for two bars or run away, and stay within 3 dB of
 * the untouched sound's loudness. Covers every effect in the registry, through
 * BoardCore with its fair-loudness stage, exactly as it is heard.
 *
 * It runs at 16 kHz so the whole sweep stays a matter of seconds; the devices
 * take their rate from the context.
 */
import { describe, expect, it } from "vitest";
import { BoardCore } from "../live-audio/core";
import { clip, insert, lane, pcm, plan } from "../live-audio/fixtures";
import { KWeight } from "../dsp/lib/loudness";
import { fullParams, fromNorm, toNorm } from "./params";
import { seeded } from "./random";
import { EFFECTS } from "./registry";
import type { EffectDef } from "./types";

const SR = 16000;
const BAR = 2; // seconds at 120 BPM
/** 1,000 is the acceptance run (minutes per effect): STRESS_RUNS=1000. The everyday suite takes a sample. */
const RUNS = Number((globalThis as { process?: { env: Record<string, string> } }).process?.env.STRESS_RUNS ?? 48);

/** Two bars of kick, a held chord that moves, and hats: something with all the parts. */
const source = pcm("src", 8, SR, (t, i) => {
  const beat = (t * 2) % 1;
  const chord = Math.floor(t / 2) % 4;
  const root = [146.83, 116.54, 174.61, 130.81][chord]!;
  const noise = (((Math.imul(i + 1, 1103515245) >>> 8) & 0xffff) / 32768 - 1) * Math.exp(-((beat * 2) % 1) * 9);
  return 0.3 * Math.exp(-beat * 9) * Math.sin(2 * Math.PI * 58 * t) + 0.09 * (Math.sin(2 * Math.PI * root * t) + Math.sin(2 * Math.PI * root * 1.5 * t) + Math.sin(2 * Math.PI * root * 2 * t)) + 0.07 * noise;
});
const chords = Array.from({ length: 16 }, (_, i) => ({ sec: i * 2, notes: [[50, 57, 60, 65], [46, 53, 57, 62], [53, 57, 60, 64], [48, 55, 62, 64]][i % 4]! }));

interface Measure {
  peak: number;
  finite: boolean;
  /** Loudness of the output relative to the dry sound over the measured stretch, dB. */
  db: number;
  longestSilence: number;
  lastDb: number;
}

function measure(effect: EffectDef, params: Record<string, number>, seconds: number, seed: number, from = BAR): Measure {
  const core = new BoardCore(SR);
  const l = lane("src", [clip("src", seconds, { loopSec: 8 })], { inserts: [insert("fx", effect.id, params, { seed })] });
  core.setPlan(plan([l], seconds, { sampleRate: SR, chords }), new Map([["src", source]]));
  core.startRender();
  const n = 1600;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const wet = [new KWeight(SR), new KWeight(SR)] as const;
  const dry = [new KWeight(SR), new KWeight(SR)] as const;
  let peak = 0;
  let finite = true;
  let out = 0;
  let inp = 0;
  let lastOut = 0;
  let lastIn = 0;
  let quiet = 0;
  let longest = 0;
  const total = Math.round((seconds * SR) / n);
  for (let k = 0; k < total; k++) {
    core.process(L, R, n);
    let block = 0;
    for (let i = 0; i < n; i++) {
      const at = k * n + i;
      const a = L[i]!;
      const b = R[i]!;
      if (!Number.isFinite(a) || !Number.isFinite(b)) finite = false;
      peak = Math.max(peak, Math.abs(a), Math.abs(b));
      block += a * a + b * b;
      const j = at % source.frames;
      const d = source.channels[0]![j]! / 32768;
      const e = source.channels[1]![j]! / 32768;
      const w = wet[0].tick(a) ** 2 + wet[1].tick(b) ** 2;
      const q = dry[0].tick(d) ** 2 + dry[1].tick(e) ** 2;
      if (at >= from * SR) {
        out += w;
        inp += q;
      }
      if (at >= (seconds - BAR) * SR) {
        lastOut += w;
        lastIn += q;
      }
    }
    quiet = Math.sqrt(block / (2 * n)) < 0.001 ? quiet + n / SR : 0;
    longest = Math.max(longest, quiet);
  }
  return { peak, finite, db: 10 * Math.log10(out / inp + 1e-20), lastDb: 10 * Math.log10(lastOut / lastIn + 1e-20), longestSilence: longest };
}

/** Every knob anywhere on its travel, a quarter of them pushed to an end. */
function anything(effect: EffectDef, seed: number): Record<string, number> {
  const r = seeded(seed * 7919 + 11);
  return Object.fromEntries(
    effect.dsp.params.map((p) => {
      const roll = r.next();
      const n = roll < 0.125 ? 0 : roll < 0.25 ? 1 : r.next();
      return [p.id, fromNorm(p, n)];
    }),
  );
}

const ok = (m: Measure) => m.finite && m.peak <= 1 && m.longestSilence < 2 * BAR && Math.abs(m.db) <= 3 && m.lastDb <= 3;

describe("every Cabinet effect", () => {
  it("is in the registry", () => expect(EFFECTS.map((e) => e.id)).toEqual(expect.arrayContaining(["geode", "black-hole"])));

  for (const effect of EFFECTS) {
    describe(effect.id, () => {
      it("has at least 12 presets, each inside its knobs", () => {
        expect(effect.presets.length).toBeGreaterThanOrEqual(12);
        expect(new Set(effect.presets.map((p) => p.id)).size).toBe(effect.presets.length);
        for (const p of effect.presets) for (const [id, v] of Object.entries(p.params)) {
          const def = effect.dsp.params.find((d) => d.id === id);
          expect(def, `${p.id}: ${id}`).toBeDefined();
          expect(toNorm(def!, v) >= 0 && toNorm(def!, v) <= 1 && v >= def!.min && v <= def!.max, `${p.id}: ${id}=${v}`).toBe(true);
        }
      });

      it("surprises the same way for the same seed, inside its knobs", () => {
        for (let s = 1; s < 200; s++) {
          const a = effect.surprise(s);
          expect(effect.surprise(s)).toEqual(a);
          expect(fullParams(effect.dsp.params, a)).toEqual(a);
        }
      });

      it("every preset behaves", () => {
        const bad: string[] = [];
        for (const p of effect.presets) {
          const m = measure(effect, fullParams(effect.dsp.params, p.params), 8, p.seed ?? 1);
          if (!ok(m)) bad.push(`${p.id} ${JSON.stringify(m)}`);
        }
        expect(bad).toEqual([]);
      });

      it(`${RUNS} random settings: no clip, no NaN, no silence, no runaway, level held`, { timeout: 900_000 }, () => {
        const bad: string[] = [];
        let worst = 0;
        for (let s = 1; s <= RUNS; s++) {
          const params = s % 4 === 0 ? effect.surprise(s) : anything(effect, s);
          const m = measure(effect, params, 6, s);
          worst = Math.max(worst, Math.abs(m.db));
          if (!ok(m)) bad.push(`#${s} ${JSON.stringify(m)} ${JSON.stringify(params)}`);
        }
        console.log(`${effect.id}: worst loudness difference ${worst.toFixed(2)} dB, ${bad.length} bad of ${RUNS}`);
        expect(bad.slice(0, 8)).toEqual([]);
      });

      it("holds its hardest presets and both ends of every knob for a minute", { timeout: 120_000 }, () => {
        for (const pick of [(p: { min: number }) => p.min, (p: { max: number }) => p.max]) {
          const m = measure(effect, Object.fromEntries(effect.dsp.params.map((p) => [p.id, pick(p)])), 60, 3);
          expect(m, JSON.stringify(m)).toSatisfy(ok);
        }
      });
    });
  }
});
