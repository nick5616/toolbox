import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const start = vi.hoisted(() => vi.fn());
const match = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    PipelinesService: { ...actual.PipelinesService, Start: (...a: unknown[]) => start(...a) },
    ModulesService: { ...actual.ModulesService, Match: (...a: unknown[]) => match(...a) },
  };
});
vi.mock("@/lib/wholeImage", () => ({ wholeImageUrl: async (p: string) => `blob:test/${p}`, releaseImageUrl: () => undefined }));

import { ModuleStatus, type Descriptor } from "@/lib/api";
import { PATHS_MIME, TOOL_MIME } from "@/lib/fileDrag";
import { useModules } from "@/state/modules";
import { usePipelines } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import { installInAppDrops } from "@/shell/dropRouting";
import { usePrefs, type DesktopShortcut } from "../prefs";
import { useDesktop } from "../store";
import { Surface } from "./Surface";

// jsdom has no PointerEvent: testing-library needs one that carries coordinates.
if (typeof window.PointerEvent === "undefined") {
  class PE extends MouseEvent {
    pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  }
  (window as unknown as { PointerEvent: unknown }).PointerEvent = PE;
}

function mod(id: string, name = id, exts = [".mp3"]): Descriptor {
  return { id, name, tagline: "", description: "", icon: "box", status: ModuleStatus.StatusReady, accepts: { extensions: exts, urls: false }, requires: null, recommends: null } as Descriptor;
}

const sc = (id: string, col: number, row: number, kind: DesktopShortcut["kind"] = "tool", label = ""): DesktopShortcut => ({ kind, id, label, col, row });

function dt(types: Record<string, string>) {
  return { types: Object.keys(types), getData: (k: string) => types[k] ?? "", dropEffect: "" };
}
/** jsdom has no DragEvent, so a drop carries no coordinates unless they are put on it. */
function dropAt(el: Element, dataTransfer: unknown, x: number, y: number) {
  const ev = createEvent.drop(el, { dataTransfer } as never);
  Object.defineProperty(ev, "clientX", { value: x });
  Object.defineProperty(ev, "clientY", { value: y });
  fireEvent(el, ev);
}
const filesDt = (paths: string[]) => dt({ [PATHS_MIME]: JSON.stringify(paths) });

const entry = (id: string, name: string) =>
  ({ pipeline: { id, name }, check: { ready: true, accepts: { any: true, extensions: [], urls: false }, secrets: [] }, watch: { active: false }, schedule: { active: false, next: 0 } }) as never;

let uninstall: () => void;

beforeEach(() => {
  document.elementFromPoint = () => null;
  start.mockReset();
  match.mockReset().mockResolvedValue({ matches: null, unmatched: null });
  useModules.getState().setAll([mod("stems", "Stems"), mod("trim", "Trim"), mod("upscale", "Upscale")]);
  usePipelines.setState({ entries: [entry("p1", "Proofs to picks")], runs: {} });
  usePrefs.setState({ shortcuts: [sc("stems", 0, 0), sc("trim", 0, 1), sc("p1", 1, 0, "pipeline")], wallpaper: { kind: "gradient" } });
  useDesktop.setState({ area: { w: 1000, h: 700 }, windows: {}, order: [], focused: null });
  useUI.setState({ drop: null, handoff: null, view: "desktop", paletteOpen: false });
  uninstall = installInAppDrops();
});

afterEach(() => {
  uninstall();
  cleanup();
});

const item = (name: string) => screen.getByRole("option", { name });
const names = () => screen.queryAllByRole("option").map((o) => o.getAttribute("aria-label"));

