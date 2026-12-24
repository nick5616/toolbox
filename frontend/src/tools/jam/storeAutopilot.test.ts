import { describe, expect, it } from "vitest";
import type { Candidate } from "./autopilot";
import type { Queued } from "./mix/types";
import { AutoDj, type Desk, type Going } from "./storeAutopilot";

/** A board that only counts: one song in front, a bar at a time. */
function fake(names: string[]) {
  const state = {
    going: { on: false, turn: "short", next: "", bars: -1, ready: false, waiting: false, alone: false } as Going,
    bar: 0,
    since: 0,
    lead: "a",
    on: names[0]!,
    queue: [] as Queued[],
    moves: [] as Array<[string, number]>,
    tried: [] as string[],
    broken: new Set<string>(),
    history: [names[0]!],
  };
  const all: Candidate[] = names.map((n) => ({ id: n, name: n, paths: [n], bpm: 120, key: "" }));
  const desk: Desk = {
    going: () => state.going,
    show: (p) => (state.going = { ...state.going, ...p }),
    playing: () => true,
    bar: () => state.bar,
    leader: () => state.lead,
    place: () => ({ bar: (state.bar - state.since) % 64, bars: 64 }),
    parts: () => [],
    fading: () => false,
    fadeBars: () => 4,
    queue: () => state.queue,
    songs: async (skip) => all.filter((c) => c.id !== state.on && !skip.has(c.paths[0]!)),
    history: () => state.history,
    now: () => ({ bpm: 120, key: "" }),
    ready: async (paths) => {
      state.tried.push(paths[0]!);
      if (state.broken.has(paths[0]!)) throw new Error("gone");
    },
    bring: async (song, _fade, at) => {
      state.moves.push([song.name, at]);
      state.queue = state.queue.filter((q) => q.id !== song.id);
      state.history.push(song.name);
      state.on = song.name;
      state.since = at;
      state.lead = state.lead === "a" ? "b" : "a";
      return state.lead;
    },
  };
  const dj = new AutoDj(desk);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const run = async (bars: number) => {
    for (let i = 0; i < bars; i++) {
      state.bar++;
      dj.look();
      await settle();
    }
  };
  return { state, dj, run, settle };
}

describe("keep it going", () => {
  it("brings songs in on their turn, going round those there are", async () => {
    const t = fake(["one", "two", "three"]);
    t.dj.start(3);
    await t.run(90);
    expect(t.state.moves.length).toBeGreaterThanOrEqual(5);
    for (const [, at] of t.state.moves) expect(at % 8).toBe(0);
    const names = t.state.moves.map((m) => m[0]);
    names.forEach((n, i) => expect(n).not.toBe(names[i - 1] ?? "one"));
    expect(new Set(names).size).toBe(3);
  });
  it("takes her queue first", async () => {
    const t = fake(["one", "two", "three", "four"]);
    t.state.queue = [{ id: "q1", name: "hers", paths: ["hers"], ready: true }];
    t.dj.start(1);
    await t.run(20);
    expect(t.state.moves[0]).toEqual(["hers", 16]);
  });
  it("waits a whole turn when she does something", async () => {
    const t = fake(["one", "two"]);
    t.dj.start(1);
    await t.run(12);
    t.dj.touched();
    expect(t.state.going.waiting).toBe(true);
    await t.run(8);
    expect(t.state.moves).toEqual([]);
    await t.run(12);
    expect(t.state.moves).toHaveLength(1);
    expect(t.state.moves[0]![1]).toBeGreaterThanOrEqual(12 + 16);
    expect(t.state.going.waiting).toBe(false);
  });
  it("goes on waiting when her hand moves while a song is on its way", async () => {
    const t = fake(["one", "two"]);
    t.dj.start(1);
    await t.run(13);
    t.state.bar++;
    t.dj.look();
    t.dj.touched();
    await t.settle();
    expect(t.state.moves).toHaveLength(1);
    expect(t.state.going.waiting).toBe(true);
  });
  it("skips a broken song and never tries it again", async () => {
    const t = fake(["one", "two", "three"]);
    t.state.broken.add("two");
    t.dj.start(1);
    await t.run(100);
    expect(t.state.moves.map((m) => m[0])).not.toContain("two");
    expect(t.state.tried.filter((x) => x === "two").length).toBeLessThanOrEqual(1);
    expect(t.state.moves.length).toBeGreaterThan(2);
  });
  it("stays with the only song, and does nothing once off", async () => {
    const t = fake(["one"]);
    t.dj.start(1);
    await t.run(40);
    expect(t.state.moves).toEqual([]);
    expect(t.state.going.alone).toBe(true);
    const u = fake(["one", "two"]);
    u.dj.start(1);
    await u.run(4);
    u.dj.stop();
    await u.run(40);
    expect(u.state.moves).toEqual([]);
    expect(u.state.going).toMatchObject({ on: false, next: "" });
  });
});
