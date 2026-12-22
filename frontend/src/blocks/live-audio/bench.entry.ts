/**
 * The benchmark itself. bench.test.ts bundles this and runs it in a clean Node,
 * so the timing is of the code as shipped.
 */
import { BoardCore } from "./core";
import { clip, insert, lane, loopSound, plan } from "./fixtures";
import type { SoundPlan } from "./types";

const SR = 48000;
const names = ["drums", "bass", "chords", "lead", "pad", "voice", "kick", "hat"];

const board = (heavy: string[]): SoundPlan =>
  plan(
    names.map((n, i) =>
      lane(n, [clip(n, 600, { loopSec: 8 })], {
        side: i < 4 ? "a" : "b",
        gainDb: -9,
        inserts: [insert(`eq${i}`, "eq3", { low: -3 }), insert(`f${i}`, "filter", { amount: -0.3 }), ...(heavy[i] ? [insert(`h${i}`, heavy[i]!)] : [])],
      }),
    ),
    600,
  );

function share(p: SoundPlan, seconds: number): number {
  const buffers = new Map(names.map((n, i) => [n, loopSound(n, 8, SR, i + 1, 110 * (1 + i / 3))]));
  const core = new BoardCore(SR, { safety: true });
  core.setPlan(p, buffers);
  core.play();
  const L = new Float32Array(128);
  const R = new Float32Array(128);
  const run = (n: number) => {
    for (let i = 0; i < n; i++) core.process(L, R, 128);
  };
  run(600); // warm the compiler
  if (core.meterList().length !== p.lanes.reduce((n, l) => n + l.inserts.length, 0)) throw new Error("a device is missing");
  const blocks = Math.round((seconds * SR) / 128);
  const t = performance.now();
  run(blocks);
  return (performance.now() - t) / ((blocks * 128 * 1000) / SR);
}

export function run(): Record<string, number> {
  share(board(["reverb", "echo"]), 2);
  return {
    plain: share(plan(names.map((n) => lane(n, [clip(n, 600, { loopSec: 8 })])), 600), 6),
    strips: share(board([]), 6),
    heavy: share(board(["reverb", "reverb", "echo", "echo", "stutter", "gate", "width", "limiter"]), 6),
    varispeed: share({ ...board([]), events: [{ sec: 0, target: "master", control: "tempo", value: 1.09, glide: 0 }] }, 6),
  };
}
