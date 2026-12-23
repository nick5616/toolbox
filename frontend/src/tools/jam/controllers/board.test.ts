/** A controller's move goes the way a mouse's does: through the board, into the mixer and its log. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => ({
  ...(await orig<object>()),
  JamService: {
    BeginSession: vi.fn(() => new Promise(() => {})),
    SaveDefaultBindings: vi.fn(() => Promise.resolve()),
    NewDocument: vi.fn(() => new Promise(() => {})),
  },
}));

import "../bend";
import "../stage/controls";
import { control } from "../controls";
import { jamBoard, useJam } from "../store";
import { launchkeyBindings } from "./preset";
import * as c from "./store";

const sent: string[] = [];
type Input = { id: string; name: string; state: string; onmidimessage: ((e: { data: Uint8Array | null }) => void) | null };
const port: Input = { id: "1", name: "Launchkey Mini MK4 25 MIDI", state: "connected", onmidimessage: null };
const play = (...bytes: number[]) => port.onmidimessage!({ data: new Uint8Array(bytes) });
let release = () => {};

beforeAll(() => {
  const engine = {
    set: (t: string, k: string, v: number) => sent.push(`${t} ${k} ${v.toFixed(2)}`),
    setAt: (_: number, t: string, k: string, v: number) => sent.push(`${t} ${k} ${v.toFixed(2)}`),
    state: () => ({ sec: 0, playing: false, latency: 0 }),
    capture: () => () => {},
    onLog: () => () => {},
  };
  Object.assign(jamBoard(), { engine });
  useJam.setState({ channels: [1, 2].map((i) => ({ id: `c${i}`, name: i === 1 ? "drums" : "bass", path: `p${i}`, role: "", side: "a", gainDb: -6, bpm: 120, firstMs: 0, durationMs: 8000 })), bindings: [] });
  c.setRequestForTest(() => () => Promise.resolve({ inputs: { forEach: (cb: (i: Input) => void) => cb(port) }, onstatechange: null }));
});

beforeEach(async () => {
  release();
  useJam.setState({ bindings: [], values: {}, pending: {} });
  sent.length = 0;
  release = c.holdControllers(() => jamBoard().panic());
  await c.connect();
});

describe("the preset on the real board", () => {
  it("names only controls that exist", () => {
    for (const b of launchkeyBindings("x")) if (!b.control.startsWith("act:")) expect(control(b.control), b.control).toBeTruthy();
  });
  it("is offered to a Launchkey Mini with nothing learned, and plays through the mixer", () => {
    // connect() already saw the port
    expect(useJam.getState().bindings.some((b) => b.message === "cc:21:0")).toBe(true);
    // the knob starts below the fader and has to reach it
    play(0xb0, 21, 20);
    expect(sent).toEqual([]);
    play(0xb0, 21, 127);
    expect(sent.at(-1)).toBe("c1 gain 6.00");
    play(0x99, 37, 100);
    play(0x89, 37, 0);
    expect(sent.at(-1)).toBe("c2 mute 1.00");
  });
});

describe("learn", () => {
  it("takes a touch without doing it, then the next thing moved", async () => {
    useJam.setState({ bindings: [] });
    c.setLearning(true);
    jamBoard().toggle("c2", "mute");
    expect(sent).toEqual([]);
    expect(c.useControllers.getState().learning).toMatchObject({ step: "move", target: "c2", control: "mute" });
    play(0x90, 60, 90);
    play(0x80, 60, 0);
    const b = useJam.getState().bindings;
    expect(b).toMatchObject([{ control: "mute", target: "c2", message: "note:60:1", mode: "toggle", device: "launchkey mini mk4 25" }]);
    // the same pad learned again moves, and says what it gave up
    jamBoard().loop("a", 1);
    play(0x90, 60, 90);
    play(0x80, 60, 0);
    expect(useJam.getState().bindings).toMatchObject([{ control: "act:loop:1", target: "a" }]);
    expect(c.useControllers.getState().note?.text).toContain("not any more");
    expect(c.useControllers.getState().note?.undo).toHaveLength(1);
    c.setLearning(false);
    play(0x90, 60, 90);
    expect(sent.some((x) => x.startsWith("a loop"))).toBe(true);
  });
  it("holds freeze while the pad is down and lets go if the cable goes", () => {
    jamBoard().setBindings([{ id: "h", device: "", message: "note:70:1", control: "freeze.hold", target: "master", mode: "hold" }]);
    play(0x90, 70, 90);
    expect(sent.at(-1)).toContain("master/freeze.hold 1.00");
    release();
    expect(sent.at(-1)).toContain("master/freeze.hold 0.00");
  });
});
