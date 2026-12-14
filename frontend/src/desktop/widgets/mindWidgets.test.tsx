import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  OpenCount: vi.fn(),
  NextActions: vi.fn(),
  Continue: vi.fn(),
  NotesList: vi.fn(),
  BoardsList: vi.fn(),
}));
const handlers = vi.hoisted(() => new Map<string, (d: unknown) => void>());

vi.mock("@/lib/events", () => ({
  on: (name: string, cb: (d: unknown) => void) => {
    handlers.set(name, cb);
    return () => handlers.delete(name);
  },
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    InboxService: { ...actual.InboxService, OpenCount: svc.OpenCount },
    WorkbenchService: { ...actual.WorkbenchService, NextActions: svc.NextActions },
    LaterService: { ...actual.LaterService, Continue: svc.Continue },
    NotesService: { ...actual.NotesService, List: svc.NotesList },
    BoardsService: { ...actual.BoardsService, List: svc.BoardsList },
  };
});

import { usePrefs, WIDGET_IDS, parsePrefs } from "../prefs";
import { useUI } from "@/state/ui";
import { ActionsWidget, InboxWidget, LaterWidget, ResurfaceWidget } from "./MindWidgets";
import { candidatesFrom, dayKey, pickResurface, type ResurfaceCandidate } from "./resurface";

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 14, 10, 0, 0).getTime();

beforeEach(() => {
  Object.values(svc).forEach((f) => f.mockReset());
  svc.OpenCount.mockResolvedValue(0);
  svc.NextActions.mockResolvedValue([]);
  svc.Continue.mockResolvedValue(null);
  svc.NotesList.mockResolvedValue({ notes: [], folders: [] });
  svc.BoardsList.mockResolvedValue([]);
  handlers.clear();
  localStorage.clear();
  useUI.setState({ view: "desktop", handoff: null });
});
afterEach(() => cleanup());

describe("Inbox widget", () => {
  it("says nothing when the Inbox is empty and shows the count, pulsing, when it isn't", async () => {
    const { container } = render(<InboxWidget />);
    await waitFor(() => expect(svc.OpenCount).toHaveBeenCalled());
    expect(container.querySelector("[data-widget=inbox]")).toBeNull();

    await act(async () => handlers.get("inbox:changed")?.({ open: 3 }));
    expect(await screen.findByText("3 things to sort")).toBeTruthy();
    expect(container.querySelector(".forge-pulse")?.textContent).toBe("3");
    fireEvent.click(screen.getByRole("button", { name: /3 things to sort/ }));
    expect(useUI.getState().view).toBe("inbox");

    await act(async () => handlers.get("inbox:changed")?.({ open: 0 }));
    expect(container.querySelector("[data-widget=inbox]")).toBeNull();
  });
});

describe("Next actions widget", () => {
  it("lists the next action of each project and opens the project", async () => {
    svc.NextActions.mockResolvedValue([
      { projectId: "p1", projectName: "Fuzz pedal", actionId: "a1", text: "Order the germanium diodes" },
      { projectId: "p2", projectName: "Bookcase", actionId: "a2", text: "Sand the shelves" },
    ]);
    render(<ActionsWidget />);
    fireEvent.click(await screen.findByRole("button", { name: /Order the germanium diodes/ }));
    expect(useUI.getState().handoff).toMatchObject({ moduleId: "workbench", project: { id: "p1" } });
    expect(svc.NextActions).toHaveBeenCalledWith(5);
  });

  it("is silent with no projects", async () => {
    const { container } = render(<ActionsWidget />);
    await waitFor(() => expect(svc.NextActions).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });
});

describe("Continue widget", () => {
  it("shows the item in progress and where you stopped", async () => {
    svc.Continue.mockResolvedValue({ id: "l1", kind: "video", title: "Amp teardown", url: "", path: "", state: "doing", positionMs: 125_000 });
    render(<LaterWidget />);
    expect(await screen.findByText("Amp teardown")).toBeTruthy();
    expect(screen.getByText(/Video · from 2:05/)).toBeTruthy();
  });

  it("is silent when nothing is in progress", async () => {
    const { container } = render(<LaterWidget />);
    await waitFor(() => expect(svc.Continue).toHaveBeenCalled());
    expect(container.firstChild).toBeNull();
  });
});

describe("Resurface", () => {
  const cands = (n: number, age = 60 * DAY): ResurfaceCandidate[] =>
    Array.from({ length: n }, (_, i) => ({ kind: i % 2 ? "board" : "note", id: `id${i}`, title: `Item ${i}`, at: NOW - age - i * DAY }));

  it("only considers things older than 30 days, never the daily journal", () => {
    const c = candidatesFrom(
      [
        { path: "Daily/2026-01-01.md", title: "Jan 1", mtime: NOW - 90 * DAY, size: 1, daily: "2026-01-01", tags: [] },
        { path: "Ideas/Fuzz.md", title: "Fuzz", mtime: NOW - 90 * DAY, size: 1, daily: "", tags: [] },
      ],
      [{ id: "b1", name: "Mood", updatedAt: NOW - 5 * DAY } as never],
    );
    expect(c.map((x) => x.id)).toEqual(["Ideas/Fuzz.md", "b1"]);
    expect(pickResurface(c, NOW)?.id).toBe("Ideas/Fuzz.md");
    expect(pickResurface(cands(3, 10 * DAY), NOW)).toBeNull();
    expect(pickResurface([], NOW)).toBeNull();
  });

  it("is the same all day and independent of the order, and moves with the date", () => {
    const list = cands(12);
    const a = pickResurface(list, NOW);
    expect(pickResurface([...list].reverse(), NOW + 3 * 3_600_000)).toEqual(a);
    const picks = new Set(Array.from({ length: 14 }, (_, i) => pickResurface(list, NOW + i * DAY)?.id));
    expect(picks.size).toBeGreaterThan(3);
    expect(dayKey(NOW)).toBe("2026-12-14");
  });

  it("opens a note by its path, and Not today hides it for the day", async () => {
    svc.NotesList.mockResolvedValue({ notes: [{ path: "Ideas/Fuzz.md", title: "Fuzz", mtime: Date.now() - 90 * DAY, size: 1, daily: "", tags: [] }], folders: [] });
    render(<ResurfaceWidget />);
    fireEvent.click(await screen.findByRole("button", { name: /Fuzz/ }));
    expect(useUI.getState().handoff).toMatchObject({ moduleId: "notes", project: { id: "Ideas/Fuzz.md" } });
    fireEvent.click(screen.getByRole("button", { name: "Not today" }));
    expect(screen.queryByRole("button", { name: /Fuzz/ })).toBeNull();
    cleanup();
    const again = render(<ResurfaceWidget />);
    await waitFor(() => expect(svc.NotesList).toHaveBeenCalledTimes(2));
    expect(again.container.firstChild).toBeNull();
  });
});

describe("the preferences", () => {
  it("adds the new widgets, on, to a saved list that lacks them", () => {
    const saved = { v: 1, widgets: [{ id: "next", on: false }, { id: "jobs", on: true }] };
    const p = parsePrefs(saved);
    expect(p.widgets.slice(0, 2)).toEqual([{ id: "next", on: false }, { id: "jobs", on: true }]);
    for (const id of ["inbox", "actions", "later", "resurface"] as const) expect(p.widgets.find((w) => w.id === id)?.on).toBe(true);
    expect(p.widgets).toHaveLength(WIDGET_IDS.length);
    expect(usePrefs.getState().widgets.map((w) => w.id)).toEqual(expect.arrayContaining(["inbox", "actions", "later", "resurface"]));
  });
});
