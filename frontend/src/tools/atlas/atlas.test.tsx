import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  all: vi.fn(),
  around: vi.fn(),
  timeline: vi.fn(),
  running: vi.fn(),
  nodeFor: vi.fn(),
  related: vi.fn(),
  enqueue: vi.fn(),
  openTool: vi.fn(),
  libOpen: vi.fn(),
  reveal: vi.fn(),
  canvas: { current: null as null | Record<string, unknown> },
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    AtlasService: {
      All: (...a: unknown[]) => h.all(...a),
      Around: (...a: unknown[]) => h.around(...a),
      Timeline: (...a: unknown[]) => h.timeline(...a),
      Running: () => h.running(),
      NodeFor: (p: string) => h.nodeFor(p),
      Related: (...a: unknown[]) => h.related(...a),
      Enqueue: (...a: unknown[]) => h.enqueue(...a),
      Defaults: async () => ({ limit: 10, similar: true }),
    },
    LibraryService: {
      Detail: async (p: string) => ({ output: p.endsWith("a.wav") ? { id: "out-a" } : null }),
      Open: (id: string) => h.libOpen(id),
      RevealPath: (p: string) => h.reveal(p),
      Reveal: async () => undefined,
      SaveCopy: async () => "",
    },
    ClipboardService: { CopyText: async () => undefined },
    FilesService: { Stat: async () => [], SaveText: async () => "" },
    SettingsService: { ModuleState: async () => "", SetModuleState: async () => undefined },
  };
});
vi.mock("@/lib/openTool", () => ({ openTool: (...a: unknown[]) => h.openTool(...a), openToolItems: () => [] }));
vi.mock("../_kit", async (orig) => {
  const actual = await orig<typeof import("../_kit")>();
  return { ...actual, RecentResults: () => <div data-testid="recent" /> };
});
// The canvas needs WebGL; the view is tested against a stub that exposes what it was given.
vi.mock("./AtlasCanvas", async () => {
  const React = await import("react");
  return {
    AtlasCanvas: React.forwardRef<unknown, Record<string, unknown>>(function Stub(props, ref) {
      h.canvas.current = props;
      React.useImperativeHandle(ref, () => ({ frame: vi.fn() }));
      return (
        <div data-testid="canvas" data-mode={String(props.mode)} data-selected={String(props.selected)} data-path={(props.path as number[]).join(",")} data-marks={(props.marks as number[]).join(",")} data-running={(props.running as number[]).join(",")} />
      );
    }),
  };
});

import { useModules } from "@/state/modules";
import { useUI } from "@/state/ui";
import AtlasView, { weekStartMs } from "./AtlasView";

const NOW = Date.now();
const graph = () => ({
  nodes: [
    { kind: "file", ref: "C:\\lib\\a.wav", label: "a.wav", path: "C:\\lib\\a.wav", at: NOW - 1000, running: false, deg: 2 },
    { kind: "note", ref: "Ideas/Synth.md", label: "Synth idea", path: "C:\\lib\\Notes\\Ideas\\Synth.md", at: NOW - 5000, running: false, deg: 2 },
    { kind: "tool", ref: "stems", label: "Stems", path: "", at: NOW, running: true, deg: 1 },
    { kind: "tag", ref: "music", label: "#music", path: "", at: NOW - 9000, running: false, deg: 1 },
    { kind: "file", ref: "C:\\lib\\island.png", label: "island.png", path: "C:\\lib\\island.png", at: NOW - 99999, running: false, deg: 0 },
  ],
  edges: [
    { a: 0, b: 1, kind: "embed" },
    { a: 2, b: 0, kind: "made-by" },
    { a: 1, b: 3, kind: "tag" },
  ],
  total: 5,
  truncated: false,
  center: -1,
});

function select(i: number) {
  act(() => (h.canvas.current!.onSelect as (i: number) => void)(i));
}

