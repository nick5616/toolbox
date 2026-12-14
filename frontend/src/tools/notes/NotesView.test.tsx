import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  list: vi.fn(),
  open: vi.fn(),
  save: vi.fn(),
  daily: vi.fn(),
  create: vi.fn(),
  sendToToday: vi.fn(),
  backlinks: vi.fn(),
  unlinked: vi.fn(),
}));
const handlers = vi.hoisted(() => ({ map: {} as Record<string, (d: unknown) => void> }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    NotesService: {
      List: (...a: unknown[]) => svc.list(...a),
      Open: (...a: unknown[]) => svc.open(...a),
      Save: (...a: unknown[]) => svc.save(...a),
      Daily: (...a: unknown[]) => svc.daily(...a),
      Create: (...a: unknown[]) => svc.create(...a),
      SendToToday: (...a: unknown[]) => svc.sendToToday(...a),
      Backlinks: (...a: unknown[]) => svc.backlinks(...a),
      Unlinked: (...a: unknown[]) => svc.unlinked(...a),
      AbsPath: async (p: string) => `/lib/Notes/${p}`,
      Hold: async () => undefined,
      OpenNote: async () => undefined,
      SearchTitles: async () => [],
      Headings: async () => [],
      Tags: async () => [],
    },
    LibraryService: { RevealPath: async () => undefined, SaveCopy: async () => "" },
    SettingsService: { ModuleState: async () => JSON.stringify({ tree: true, side: true }), SetModuleState: async () => undefined },
  };
});
vi.mock("@/lib/events", () => ({
  on: (name: string, cb: (d: unknown) => void) => {
    handlers.map[name] = cb;
    return () => delete handlers.map[name];
  },
}));
// The real editor is CodeMirror (covered by scan/live tests); a textarea stands in.
vi.mock("./editor/NoteEditor", async () => {
  const React = await import("react");
  return {
    default: function Stub(props: { text: string; docKey: string; revision: number; onDirty: () => void; handleRef?: React.Ref<unknown> }) {
      const ref = React.useRef<HTMLTextAreaElement>(null);
      React.useImperativeHandle(props.handleRef, () => ({ getText: () => ref.current?.value ?? "", focus: () => undefined, scrollToHeading: () => undefined, insert: () => undefined }), []);
      return <textarea ref={ref} aria-label="Note text" key={`${props.docKey}:${props.revision}`} defaultValue={props.text} onChange={props.onDirty} />;
    },
  };
});

import { NoteRow } from "./fixtures";
import { useUI } from "@/state/ui";
import NotesView from "./NotesView";

const rows = [NoteRow("Garden.md", "Garden bench"), NoteRow("Projects/Synth.md", "Synth build", { tags: ["synth"] })];
const doc = (path: string, content: string, mtime = 100) => ({ path, title: path.replace(/\.md$/, ""), content, mtime, size: content.length, created: false });

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  Object.values(svc).forEach((f) => f.mockReset());
  svc.list.mockResolvedValue({ notes: rows, folders: ["Projects"] });
  svc.open.mockImplementation(async (p: string) => doc(p, `# ${p}\n`));
  svc.save.mockResolvedValue({ mtime: 200, title: "Garden bench", conflict: false, diskTime: 0 });
  svc.daily.mockResolvedValue(doc("Daily/2026-12-13.md", "# 2026-12-13\n"));
  svc.sendToToday.mockResolvedValue(doc("Daily/2026-12-13.md", "x"));
  svc.backlinks.mockResolvedValue([]);
  svc.unlinked.mockResolvedValue([]);
  handlers.map = {};
});

afterEach(() => {
  vi.useRealTimers();
});

const view = () => render(<NotesView moduleId="notes" />);

describe("NotesView", () => {
  it("lists notes in the tree and opens one", async () => {
    view();
    await userEvent.click(await screen.findByRole("button", { name: /Garden bench/ }));
    expect((await screen.findByLabelText("Note text") as HTMLTextAreaElement).value).toBe("# Garden.md\n");
    expect(svc.open).toHaveBeenCalledWith("Garden.md");
    expect(svc.backlinks).toHaveBeenCalledWith("Garden.md");
  });

  it("autosaves a second after you stop typing, with the mtime it loaded", async () => {
    view();
    await userEvent.click(await screen.findByRole("button", { name: /Garden bench/ }));
    const box = await screen.findByLabelText("Note text");
    fireEvent.change(box, { target: { value: "# Garden\nmore" } });
    expect(screen.getByText("Unsaved")).toBeTruthy();
    expect(svc.save).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(svc.save).toHaveBeenCalledWith("Garden.md", "# Garden\nmore", 100, false);
    await waitFor(() => expect(screen.getByText("Saved")).toBeTruthy());
  });

  it("offers Keep mine / Load theirs when the file changed on disk", async () => {
    svc.save.mockResolvedValueOnce({ mtime: 0, title: "", conflict: true, diskTime: 300 });
    view();
    await userEvent.click(await screen.findByRole("button", { name: /Garden bench/ }));
    fireEvent.change(await screen.findByLabelText("Note text"), { target: { value: "mine" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(await screen.findByText(/changed on disk while you were editing/)).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Keep mine" }));
    expect(svc.save).toHaveBeenLastCalledWith("Garden.md", "mine", 100, true);
  });

  it("Today opens (and makes) the daily note", async () => {
    view();
    await userEvent.click((await screen.findAllByRole("button", { name: /Today/ }))[0]!);
    await waitFor(() => expect(svc.daily).toHaveBeenCalledWith(""));
    expect((await screen.findByLabelText("Note text") as HTMLTextAreaElement).value).toBe("# 2026-12-13\n");
  });

  it("Send to Notebook adds the file's link to today's note", async () => {
    view();
    await screen.findByRole("button", { name: /Garden bench/ });
    act(() => useUI.setState({ handoff: { moduleId: "notes", inputs: ["/lib/Music/loop.wav"], text: { title: "Transcript", body: "hello" } } }));
    await waitFor(() => expect(svc.sendToToday).toHaveBeenCalledWith(["/lib/Music/loop.wav"], "Transcript", "hello"));
    await waitFor(() => expect(svc.daily).toHaveBeenCalled());
  });

  it("reloads the list when notes change on disk", async () => {
    view();
    await screen.findByRole("button", { name: /Garden bench/ });
    svc.list.mockResolvedValue({ notes: [...rows, NoteRow("New one.md", "New one")], folders: [] });
    act(() => handlers.map["notes:changed"]?.({ paths: ["New one.md"], removed: [] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(await screen.findByRole("button", { name: /New one/ })).toBeTruthy();
  });
});
