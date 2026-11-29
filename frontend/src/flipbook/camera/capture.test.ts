import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startInterval } from "./capture";
import { FakeDocument } from "./fakeMedia";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});
afterEach(() => vi.useRealTimers());

describe("interval timer", () => {
  it("fires on a fixed schedule even when each capture takes time (no drift)", async () => {
    const at: number[] = [];
    const t = startInterval(
      2,
      100,
      async () => {
        at.push(Date.now());
        await new Promise((r) => setTimeout(r, 700)); // a slow capture
      },
      { doc: new FakeDocument().asDocument() },
    );
    await vi.advanceTimersByTimeAsync(10_000);
    expect(at).toEqual([2000, 4000, 6000, 8000, 10000]);
    t.stop();
  });

  it("counts shots, reports remaining, and stops at max", async () => {
    const shots: number[] = [];
    const t = startInterval(1, 3, () => void shots.push(Date.now()), { doc: new FakeDocument().asDocument() });
    expect(t.remaining()).toBe(1000);
    await vi.advanceTimersByTimeAsync(400);
    expect(t.remaining()).toBe(600);
    await vi.advanceTimersByTimeAsync(5000);
    expect(shots).toEqual([1000, 2000, 3000]);
    expect(t.shots).toBe(3);
    expect(t.remaining()).toBe(0);
  });

  it("stop() ends it", async () => {
    let n = 0;
    const t = startInterval(1, 10, () => void n++, { doc: new FakeDocument().asDocument() });
    await vi.advanceTimersByTimeAsync(1500);
    t.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(n).toBe(1);
    expect(t.remaining()).toBe(0);
  });

  it("pauses while the window is hidden and doesn't make up missed shots", async () => {
    const doc = new FakeDocument();
    const at: number[] = [];
    const t = startInterval(1, 100, () => void at.push(Date.now()), { doc: doc.asDocument() });
    await vi.advanceTimersByTimeAsync(2500); // shots at 1000, 2000
    doc.setVisibility("hidden");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(at).toEqual([1000, 2000]);
    doc.setVisibility("visible"); // now = 12500: next a full period later
    await vi.advanceTimersByTimeAsync(1000);
    expect(at).toEqual([1000, 2000, 13500]);
    t.stop();
    expect(doc.listeners()).toBe(0);
  });

  it("stops if a capture throws", async () => {
    let n = 0;
    const t = startInterval(
      1,
      10,
      () => {
        n++;
        throw new Error("boom");
      },
      { doc: new FakeDocument().asDocument() },
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(n).toBe(1);
    expect(t.remaining()).toBe(0);
  });

  it("clamps the period to 1–60 s and the count to 1–999", async () => {
    const t = startInterval(0, 5000, () => undefined, { doc: new FakeDocument().asDocument() });
    expect(t.remaining()).toBe(1000);
    t.stop();
    const u = startInterval(600, 1, () => undefined, { doc: new FakeDocument().asDocument() });
    expect(u.remaining()).toBe(60_000);
    u.stop();
  });
});
