/** Songs keep to the beat of whoever drives, on the real board with a clock for a mixer. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<object>()),
  JamService: { BeginSession: vi.fn(() => new Promise(() => {})), NewDocument: vi.fn(() => new Promise(() => {})) },
}));

import "./stage/controls";
import { useJam, JamBoard } from "./store";

const BAR = 2; // 120
let now = 0;
let queue: Array<{ at: number; target: string; control: string; value: number }> = [];
let board: JamBoard;
type Inside = {
  heard(e: object): void;
  everyBar(): void;
  tracks: Map<string, object>;
  deckSec(id: string): number;
};
const inside = () => board as unknown as Inside;
/** How far a song's first beat is from the bar line, seconds. */
const out = (id: string) => ((inside().deckSec(id) - now + BAR * 1000.5) % BAR) - BAR / 2;

const stream = (id: string) => ({ id, name: id, color: "#fff", fader: 1, muted: false, key: "", free: false, nudge: 0 });
const parts = (bars: number) => [0, 8, 16, 24].filter((b) => b < bars).map((bar) => ({ id: `s${bar}`, name: "Full", bar, bars: 8, energy: 1 }));

beforeEach(() => {
  now = 0.1;
  queue = [];
  board = new JamBoard();
  const engine = {
    set: (target: string, control: string, value: number) => inside().heard({ sec: now, target, control, value }),
    setAt: (at: number, target: string, control: string, value: number) => queue.push({ at, target, control, value }),
    state: () => ({ sec: now, playing: true, latency: 0 }),
    capture: () => () => {},
    onLog: () => () => {},
    cue: () => {},
  };
  Object.assign(board, { engine });
  const channels = ["a", "b"].flatMap((side) => ["drums", "lead-vocal"].map((role) => ({ id: `${side}-${role}`, name: role, path: `/${side}/${role}.wav`, role, side, gainDb: 0, bpm: 120, firstMs: 0, durationMs: 64_000 })));
  for (const c of channels) inside().tracks.set(c.path, { turns: [], energy: Array.from({ length: 32 }, (_, i) => (c.id === "b-lead-vocal" && i < 16 ? 0 : 1)), bpm: 120, firstMs: 0, durationMs: 64_000, loudness: -18, key: "", hits: [], hitsAmt: [], barsMs: [], grid: {} });
  useJam.setState({ channels, streams: [stream("a"), stream("b")], sections: { a: parts(32), b: parts(32) }, values: {}, pending: {}, playing: true, tempoBpm: 120, strict: false, snap: "beat", places: {}, sync: {} });
});

function run(bars: number): void {
  for (let i = 0; i < bars * 20; i++) {
    now += BAR / 20;
    for (const e of queue.filter((x) => x.at <= now)) inside().heard({ sec: e.at, target: e.target, control: e.control, value: e.value });
    queue = queue.filter((x) => x.at > now);
    inside().everyBar();
  }
}

describe("every song on the beat", () => {
  it("brings a song that was thrown off the beat back at the next bars", () => {
    run(2);
    board.jump("b", 1);
    run(0.4);
    expect(Math.abs(out("b"))).toBeCloseTo(0.5, 2);
    run(2);
    expect(out("b")).toBeCloseTo(0, 2);
    expect(Object.values(useJam.getState().sync).sort()).toEqual(["drives", "locked"]);
  });
  it("leaves one that was let go where she puts it, until Sync is pressed", () => {
    run(2);
    const id = useJam.getState().sync.b === "drives" ? "a" : "b";
    board.setSync(id, false);
    board.jump(id, 1);
    run(4);
    expect(Math.abs(out(id))).toBeCloseTo(0.5, 2);
    board.setSync(id, true);
    run(2);
    expect(out(id)).toBeCloseTo(0, 2);
  });
  it("keeps a nudge", () => {
    run(2);
    const id = useJam.getState().sync.b === "drives" ? "a" : "b";
    board.nudge(id, 0.5);
    run(3);
    expect(Math.abs(out(id))).toBeCloseTo(0.5, 2);
    run(6);
    expect(Math.abs(out(id))).toBeCloseTo(0.5, 2);
  });
  it("takes a voice she reaches for to where it sings, on the phrase", () => {
    run(2);
    expect(board.streamAt("b").bar).toBeLessThan(5);
    board.setWant("b-lead-vocal", 0.3);
    board.setWant("b-lead-vocal", 1);
    run(3);
    const b = board.streamAt("b").bar;
    expect(b).toBeGreaterThanOrEqual(16);
    expect(b % 8).toBe(board.streamAt("a").bar % 8);
    expect(out("b")).toBeCloseTo(0, 2);
    expect(useJam.getState().places["b-lead-vocal"]).toBe("on");
  });
  it("stops and comes back on the beat", () => {
    run(2);
    board.playStream("b", false);
    run(3.3);
    board.playStream("b", true);
    run(2);
    expect(out("b")).toBeCloseTo(0, 2);
  });
});
