import { describe, expect, it } from "vitest";
import type { FoundryLedgerRow } from "@/lib/api";
import { chartQuery, daysAgo, doneThisWeek, firstPassRate, pct, queryFor, rowDay, rowForVersion, sizeLabel, sortSizes, startOfDay, tooFew, versionName, weekStart, weeklySeries } from "./ledgerLogic";

const row = (key: string, extra: Partial<FoundryLedgerRow> = {}): FoundryLedgerRow => ({
  key,
  label: key,
  cost: { usd: 0, planUsd: 0, apiUsd: 0, inTokens: 0, outTokens: 0, cacheRead: 0, cacheWrite: 0, wallMs: 0, runs: 0 },
  items: 0,
  firstPass: 0,
  fixLoops: 0,
  specSendBack: 0,
  checkSendBack: 0,
  collisions: 0,
  claimWaitMs: 0,
  youWaitMs: 0,
  cacheShare: 0,
  medianUsd: 0,
  medianWallMs: 0,
  ...extra,
});
const withUsd = (key: string, usd: number, items: number) => row(key, { items, cost: { ...row("").cost, usd } });

// Thursday 2026-12-10, midday local time.
const NOW = new Date(2026, 11, 10, 12, 0, 0).getTime();

describe("ranges", () => {
  it("starts today, 7 and 30 days at local midnight and all at 0", () => {
    expect(queryFor("today", "day", NOW)).toEqual({ from: new Date(2026, 11, 10).getTime(), to: 0, groupBy: "day", projectId: "" });
    expect(queryFor("7d", "kind", NOW).from).toBe(new Date(2026, 11, 4).getTime());
    expect(queryFor("30d", "item", NOW).from).toBe(new Date(2026, 10, 11).getTime());
    expect(queryFor("all", "size", NOW, "p1")).toMatchObject({ from: 0, groupBy: "size", projectId: "p1" });
  });

  it("the chart covers 12 whole weeks of days", () => {
    const q = chartQuery(NOW);
    expect(q.groupBy).toBe("day");
    expect(q.from).toBe(daysAgo(NOW, 83));
  });
});

describe("day rows and weeks", () => {
  it("reads a day from its key or label", () => {
    expect(rowDay({ key: "2026-12-08", label: "" })).toBe(new Date(2026, 11, 8).getTime());
    expect(rowDay({ key: "x", label: "2026-12-09" })).toBe(new Date(2026, 11, 9).getTime());
    expect(rowDay({ key: "wizard-wars", label: "Wizard Wars" })).toBeNull();
  });

  it("weeks start on Monday", () => {
    expect(weekStart(NOW)).toBe(new Date(2026, 11, 7).getTime());
    expect(weekStart(new Date(2026, 11, 13, 23).getTime())).toBe(new Date(2026, 11, 7).getTime()); // Sunday
    expect(weekStart(new Date(2026, 11, 14).getTime())).toBe(new Date(2026, 11, 14).getTime());
  });

  it("builds 12 weeks oldest first with cost per feature", () => {
    const pts = weeklySeries([withUsd("2026-12-08", 4, 2), withUsd("2026-12-09", 2, 1), withUsd("2026-12-01", 3, 0), withUsd("2026-11-30", 6, 3), withUsd("2025-01-01", 99, 9), row("nonsense")], NOW);
    expect(pts).toHaveLength(12);
    expect(pts[11]!.start).toBe(new Date(2026, 11, 7).getTime());
    expect(pts[11]).toMatchObject({ usd: 6, items: 3, perFeature: 2 });
    expect(pts[10]).toMatchObject({ usd: 9, items: 3, perFeature: 3 }); // 11-30 and 12-01 are the week of Nov 30
    expect(pts[0]!.perFeature).toBeNull();
    expect(pts.every((p, i) => i === 0 || p.start > pts[i - 1]!.start)).toBe(true);
  });

  it("counts features done in the last 7 days", () => {
    expect(doneThisWeek([withUsd("2026-12-10", 1, 2), withUsd("2026-12-04", 1, 1), withUsd("2026-12-03", 1, 5)], NOW)).toBe(3);
  });
});

describe("numbers", () => {
  it("first pass and percent", () => {
    expect(firstPassRate({ items: 4, firstPass: 3 })).toBe(0.75);
    expect(firstPassRate({ items: 0, firstPass: 0 })).toBeNull();
    expect(pct(0.756)).toBe("76%");
    expect(pct(null)).toBe("–");
  });

  it("sizes sort xs..xl", () => {
    expect(sortSizes([row("l"), row("xs"), row("zz"), row("m")]).map((r) => r.key)).toEqual(["xs", "m", "l", "zz"]);
    expect(sizeLabel({ key: "xl", label: "" })).toBe("XL");
  });

  it("flags fewer than 5 items", () => {
    expect(tooFew(row("a", { items: 4 }))).toBe(true);
    expect(tooFew(row("a", { items: 5 }))).toBe(false);
    expect(tooFew(undefined)).toBe(true);
  });
});

describe("playbook versions", () => {
  it("names a version and finds its row by hash or short hash", () => {
    expect(versionName({ hash: "abcdef0123456789", note: "edited spec.md" })).toBe("abcdef0 · edited spec.md");
    expect(versionName({ hash: "abcdef0123456789", note: "" })).toBe("abcdef0");
    const rows = [row("abcdef0123456789"), row("1111111222")];
    expect(rowForVersion(rows, "abcdef0123456789")?.key).toBe("abcdef0123456789");
    expect(rowForVersion([row("abcdef0")], "abcdef0123456789")?.key).toBe("abcdef0");
    expect(rowForVersion(rows, "ffffffffffff")).toBeUndefined();
  });

  it("startOfDay is local midnight", () => {
    expect(startOfDay(NOW)).toBe(new Date(2026, 11, 10).getTime());
  });
});
