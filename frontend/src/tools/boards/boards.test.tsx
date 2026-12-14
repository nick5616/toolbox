import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  save: vi.fn(),
  tiles: vi.fn(),
  notePreview: vi.fn(),
  pick: vi.fn(),
  del: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    BoardsService: {
      List: (...a: unknown[]) => m.list(...a),
      Get: (...a: unknown[]) => m.get(...a),
      Create: (...a: unknown[]) => m.create(...a),
      Save: (...a: unknown[]) => m.save(...a),
      Tiles: (...a: unknown[]) => m.tiles(...a),
      NotePreview: (...a: unknown[]) => m.notePreview(...a),
      Duplicate: async () => undefined,
      Delete: (...a: unknown[]) => m.del(...a),
      SaveThumb: async () => undefined,
      SaveExport: async () => undefined,
      Palette: async () => [],
    },
    SettingsService: { ModuleState: async () => "", SetModuleState: async () => undefined },
    FilesService: { PickWith: (...a: unknown[]) => m.pick(...a), ImageThumb: async () => "data:image/png;base64,AAAA" },
    LibraryService: { Detail: async () => ({ output: { id: "" } }), RevealPath: async () => undefined },
    ArchiverService: { Defaults: async () => ({}), Enqueue: async () => [] },
  };
});

import { ProjectKind, type Board, type ProjectInfo } from "@/lib/api";
import BoardsView from "./BoardsView";
import { blankTile } from "./model";

const info = (id: string, name: string, items = 0): ProjectInfo => ({ id, name, kind: ProjectKind.ProjectBoard, thumb: "", items, missing: 0, updatedAt: 1, flags: [] });

function boardWith(...tiles: ReturnType<typeof blankTile>[]): Board {
  return { version: 1, tiles, arrows: [], view: { x: 0, y: 0, zoom: 1 }, grid: "dots" };
}

beforeEach(() => {
  Object.values(m).forEach((f) => f.mockReset());
  m.save.mockImplementation(async (id: string, name: string) => info(id, name, 2));
});
afterEach(() => cleanup());

describe("BoardsView", () => {
  it("offers a first board when there are none, and opens it empty", async () => {
    m.list.mockResolvedValueOnce([]);
    m.create.mockResolvedValue(info("b1", "Untitled board"));
    m.get.mockResolvedValue({ ...boardWith(), tiles: null, arrows: null });
    m.list.mockResolvedValue([info("b1", "Untitled board")]);
    const user = userEvent.setup();
    render(<BoardsView moduleId="boards" />);
    expect(await screen.findByText("Make your first board")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: /new board/i }));
    await user.click(await screen.findByRole("button", { name: "Create" }));
    expect(m.create).toHaveBeenCalledWith("Untitled board");
    expect(await screen.findByTestId("board-editor")).toBeTruthy();
    expect(screen.getByText("An empty board")).toBeTruthy();
    // Nothing is selected, so there is no selection bar.
    expect(screen.queryByRole("toolbar", { name: "Selection" })).toBeNull();
  });

  it("lists boards and opens one with its tiles", async () => {
    const text = blankTile("text", { x: 0, y: 0 }, { id: "t1", text: "Warm light" });
    const sw = blankTile("swatch", { x: 400, y: 0 }, { id: "s1", colors: ["#ff8c42", "#223344"] });
    m.list.mockResolvedValue([info("b1", "Mood", 2)]);
    m.get.mockResolvedValue(boardWith(text, sw));
    const user = userEvent.setup();
    render(<BoardsView moduleId="boards" />);
    await user.click(await screen.findByRole("button", { name: "Open Mood" }));
    expect(await screen.findByText("Warm light")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy #ff8c42" })).toBeTruthy();
    expect(screen.queryByText("An empty board")).toBeNull();
  });

  it("selects everything, shows the bar, removes it, and undo brings it back; edits autosave", async () => {
    const a = blankTile("text", { x: 0, y: 0 }, { id: "t1", text: "One" });
    const b = blankTile("text", { x: 400, y: 0 }, { id: "t2", text: "Two" });
    m.list.mockResolvedValue([info("b1", "Mood", 2)]);
    m.get.mockResolvedValue(boardWith(a, b));
    const user = userEvent.setup();
    render(<BoardsView moduleId="boards" />);
    await user.click(await screen.findByRole("button", { name: "Open Mood" }));
    await screen.findByText("One");
    const editor = screen.getByTestId("board-editor");

    fireEvent.keyDown(editor, { key: "a", ctrlKey: true });
    const bar = await screen.findByRole("toolbar", { name: "Selection" });
    expect(bar.textContent).toContain("2 selected");
    expect(screen.getByRole("button", { name: "Align" })).toBeTruthy();

    fireEvent.keyDown(editor, { key: "Delete" });
    await waitFor(() => expect(screen.queryByText("One")).toBeNull());
    await waitFor(() => expect(m.save).toHaveBeenCalled(), { timeout: 4000 });
    const saved = m.save.mock.calls.at(-1) as [string, string, { tiles: unknown[] }];
    expect(saved[0]).toBe("b1");
    expect(saved[2].tiles).toHaveLength(0);

    fireEvent.keyDown(editor, { key: "z", ctrlKey: true });
    expect(await screen.findByText("One")).toBeTruthy();
    expect(screen.getByText("Two")).toBeTruthy();
  });

  it("puts a pasted web address on the board as a link", async () => {
    m.list.mockResolvedValue([info("b1", "Mood")]);
    m.get.mockResolvedValue(boardWith());
    const user = userEvent.setup();
    render(<BoardsView moduleId="boards" />);
    await user.click(await screen.findByRole("button", { name: "Open Mood" }));
    const editor = await screen.findByTestId("board-editor");
    fireEvent.paste(editor, { clipboardData: { getData: () => "https://example.com/page" } });
    expect(await screen.findByText("https://example.com/page")).toBeTruthy();
    expect(screen.getAllByText(/example.com/).length).toBeGreaterThan(0);
  });

  it("refuses notes that are not in the Notes folder", async () => {
    m.list.mockResolvedValue([info("b1", "Mood")]);
    m.get.mockResolvedValue(boardWith());
    m.tiles.mockResolvedValue([blankTile("note", { x: 0, y: 0 }, { path: "/elsewhere/x.md" })]);
    m.notePreview.mockRejectedValue(new Error("That isn't a note in your Notes folder"));
    const user = userEvent.setup();
    render(<BoardsView moduleId="boards" />);
    m.pick.mockResolvedValue(["/elsewhere/x.md", "/elsewhere/y.md"]);
    await user.click(await screen.findByRole("button", { name: "Open Mood" }));
    await screen.findByTestId("board-editor");
    await user.click(screen.getByRole("button", { name: /^Add/ }));
    await user.click(await screen.findByText("Pictures, videos, sounds…"));
    await waitFor(() => expect(m.notePreview).toHaveBeenCalled());
    // The Notes folder check said no, so nothing landed on the board.
    expect(m.tiles).toHaveBeenCalledWith(["/elsewhere/x.md", "/elsewhere/y.md"]);
    expect(screen.getByText("An empty board")).toBeTruthy();
  });
});
