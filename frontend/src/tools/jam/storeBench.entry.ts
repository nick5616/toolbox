/** Jam's board timed as shipped (storeBench.test.mjs bundles this and runs it in a clean Node). */
import { BoardCore } from "@/blocks/live-audio/core";
import { loopSound } from "@/blocks/live-audio/fixtures";
import { planOf, type Board } from "./storePlan";

const SR = 48000;
const roles = ["drums", "bass", "music", "lead-vocal", "drums", "bass", "music", "lead-vocal"];
const board: Board = {
  channels: roles.map((role, i) => ({ id: `c${i + 1}`, name: role, path: `c${i + 1}`, side: i < 4 ? "a" : "b", gainDb: -9, bpm: 120, firstMs: 0, durationMs: 8000, role })),
  tempoBpm: 120,
  values: {},
  chords: [{ sec: 0, notes: [50, 57, 60, 65] }],
  seed: 3,
};

type Set = [string, string, number];
const geode: Set[] = [["master", "master/geode.off", 0], ["master", "master/geode.crack", 0.7]];
const bend: Set[] = [
  ["master", "*/trade.on", 1],
  ["master", "master/tension.off", 0],
  ["master", "master/tension.amount", 80],
  ["master", "master/memory.amount", 0.6],
  ["c3", "c3/groove.off", 0],
  ["c3", "c3/groove.amount", 0.8],
  ["c1", "c1/density.amount", -0.5],
];

function share(sets: Set[], freeze: boolean, seconds = 6): number {
  const buffers = new Map(board.channels.map((c, i) => [c.id, loopSound(c.id, 8, SR, i + 1, 90 * (i + 1.5))]));
  const core = new BoardCore(SR, { safety: true });
  core.setPlan(planOf(board), buffers);
  core.play();
  for (const [target, control, value] of sets) core.set(target, control, value);
  const L = new Float32Array(128);
  const R = new Float32Array(128);
  const run = (n: number) => {
    for (let i = 0; i < n; i++) core.process(L, R, 128);
  };
  run(900); // warm the compiler
  if (freeze) core.set("master", "master/freeze.hold", 1);
  run(100);
  const blocks = Math.round((seconds * SR) / 128);
  const t = performance.now();
  run(blocks);
  return (performance.now() - t) / ((blocks * 128 * 1000) / SR);
}

export function run(): Record<string, number> {
  share([...geode, ...bend], true, 2);
  return {
    board: share([], false),
    geode: share(geode, false),
    bend3: share([...geode, ...bend.slice(0, 4)], false),
    all: share([...geode, ...bend], true),
    bendOnly: share(bend, true),
  };
}
