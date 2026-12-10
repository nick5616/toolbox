import { describe, expect, it } from "vitest";
import { FoundryStage as S } from "@/lib/api";
import { mkItem } from "./fixtures";
import {
  CONDUIT_STAGES,
  STAGE_ORDINAL,
  familyCounts,
  filterItems,
  flatOrder,
  groupQueue,
  priorityBetween,
  priorityForMove,
  projectCounts,
  stageCounts,
  stageTone,
} from "./selectors";

const NOW = new Date(2026, 11, 10, 15, 0).getTime();
const TODAY = new Date(2026, 11, 10, 9, 0).getTime();
const EARLIER = new Date(2026, 11, 8, 9, 0).getTime();

describe("groupQueue", () => {
  const items = [
    mkItem("F-1", S.StageQueued, { priority: 3 }),
    mkItem("F-2", S.StageBuilding),
    mkItem("F-3", S.StageSpecReview),
    mkItem("F-4", S.StageQueued, { priority: 1 }),
    mkItem("F-5", S.StageStuck),
    mkItem("F-6", S.StageDone, { doneAt: TODAY }),
    mkItem("F-7", S.StageDone, { doneAt: EARLIER }),
    mkItem("F-8", S.StagePaused),
    mkItem("F-9", S.StageAbandoned, { updatedAt: TODAY }),
  ];
  const g = groupQueue(items, NOW);

  it("puts what needs you first, then running, then queued by priority", () => {
    expect(g.needs.map((i) => i.id).sort()).toEqual(["F-3", "F-5"]);
    expect(g.running.map((i) => i.id)).toEqual(["F-2"]);
    expect(g.queued.map((i) => i.id)).toEqual(["F-4", "F-1"]);
    expect(g.paused.map((i) => i.id)).toEqual(["F-8"]);
  });

  it("folds finished items into today and earlier, newest first", () => {
    expect(g.today.map((i) => i.id).sort()).toEqual(["F-6", "F-9"]);
    expect(g.earlier.map((i) => i.id)).toEqual(["F-7"]);
  });

  it("walks rows in the order they show, folds only when open", () => {
    expect(flatOrder(g, false, false).map((i) => i.id)).toEqual([...g.needs, ...g.running, ...g.queued, ...g.paused].map((i) => i.id));
    expect(flatOrder(g, true, true)).toHaveLength(items.length);
  });
});

describe("filterItems", () => {
  const items = [mkItem("F-1", S.StageQueued, { title: "Dark mode", projectId: "a" }), mkItem("F-2", S.StageBuilding, { title: "CSV export", projectId: "b" }), mkItem("F-3", S.StageDone, { projectId: "a" })];
  const none = { projectId: "", stage: "" as const, family: "" as const, search: "" };
  it("filters by project, stage, family and text (id, title, project name)", () => {
    expect(filterItems(items, { ...none, projectId: "a" })).toHaveLength(2);
    expect(filterItems(items, { ...none, stage: S.StageBuilding }).map((i) => i.id)).toEqual(["F-2"]);
    expect(filterItems(items, { ...none, family: "done" }).map((i) => i.id)).toEqual(["F-3"]);
    expect(filterItems(items, { ...none, search: "csv" }).map((i) => i.id)).toEqual(["F-2"]);
    expect(filterItems(items, { ...none, search: "wizard" }, (id) => (id === "a" ? "Wizard Wars" : "x")).map((i) => i.id)).toEqual(["F-1", "F-3"]);
  });
});

describe("counts", () => {
  const items = [mkItem("F-1", S.StageQueued), mkItem("F-2", S.StageQueued), mkItem("F-3", S.StageBuilding), mkItem("F-4", S.StageYourCheck, { projectId: "q" }), mkItem("F-5", S.StageAbandoned)];
  it("counts stages", () => {
    expect(stageCounts(items)[S.StageQueued]).toBe(2);
    expect(stageCounts(items)[S.StageDone]).toBeUndefined();
  });
  it("counts the five families and ignores abandoned items", () => {
    expect(familyCounts(items)).toEqual({ spec: 2, build: 1, verify: 0, you: 1, done: 0 });
  });
  it("counts open, needs-you and running per project", () => {
    const c = projectCounts(items);
    expect(c.p1).toEqual({ open: 3, needs: 0, running: 1 });
    expect(c.q).toEqual({ open: 1, needs: 1, running: 0 });
  });
});

describe("stage glyph order", () => {
  it("gives every conduit stage a distinct mark count", () => {
    const marks = CONDUIT_STAGES.map((s) => STAGE_ORDINAL[s]);
    expect(new Set(marks).size).toBe(CONDUIT_STAGES.length);
    expect(Math.max(...marks)).toBe(13);
    expect(STAGE_ORDINAL[S.StageAbandoned]).toBe(0);
  });
  it("lights gates sunstone and stuck ember", () => {
    expect(stageTone(S.StageYourCheck)).toBe("sunstone");
    expect(stageTone(S.StageStuck)).toBe("ember");
    expect(stageTone(S.StageBuilding)).toBe("aether");
  });
});

describe("priority", () => {
  it("lands between neighbours, or one past an end", () => {
    expect(priorityBetween(1, 3)).toBe(2);
    expect(priorityBetween(undefined, 4)).toBe(3);
    expect(priorityBetween(4, undefined)).toBe(5);
    expect(priorityBetween(undefined, undefined)).toBe(1);
    expect(priorityBetween(2, 2)).toBeGreaterThan(2);
  });
  const q = [mkItem("F-1", S.StageQueued, { priority: 1 }), mkItem("F-2", S.StageQueued, { priority: 2 }), mkItem("F-3", S.StageQueued, { priority: 3 })];
  it("moves an item to an index among the others", () => {
    expect(priorityForMove(q, "F-3", 0)).toBe(0);
    expect(priorityForMove(q, "F-1", 1)).toBe(2.5);
    expect(priorityForMove(q, "F-1", 2)).toBe(4);
    expect(priorityForMove(q, "F-2", 1)).toBeNull();
    expect(priorityForMove(q, "F-9", 0)).toBeNull();
  });
});
