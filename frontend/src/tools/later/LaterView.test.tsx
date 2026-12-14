import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  Items: vi.fn(),
  AddLinks: vi.fn(),
  AddFiles: vi.fn(),
  Add: vi.fn(),
  SetState: vi.fn(),
  Snooze: vi.fn(),
  Remove: vi.fn(),
  ClearDone: vi.fn(),
  SetNote: vi.fn(),
  SetTitle: vi.fn(),
  SetPosition: vi.fn(),
  Follow: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    LaterService: svc,
    ArchiverService: { Defaults: async () => ({}), Enqueue: vi.fn(async () => []) },
    DownloaderService: { Defaults: async () => ({}), Enqueue: vi.fn(async () => []) },
    LibraryService: { Detail: async () => ({ output: { id: "" } }) },
    FilesService: { PickWith: async () => [] },
  };
});

import type { LaterItem } from "@/lib/api";
import LaterView from "./LaterView";

const item = (over: Partial<LaterItem>): LaterItem => ({
  id: "x", kind: "link", title: "t", url: "https://example.com/x", path: "", state: "todo", note: "", positionMs: 0, project: "", snoozeUntil: 0, createdAt: 1, updatedAt: 1, ...over,
});

const ITEMS = [
  item({ id: "a", title: "Synth tutorial", updatedAt: 5 }),
  item({ id: "b", title: "Mixing guide", updatedAt: 4, kind: "pdf", url: "", path: "C:\\x\\mix.pdf" }),
  item({ id: "c", title: "Later one", updatedAt: 3, snoozeUntil: Date.now() + 86_400_000 }),
  item({ id: "d", title: "Finished", updatedAt: 2, state: "done" }),
];

beforeEach(() => {
  for (const f of Object.values(svc)) f.mockReset();
  svc.Items.mockResolvedValue(ITEMS);
});
afterEach(() => cleanup());

describe("LaterView", () => {
  it("lists what's up next and counts the rest", async () => {
    render(<LaterView moduleId="later" />);
    expect(await screen.findByText("Synth tutorial")).toBeTruthy();
    expect(screen.getByText("Mixing guide")).toBeTruthy();
    expect(screen.queryByText("Later one")).toBeNull();
    expect(screen.queryByText("Finished")).toBeNull();
    expect(screen.getByRole("radio", { name: /Snoozed 1/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Done 1/ })).toBeTruthy();
  });

  it("adds a pasted link and says so", async () => {
    const user = userEvent.setup();
    svc.AddLinks.mockResolvedValue({ items: [item({ id: "n", title: "example.com/new", url: "https://example.com/new" })], added: 1 });
    render(<LaterView moduleId="later" />);
    await screen.findByText("Synth tutorial");
    await user.type(screen.getByLabelText("Add to Later"), "read https://example.com/new now");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(svc.AddLinks).toHaveBeenCalledWith(["https://example.com/new"]));
    expect(await screen.findByText("example.com/new")).toBeTruthy();
  });

  it("adds plain words as a note item", async () => {
    const user = userEvent.setup();
    svc.Add.mockResolvedValue({ items: [item({ id: "n", title: "Try the tape trick", url: "", kind: "note" })], added: 1 });
    render(<LaterView moduleId="later" />);
    await screen.findByText("Synth tutorial");
    await user.type(screen.getByLabelText("Add to Later"), "Try the tape trick{Enter}");
    await waitFor(() => expect(svc.Add).toHaveBeenCalled());
    expect(svc.Add.mock.calls[0]?.[0]?.[0]).toMatchObject({ title: "Try the tape trick", url: "", path: "" });
  });

  it("selects many with shift and sets them all at once", async () => {
    const user = userEvent.setup();
    svc.SetState.mockImplementation(async (ids: string[], state: string) => ITEMS.filter((i) => ids.includes(i.id)).map((i) => ({ ...i, state })));
    render(<LaterView moduleId="later" />);
    await screen.findByText("Synth tutorial");
    const rows = screen.getAllByTestId("later-row");
    await user.click(rows[0]!);
    await user.keyboard("{Shift>}");
    await user.click(rows[1]!);
    await user.keyboard("{/Shift}");
    expect(await screen.findByText("2 selected")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Doing" }));
    await waitFor(() => expect(svc.SetState).toHaveBeenCalledWith(["a", "b"], "doing"));
  });

  it("shows the detail of one item with its note", async () => {
    const user = userEvent.setup();
    render(<LaterView moduleId="later" />);
    await user.click(await screen.findByText("Synth tutorial"));
    expect(await screen.findByLabelText("Item details")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Archive page/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Snooze until/ })).toBeTruthy();
    expect(screen.getByLabelText("Note")).toBeTruthy();
  });

  it("explains an empty queue", async () => {
    svc.Items.mockResolvedValue([]);
    render(<LaterView moduleId="later" />);
    expect(await screen.findByText("Nothing waiting")).toBeTruthy();
  });
});
