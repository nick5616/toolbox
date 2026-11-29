import { afterEach, describe, expect, it } from "vitest";
import { getStats, noteDroppedFrame, noteStrokeLatency, resetStats, setDecodeAhead, setStatsEnabled, statsEnabled, subscribeStats } from "./stats";

afterEach(() => {
  setStatsEnabled(false);
  resetStats();
});

describe("flipbook stats", () => {
  it("counts nothing while disabled", () => {
    setStatsEnabled(false);
    resetStats();
    noteDroppedFrame();
    setDecodeAhead(12);
    noteStrokeLatency(3);
    expect(getStats()).toEqual({ decodeAhead: 0, droppedFrames: 0, lastStrokeMs: 0 });
  });

  it("tracks decode-ahead, dropped frames and stroke latency and tells subscribers", () => {
    setStatsEnabled(true);
    expect(statsEnabled()).toBe(true);
    resetStats();
    const seen: number[] = [];
    const off = subscribeStats((s) => seen.push(s.droppedFrames));
    setDecodeAhead(30);
    noteDroppedFrame();
    noteDroppedFrame();
    noteStrokeLatency(7.5);
    expect(getStats()).toEqual({ decodeAhead: 30, droppedFrames: 2, lastStrokeMs: 7.5 });
    const n = seen.length;
    setDecodeAhead(30); // unchanged: no notification
    expect(seen.length).toBe(n);
    off();
    noteDroppedFrame();
    expect(seen.length).toBe(n);
  });

  it("replaces the snapshot object only when something changes", () => {
    setStatsEnabled(true);
    resetStats();
    const a = getStats();
    expect(getStats()).toBe(a);
    noteDroppedFrame();
    expect(getStats()).not.toBe(a);
  });
});
