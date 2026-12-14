import { describe, expect, it } from "vitest";
import { WorkbenchStatus, type WorkbenchCard } from "@/lib/api";
import { baseName, formatClock, formatDuration, formatNumber, isPicture, metricStats, parseReading, sessionMs, sessionRunning, sinceText, sortCards, sparkline, statusLabel } from "./logic";

const card = (over: Partial<WorkbenchCard>): WorkbenchCard => ({
  id: "x", name: "x", status: WorkbenchStatus.StatusActive, goal: "", cover: "", openActions: 0, doneActions: 0, nextAction: "", totalMs: 0,
  running: false, lastLogAt: 0, stalled: false, spark: [], updatedAt: 0, ...over,
});

describe("formatting", () => {
  it("durations", () => {
    expect(formatDuration(0)).toBe("0 min");
    expect(formatDuration(35 * 60_000)).toBe("35 min");
    expect(formatDuration(60 * 60_000)).toBe("1 h");
    expect(formatDuration(125 * 60_000)).toBe("2 h 05 min");
    expect(formatDuration(-5)).toBe("0 min");
  });
  it("clock", () => {
    expect(formatClock(309_000)).toBe("5:09");
    expect(formatClock(3_909_000)).toBe("1:05:09");
  });
  it("since", () => {
    const now = Date.UTC(2026, 11, 13, 12);
    expect(sinceText(0, now)).toBe("never");
    expect(sinceText(now - 3_600_000, now)).toBe("today");
    expect(sinceText(now - 86_400_000, now)).toBe("yesterday");
    expect(sinceText(now - 5 * 86_400_000, now)).toBe("5 days ago");
    expect(sinceText(now - 21 * 86_400_000, now)).toBe("3 weeks ago");
    expect(sinceText(now - 120 * 86_400_000, now)).toBe("4 months ago");
  });
  it("numbers", () => {
    expect(formatNumber(0.1 + 0.2)).toBe("0.3");
    expect(formatNumber(1200)).toBe("1,200");
    expect(formatNumber(NaN)).toBe("–");
  });
  it("status labels", () => {
    expect(statusLabel("paused")).toBe("Paused");
    expect(statusLabel("???")).toBe("Active");
  });
});

describe("readings", () => {
  it("parses what people type", () => {
    expect(parseReading(" 90 ")).toBe(90);
    expect(parseReading("1,250.5")).toBe(1250.5);
    expect(parseReading("-3")).toBe(-3);
    expect(parseReading(".5")).toBe(0.5);
    for (const bad of ["", "abc", "1e5", "1.2.3", "--2", "Infinity"]) expect(parseReading(bad), bad).toBeNull();
  });
  it("stats", () => {
    expect(metricStats([])).toEqual({ latest: null, change: null, min: null, max: null });
    expect(metricStats([{ at: 1, value: 80 }, { at: 2, value: 95 }, { at: 3, value: 90 }])).toEqual({ latest: 90, change: -5, min: 80, max: 95 });
    expect(metricStats([{ at: 1, value: 7 }]).change).toBeNull();
  });
});

describe("sparkline", () => {
  it("is empty without readings", () => {
    expect(sparkline([], 100, 20)).toEqual({ line: "", area: "", last: null });
  });
  it("puts the lowest at the bottom and the highest at the top", () => {
    const s = sparkline([1, 3, 2], 100, 20, 2);
    expect(s.line).toBe("2,18 50,2 98,10");
    expect(s.last).toEqual({ x: 98, y: 10 });
    expect(s.area.startsWith("M2,20 L2,18")).toBe(true);
    expect(s.area.endsWith("L98,20 Z")).toBe(true);
  });
  it("centres a flat line and a single reading", () => {
    expect(sparkline([5, 5, 5], 100, 20).line).toBe("3,10 50,10 97,10");
    expect(sparkline([5], 100, 20).last).toEqual({ x: 50, y: 10 });
  });
});

describe("cards and sessions", () => {
  it("orders running, fresh, stalled, idea, paused, done", () => {
    const cards = [
      card({ id: "done", status: WorkbenchStatus.StatusDone }),
      card({ id: "paused", status: WorkbenchStatus.StatusPaused }),
      card({ id: "idea", status: WorkbenchStatus.StatusIdea }),
      card({ id: "stalled", stalled: true }),
      card({ id: "fresh" }),
      card({ id: "running", running: true, status: WorkbenchStatus.StatusPaused }),
    ];
    expect(sortCards(cards).map((c) => c.id)).toEqual(["running", "fresh", "stalled", "idea", "paused", "done"]);
  });
  it("accrues a focus session up to now and no further than its end", () => {
    expect(sessionMs({ startedAt: 1000, endedAt: 61_000 }, 31_000)).toBe(30_000);
    expect(sessionMs({ startedAt: 1000, endedAt: 61_000 }, 999_000)).toBe(60_000);
    expect(sessionMs({ startedAt: 1000, endedAt: 61_000 }, 0)).toBe(0);
    expect(sessionRunning({ endedAt: 61_000 }, 31_000)).toBe(true);
    expect(sessionRunning({ endedAt: 61_000 }, 61_000)).toBe(false);
  });
  it("file names", () => {
    expect(baseName("C:\\a\\b\\plan.pdf")).toBe("plan.pdf");
    expect(baseName("/a/b.png")).toBe("b.png");
    expect(isPicture("x.JPG")).toBe(true);
    expect(isPicture("x.pdf")).toBe(false);
  });
});
