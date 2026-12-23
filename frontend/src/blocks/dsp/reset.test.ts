/**
 * A device that has been used and reset() must sound exactly like a new one:
 * the mixer runs its devices before the first play and resets them there, and a
 * render starts with new ones.
 */
import { describe, expect, it } from "vitest";
import type { DspBlock, DspDevice } from "../live-audio/types";
import { DEVICES } from "./registry";

const SR = 48000;

function run(dev: DspDevice, params: number[], triggers: string[], blocks: number, seed: number): Float32Array {
  let s = seed;
  const rand = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296) * 2 - 1;
  const n = 128;
  const b: DspBlock = {
    n,
    in: { L: new Float32Array(n), R: new Float32Array(n) },
    out: { L: new Float32Array(n), R: new Float32Array(n) },
    aux: Array.from({ length: 2 }, () => ({ L: new Float32Array(n), R: new Float32Array(n) })),
    p: Float32Array.from(params),
    sec: 0,
    beat: 0,
    bpm: 120,
    playing: true,
    chord: [],
  };
  const out = new Float32Array(blocks * n);
  for (let k = 0; k < blocks; k++) {
    b.sec = (k * n) / SR;
    b.beat = b.sec * 2;
    const hit = Math.exp(-((b.beat * 2) % 1) * 9);
    for (let i = 0; i < n; i++) {
      const v = 0.4 * hit * Math.sin((2 * Math.PI * 220 * (k * n + i)) / SR) + 0.1 * rand() * hit;
      b.in.L[i] = v;
      b.in.R[i] = v * 0.8;
      for (const a of b.aux) a.L[i] = a.R[i] = v * 0.5;
    }
    if (k % 150 === 40) for (const t of triggers) dev.trigger?.(t, 0.6);
    dev.process(b);
    out.set(b.out.L.subarray(0, n), k * n);
  }
  return out;
}

describe("reset", () => {
  for (const def of DEVICES.values()) {
    for (const [label, pick] of [
      ["defaults", (p: (typeof def.params)[number]) => p.def],
      ["turned up", (p: (typeof def.params)[number]) => (p.scale === "int" || p.scale === "choice" || p.scale === "toggle" ? Math.round(p.min + (p.max - p.min) * 0.7) : p.min + (p.max - p.min) * 0.8)],
    ] as const) {
      it(`${def.id} forgets everything (${label})`, () => {
        const params = def.params.map(pick);
        const triggers = (def.triggers ?? []).map((t) => t.id);
        const fresh = def.create({ sampleRate: SR, seed: 7 });
        const used = def.create({ sampleRate: SR, seed: 7 });
        run(used, def.params.map((p) => p.max), triggers, 900, 99);
        used.reset();
        const a = run(fresh, params, triggers, 700, 3);
        const b = run(used, params, triggers, 700, 3);
        let worst = 0;
        let at = -1;
        for (let i = 0; i < a.length; i++) {
          const d = Math.abs(a[i]! - b[i]!);
          if (d > worst) (worst = d), (at = i);
        }
        expect({ worst, at: worst > 1e-6 ? at : -1 }).toEqual({ worst: expect.any(Number), at: -1 });
      });
    }
  }
});