beforeEach(() => {
  for (const f of [h.all, h.around, h.timeline, h.running, h.nodeFor, h.related, h.enqueue, h.openTool, h.libOpen, h.reveal]) f.mockReset();
  h.all.mockResolvedValue(graph());
  h.around.mockResolvedValue({ ...graph(), center: 0 });
  h.timeline.mockResolvedValue({ nodes: [], edges: [], total: 0, truncated: false, center: -1 });
  h.running.mockResolvedValue(["tool:stems"]);
  h.related.mockResolvedValue([
    { kind: "note", path: "C:\\lib\\Notes\\Ideas\\Synth.md", name: "Synth idea", score: 0.9, why: ["embedded in this note"] },
    { kind: "file", path: "C:\\lib\\b.wav", name: "b.wav", score: 0.5, why: ["looks alike"] },
  ]);
  h.enqueue.mockResolvedValue([{ id: "j1", moduleId: "atlas", status: "queued", inputs: [], outputs: [] }]);
  useModules.setState({ byId: { notes: { id: "notes", name: "Notebook" }, stems: { id: "stems", name: "Stems" }, workbench: { id: "workbench", name: "Workbench" } } as never, list: [] });
});

describe("AtlasView", () => {
  it("loads everything and shows the legend and an empty details card", async () => {
    render(<AtlasView moduleId="atlas" />);
    await waitFor(() => expect(screen.getByTestId("canvas")).toBeTruthy());
    expect(h.all).toHaveBeenCalledWith(0);
    expect(screen.getByRole("complementary", { name: "Atlas details" }).textContent).toContain("Pick a point");
    expect(screen.getByText("5 things.")).toBeTruthy();
    for (const w of ["Notes", "Projects", "Files", "Tools", "Pipelines", "Tags"]) expect(screen.getByText(w)).toBeTruthy();
    expect(screen.getByTestId("recent")).toBeTruthy(); // past results are reachable with nothing selected
  });

  it("lights running work from the service", async () => {
    render(<AtlasView moduleId="atlas" />);
    await waitFor(() => expect(screen.getByTestId("canvas").dataset.running).toBe("2"));
  });

  it("selecting a node shows what it is and what it connects to", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    select(1);
    const card = await screen.findByRole("complementary", { name: "Note: Synth idea" });
    expect(within(card).getByText("Open note")).toBeTruthy();
    expect(within(card).getByText("a.wav")).toBeTruthy(); // connected
    expect(within(card).getByText("#music")).toBeTruthy();
    expect(screen.getByTestId("canvas").dataset.selected).toBe("1");
    await userEvent.click(within(card).getByText("#music"));
    expect(screen.getByTestId("canvas").dataset.selected).toBe("3");
  });

  it("opens a note in Notebook, a tool in itself and a file in its default app", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    select(1);
    await userEvent.click(await screen.findByText("Open note"));
    expect(h.openTool).toHaveBeenCalledWith("notes", ["C:\\lib\\Notes\\Ideas\\Synth.md"]);
    select(2);
    await userEvent.click(await screen.findByText("Open tool"));
    expect(h.openTool).toHaveBeenCalledWith("stems");
    select(0);
    await userEvent.click(await screen.findByText("Open file"));
    await waitFor(() => expect(h.libOpen).toHaveBeenCalledWith("out-a"));
    select(4);
    await userEvent.click(await screen.findByText("Open file"));
    await waitFor(() => expect(h.reveal).toHaveBeenCalledWith("C:\\lib\\island.png"));
  });

  it("gives files the file contract: Reveal, Open and Save a copy sit beside Send to", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    select(0);
    const card = await screen.findByRole("complementary", { name: "File: a.wav" });
    for (const name of [/reveal|show in/i, /^open$/i, /save a copy/i]) expect(within(card).getAllByRole("button", { name }).length).toBeGreaterThan(0);
  });

  it("asks for Around this and switches the view", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    select(0);
    await userEvent.click(await screen.findByText("Around this", { selector: "button" }));
    await waitFor(() => expect(h.around).toHaveBeenCalledWith("file:C:\\lib\\a.wav", 2));
    await waitFor(() => expect(screen.getByTestId("canvas").dataset.mode).toBe("around"));
    expect(screen.getByTestId("canvas").dataset.selected).toBe("0"); // the centre is selected
  });

  it("won't switch to Around with nothing picked", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    const around = screen.getByRole("radio", { name: "Around this" });
    expect((around as HTMLButtonElement).disabled).toBe(true);
    expect(h.around).not.toHaveBeenCalled();
  });

  it("traces a path between two points as Flow, and says when there is none", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    select(2);
    await userEvent.click(await screen.findByText("Trace a path"));
    expect(screen.getByText("Pick the other end…")).toBeTruthy();
    select(1);
    await waitFor(() => expect(screen.getByTestId("canvas").dataset.path).toBe("2,0,1"));
    // A point with nothing connected.
    select(4);
    await userEvent.click(await screen.findByText("Trace a path"));
    select(2);
    await waitFor(() => expect(screen.getByTestId("canvas").dataset.path).toBe(""));
  });

  it("Escape clears the selection and the path", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    select(2);
    fireEvent.keyDown(screen.getByTestId("canvas"), { key: "Escape" });
    await waitFor(() => expect(screen.getByTestId("canvas").dataset.selected).toBe("-1"));
  });

  it("searches labels, lights the matches and frames the best on Enter", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    const box = screen.getByRole("textbox", { name: "Search the Atlas" });
    await userEvent.type(box, "synth");
    expect(screen.getByTestId("canvas").dataset.marks).toBe("1");
    await userEvent.type(box, "{Enter}");
    expect(screen.getByTestId("canvas").dataset.selected).toBe("1");
  });

  it("the Timeline walks back through weeks", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    await userEvent.click(screen.getByRole("radio", { name: "Timeline" }));
    await waitFor(() => expect(h.timeline).toHaveBeenCalledWith(weekStartMs(0)));
    expect(await screen.findByText("Nothing happened this week")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Earlier week" }));
    await waitFor(() => expect(h.timeline).toHaveBeenCalledWith(weekStartMs(1)));
    expect((screen.getByRole("button", { name: "Later week" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("Find related lists files and notes with their reasons, and saves the list as a job", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    select(0);
    await userEvent.click(await screen.findByRole("button", { name: /find related/i }));
    expect(h.related).toHaveBeenCalledWith("C:\\lib\\a.wav", 12);
    const list = await screen.findByLabelText("Related files and notes");
    expect(within(list).getByText("Synth idea")).toBeTruthy();
    expect(within(list).getByText("looks alike")).toBeTruthy();
    expect(screen.getByRole("button", { name: /copy list/i })).toBeTruthy();
    await userEvent.click(screen.getByText("Save list"));
    await waitFor(() => expect(h.enqueue).toHaveBeenCalledWith(["C:\\lib\\a.wav"], { limit: 10, similar: true }));
  });

  it("opens around a file handed over from another tool (Show in Atlas)", async () => {
    h.nodeFor.mockResolvedValue("file:C:\\lib\\a.wav");
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    act(() => useUI.getState().handOff({ moduleId: "atlas", inputs: ["C:\\lib\\a.wav"] }));
    await waitFor(() => expect(h.around).toHaveBeenCalledWith("file:C:\\lib\\a.wav", 2));
    expect(h.nodeFor).toHaveBeenCalledWith("C:\\lib\\a.wav");
  });

  it("shows a project's neighbourhood from a project handoff", async () => {
    render(<AtlasView moduleId="atlas" />);
    await screen.findByTestId("canvas");
    act(() => useUI.getState().handOff({ moduleId: "atlas", inputs: [], project: { id: "p9" } }));
    await waitFor(() => expect(h.around).toHaveBeenCalledWith("project:p9", 2));
  });

  it("says so when the graph can't be loaded, and tries again", async () => {
    h.all.mockRejectedValueOnce(new Error("db locked"));
    render(<AtlasView moduleId="atlas" />);
    expect(await screen.findByText("Couldn't load the Atlas")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByTestId("canvas");
  });

  it("explains an empty library", async () => {
    h.all.mockResolvedValue({ nodes: [], edges: [], total: 0, truncated: false, center: -1 });
    render(<AtlasView moduleId="atlas" />);
    expect(await screen.findByText("Nothing here yet")).toBeTruthy();
  });

  it("tells when only the newest are shown", async () => {
    h.all.mockResolvedValue({ ...graph(), total: 23412, truncated: true });
    render(<AtlasView moduleId="atlas" />);
    expect(await screen.findByText(/Newest 5 of 23,412/)).toBeTruthy();
  });
});

describe("weekStartMs", () => {
  it("is Monday 00:00 local, weeks back", () => {
    const wed = new Date(2026, 11, 9, 15, 30); // Wednesday
    const mon = new Date(weekStartMs(0, wed));
    expect([mon.getFullYear(), mon.getMonth(), mon.getDate(), mon.getHours(), mon.getDay()]).toEqual([2026, 11, 7, 0, 1]);
    expect(new Date(weekStartMs(2, wed)).getDate()).toBe(23);
    const sun = new Date(weekStartMs(0, new Date(2026, 11, 13)));
    expect(sun.getDate()).toBe(7);
  });
});