describe("shortcuts", () => {
  it("shows tools and pipelines, labels win, unknown ones are left out", () => {
    usePrefs.setState({ shortcuts: [sc("stems", 0, 0, "tool", "My stems"), sc("trim", 0, 1), sc("p1", 1, 0, "pipeline"), sc("gone", 0, 2), sc("p-gone", 1, 1, "pipeline")] });
    render(<Surface />);
    expect(names().sort()).toEqual(["My stems", "Proofs to picks", "Trim"]);
    expect(document.querySelector("[data-region=desktop]")).not.toBeNull();
  });

  it("double-click opens a tool, and a pipeline opens Pipelines on it", () => {
    render(<Surface />);
    fireEvent.doubleClick(item("Stems"));
    expect(useUI.getState().view).toBe("stems");
    fireEvent.doubleClick(item("Proofs to picks"));
    expect(useUI.getState().view).toBe("pipelines");
    expect(usePipelines.getState().selectedPipelineId).toBe("p1");
  });

  it("a click on empty desktop focuses the desktop", () => {
    useDesktop.setState({ focused: "stems" });
    const { container } = render(<Surface />);
    fireEvent.pointerDown(container.firstElementChild!, { button: 0, clientX: 600, clientY: 600 });
    expect(useDesktop.getState().focused).toBeNull();
  });

  it("is keyboard operable: arrows move the cursor, Enter opens, Delete removes only the shortcut", () => {
    render(<Surface />);
    const list = screen.getByRole("listbox", { name: "Desktop shortcuts" });
    item("Stems").focus();
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(item("Trim").getAttribute("aria-selected")).toBe("true");
    expect(item("Stems").getAttribute("aria-selected")).toBe("false");
    fireEvent.keyDown(list, { key: "ArrowRight" });
    expect(item("Proofs to picks").getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(list, { key: "Enter" });
    expect(useUI.getState().view).toBe("pipelines");

    fireEvent.keyDown(list, { key: "Delete" });
    expect(names().sort()).toEqual(["Stems", "Trim"]);
    // Only the shortcut went: the pipeline and the tools are still there.
    expect(usePipelines.getState().entries).toHaveLength(1);
    expect(Object.keys(useModules.getState().byId)).toContain("stems");
    expect(usePrefs.getState().shortcuts.map((s) => s.id).sort()).toEqual(["stems", "trim"]);
  });

  it("exactly one option is a tab stop", () => {
    render(<Surface />);
    const stops = screen.getAllByRole("option").filter((o) => o.tabIndex === 0);
    expect(stops).toHaveLength(1);
  });

  it("Ctrl+click and Shift+click extend the selection", () => {
    render(<Surface />);
    fireEvent.pointerDown(item("Stems"), { button: 0, clientX: 20, clientY: 20 });
    fireEvent.pointerUp(document, { clientX: 20, clientY: 20 });
    fireEvent.pointerDown(item("Proofs to picks"), { button: 0, ctrlKey: true, clientX: 120, clientY: 20 });
    fireEvent.pointerUp(document);
    expect(screen.getAllByRole("option", { selected: true })).toHaveLength(2);
    fireEvent.pointerDown(item("Trim"), { button: 0, shiftKey: true, clientX: 20, clientY: 120 });
    fireEvent.pointerUp(document);
    // Column order is Stems, Trim, Proofs to picks: a range from Stems.
    expect(screen.getAllByRole("option", { selected: true })).toHaveLength(2);
    expect(item("Trim").getAttribute("aria-selected")).toBe("true");
  });

  it("a rubber band selects what it meets and nothing else", () => {
    const { container } = render(<Surface />);
    const root = container.firstElementChild!;
    fireEvent.pointerDown(root, { button: 0, clientX: 2, clientY: 2 });
    fireEvent.pointerMove(document, { clientX: 70, clientY: 150 });
    fireEvent.pointerUp(document, { clientX: 70, clientY: 150 });
    expect(item("Stems").getAttribute("aria-selected")).toBe("true");
    expect(item("Trim").getAttribute("aria-selected")).toBe("true");
    expect(item("Proofs to picks").getAttribute("aria-selected")).toBe("false");
  });

  it("dragging rearranges onto the grid and saves", () => {
    render(<Surface />);
    fireEvent.pointerDown(item("Stems"), { button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerMove(document, { clientX: 50 + 88 * 2 + 5, clientY: 50 + 84 * 2 - 5 });
    fireEvent.pointerUp(document, { clientX: 50 + 88 * 2 + 5, clientY: 50 + 84 * 2 - 5 });
    const moved = usePrefs.getState().shortcuts.find((s) => s.id === "stems");
    expect(moved).toMatchObject({ col: 2, row: 2 });
    // The others keep their cells.
    expect(usePrefs.getState().shortcuts.find((s) => s.id === "trim")).toMatchObject({ col: 0, row: 1 });
  });

  it("a click without moving does not move anything", () => {
    render(<Surface />);
    fireEvent.pointerDown(item("Stems"), { button: 0, clientX: 50, clientY: 50 });
    fireEvent.pointerUp(document, { clientX: 51, clientY: 50 });
    expect(usePrefs.getState().shortcuts.find((s) => s.id === "stems")).toMatchObject({ col: 0, row: 0 });
  });
});

describe("menus and labels", () => {
  it("the shortcut menu opens, offers Run on files for pipelines, and removes only the shortcut", () => {
    render(<Surface />);
    fireEvent.contextMenu(item("Proofs to picks"), { clientX: 120, clientY: 30 });
    const menu = screen.getByRole("menu", { name: "Shortcut" });
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Open", "Run on files…", "Rename label", "Remove from desktop"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Remove from desktop" }));
    expect(names().sort()).toEqual(["Stems", "Trim"]);
    expect(usePipelines.getState().entries).toHaveLength(1);
  });

  it("a tool's menu has no Run on files", () => {
    render(<Surface />);
    fireEvent.contextMenu(item("Stems"), { clientX: 20, clientY: 30 });
    const menu = screen.getByRole("menu", { name: "Shortcut" });
    expect(within(menu).queryByRole("menuitem", { name: "Run on files…" })).toBeNull();
  });

  it("Run on files opens the pipeline's run sheet", () => {
    render(<Surface />);
    fireEvent.contextMenu(item("Proofs to picks"), { clientX: 120, clientY: 30 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Run on files…" }));
    expect(usePipelines.getState().runSheet).toEqual({ pipelineId: "p1", inputs: [] });
  });

  it("renames a label (F2, Enter) and clearing it goes back to the name", () => {
    render(<Surface />);
    item("Stems").focus();
    fireEvent.keyDown(screen.getByRole("listbox"), { key: "F2" });
    const input = screen.getByLabelText("Label for Stems");
    fireEvent.change(input, { target: { value: "Vocals" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(usePrefs.getState().shortcuts.find((s) => s.id === "stems")?.label).toBe("Vocals");
    expect(names()).toContain("Vocals");

    fireEvent.keyDown(screen.getByRole("listbox"), { key: "F2" });
    const again = screen.getByLabelText("Label for Vocals");
    fireEvent.change(again, { target: { value: "Stems" } });
    fireEvent.keyDown(again, { key: "Enter" });
    expect(usePrefs.getState().shortcuts.find((s) => s.id === "stems")?.label).toBe("");
  });

  it("the empty desktop's menu", () => {
    const { container } = render(<Surface />);
    fireEvent.contextMenu(container.firstElementChild!, { clientX: 500, clientY: 500 });
    const menu = screen.getByRole("menu", { name: "Desktop" });
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["New shortcut…", "Arrange by name", "Hide widgets", "Expand all groups", "Collapse all groups", "Change wallpaper…", "Desktop settings"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "New shortcut…" }));
    expect(useUI.getState().paletteOpen).toBe(true);
  });

  it("Hide widgets turns them all off and the item flips to Show widgets", () => {
    const { container } = render(<Surface />);
    fireEvent.contextMenu(container.firstElementChild!, { clientX: 500, clientY: 500 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide widgets" }));
    expect(usePrefs.getState().widgets.every((w) => !w.on)).toBe(true);
    fireEvent.contextMenu(container.firstElementChild!, { clientX: 500, clientY: 500 });
    expect(screen.getByRole("menuitem", { name: "Show widgets" })).toBeTruthy();
  });

  it("Arrange by name sorts the labels column by column and saves", () => {
    usePrefs.setState({ shortcuts: [sc("trim", 3, 3), sc("stems", 5, 1), sc("p1", 2, 2, "pipeline")] });
    const { container } = render(<Surface />);
    fireEvent.contextMenu(container.firstElementChild!, { clientX: 500, clientY: 500 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Arrange by name" }));
    const at = (id: string) => {
      const s = usePrefs.getState().shortcuts.find((x) => x.id === id)!;
      return [s.col, s.row];
    };
    // Proofs to picks, Stems, Trim
    expect(at("p1")).toEqual([0, 0]);
    expect(at("stems")).toEqual([0, 1]);
    expect(at("trim")).toEqual([0, 2]);
  });
});

describe("drops", () => {
  it("files dropped on a tool shortcut open the tool with the ones it takes", () => {
    render(<Surface />);
    fireEvent.drop(item("Stems"), { dataTransfer: filesDt(["/a.mp3", "/b.txt"]) });
    expect(useUI.getState().handoff).toEqual({ moduleId: "stems", inputs: ["/a.mp3"] });
    expect(useUI.getState().view).toBe("stems");
  });

  it("files dropped on a pipeline shortcut run it", async () => {
    start.mockResolvedValue({ id: "r1", name: "Proofs to picks", status: "running", steps: [], inputs: [], items: [] });
    render(<Surface />);
    fireEvent.drop(item("Proofs to picks"), { dataTransfer: filesDt(["/a.mp3"]) });
    await waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    expect(start).toHaveBeenCalledWith({ pipelineId: "p1", inputs: ["/a.mp3"], secrets: {}, params: {} });
    expect(useUI.getState().view).toBe("desktop");
  });

  it("a shortcut highlights while files are over it", () => {
    render(<Surface />);
    fireEvent.dragOver(item("Stems"), { dataTransfer: filesDt(["/a.mp3"]) });
    expect(item("Stems").classList.contains("file-drop-target-active")).toBe(true);
  });

  it("files dropped on the empty desktop open the chooser, even with a tool focused", async () => {
    useUI.setState({ view: "stems" });
    const { container } = render(<Surface />);
    fireEvent.drop(container.firstElementChild!, { dataTransfer: filesDt(["/a.mp3"]) });
    await waitFor(() => expect(useUI.getState().drop).not.toBeNull());
    expect(useUI.getState().drop?.paths).toEqual(["/a.mp3"]);
    expect(useUI.getState().handoff).toBeNull();
  });

  it("a tool dragged from Start becomes a shortcut where it lands, once", () => {
    const { container } = render(<Surface />);
    const root = container.firstElementChild!;
    dropAt(root, dt({ [TOOL_MIME]: "upscale" }), 8 + 88 * 4 + 10, 8 + 84 * 2 + 10);
    expect(usePrefs.getState().shortcuts.find((s) => s.id === "upscale")).toMatchObject({ kind: "tool", col: 4, row: 2 });
    expect(names()).toContain("Upscale");
    dropAt(root, dt({ [TOOL_MIME]: "upscale" }), 20, 400);
    expect(usePrefs.getState().shortcuts.filter((s) => s.id === "upscale")).toHaveLength(1);
  });
});

describe("wallpaper", () => {
  it("shows a Library picture when chosen", async () => {
    usePrefs.setState({ wallpaper: { kind: "picture", path: "C:/Lib/sky.jpg" } });
    const { container } = render(<Surface />);
    await waitFor(() => expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:test/C:/Lib/sky.jpg"));
  });

  it("shows no picture for the gradient", () => {
    const { container } = render(<Surface />);
    expect(container.querySelector("img")).toBeNull();
  });
});

describe("a smaller desktop", () => {
  it("never overlaps shortcuts when the grid shrinks", () => {
    useDesktop.setState({ area: { w: 200, h: 200 } });
    usePrefs.setState({ shortcuts: [sc("stems", 0, 0), sc("trim", 4, 4), sc("upscale", 4, 4)] });
    render(<Surface />);
    const seen = new Set(screen.getAllByRole("option").map((o) => `${(o as HTMLElement).style.left},${(o as HTMLElement).style.top}`));
    expect(seen.size).toBe(3);
  });
});
