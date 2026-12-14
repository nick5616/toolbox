import { describe, expect, it } from "vitest";
import type { LaterItem } from "@/lib/api";
import { counts, hostOf, parseAddText, positionText, rangeIds, sectionOf, snoozePresets, visibleItems, whereText } from "./logic";

const item = (over: Partial<LaterItem>): LaterItem => ({
  id: "x", kind: "link", title: "t", url: "", path: "", state: "todo", note: "", positionMs: 0, project: "", snoozeUntil: 0, createdAt: 0, updatedAt: 0, ...over,
});

describe("sections", () => {
  const now = 1_000_000;
  it("puts done, snoozed and the rest apart", () => {
    expect(sectionOf(item({ state: "done" }), now)).toBe("done");
    expect(sectionOf(item({ state: "done", snoozeUntil: now + 1 }), now)).toBe("done");
    expect(sectionOf(item({ snoozeUntil: now + 1 }), now)).toBe("snoozed");
    expect(sectionOf(item({ snoozeUntil: now }), now)).toBe("next");
    expect(sectionOf(item({ state: "doing" }), now)).toBe("next");
  });
  it("lists Doing first, then the newest, and filters by search", () => {
    const items = [
      item({ id: "a", title: "Old", updatedAt: 1 }),
      item({ id: "b", title: "New synth tutorial", updatedAt: 9, url: "https://www.example.com/x" }),
      item({ id: "c", title: "Reading", state: "doing", updatedAt: 2 }),
      item({ id: "d", title: "Later", snoozeUntil: now + 5 }),
    ];
    expect(visibleItems(items, "next", "", now).map((i) => i.id)).toEqual(["c", "b", "a"]);
    expect(visibleItems(items, "next", "SYNTH", now).map((i) => i.id)).toEqual(["b"]);
    expect(visibleItems(items, "next", "example.com", now).map((i) => i.id)).toEqual(["b"]);
    expect(visibleItems(items, "snoozed", "", now).map((i) => i.id)).toEqual(["d"]);
    expect(counts(items, now)).toEqual({ next: 3, snoozed: 1, done: 0 });
  });
});

describe("text", () => {
  it("finds links in pasted text", () => {
    expect(parseAddText("watch https://youtu.be/abc, then (https://example.com/a).")).toEqual({
      urls: ["https://youtu.be/abc", "https://example.com/a"],
      rest: "watch then (",
    });
    expect(parseAddText("try the tape trick")).toEqual({ urls: [], rest: "try the tape trick" });
    expect(parseAddText("https://a.example https://a.example").urls).toHaveLength(1);
  });
  it("names where an item is", () => {
    expect(hostOf("https://www.example.com/a")).toBe("example.com");
    expect(hostOf("nope")).toBe("");
    expect(whereText(item({ url: "https://www.example.com/a" }))).toBe("example.com");
    expect(whereText(item({ path: "C:\\x\\guide.pdf" }))).toBe("guide.pdf");
    expect(whereText(item({ kind: "note" }))).toBe("Note");
  });
  it("formats positions", () => {
    expect(positionText(725_000)).toBe("12:05");
    expect(positionText(3_725_000)).toBe("1:02:05");
  });
});

describe("snooze presets", () => {
  it("are all in the future and in order of the day", () => {
    const now = new Date(2026, 11, 14, 10, 0); // Mon 10:00
    const p = snoozePresets(now);
    expect(p.map((x) => x.id)).toEqual(["hour", "tonight", "tomorrow", "weekend", "week"]);
    for (const x of p) expect(x.until).toBeGreaterThan(now.getTime());
    expect(new Date(p[1]!.until).getHours()).toBe(18);
    expect(new Date(p[2]!.until).getDate()).toBe(15);
    expect(new Date(p[3]!.until).getDay()).toBe(6);
    expect(new Date(p[4]!.until).getDay()).toBe(1);
    expect(new Date(p[4]!.until).getDate()).toBe(21); // next Monday, not today
  });
  it("skips this evening late in the day, and on a Saturday picks the next one", () => {
    const sat = new Date(2026, 11, 19, 19, 0);
    const p = snoozePresets(sat);
    expect(p.map((x) => x.id)).not.toContain("tonight");
    expect(new Date(p.find((x) => x.id === "weekend")!.until).getDate()).toBe(26);
  });
});

describe("range", () => {
  const ids = ["a", "b", "c", "d"];
  it("selects between two ids in either direction", () => {
    expect(rangeIds(ids, "b", "d")).toEqual(["b", "c", "d"]);
    expect(rangeIds(ids, "d", "b")).toEqual(["b", "c", "d"]);
    expect(rangeIds(ids, "zz", "c")).toEqual(["c"]);
    expect(rangeIds(ids, "a", "zz")).toEqual([]);
  });
});
