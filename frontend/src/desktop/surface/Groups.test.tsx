import { cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/wholeImage", () => ({ wholeImageUrl: async (p: string) => `blob:test/${p}`, releaseImageUrl: () => undefined }));

import { Category, ModuleStatus, type Descriptor } from "@/lib/api";
import { PATHS_MIME, TOOL_MIME } from "@/lib/fileDrag";
import { useModules } from "@/state/modules";
import { usePipelines } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import { installInAppDrops } from "@/shell/dropRouting";
import { usePrefs } from "../prefs";
import { useDesktop } from "../store";
import { Surface } from "./Surface";

function mod(id: string, name: string, category: string, order: number, extra: Partial<Descriptor> = {}): Descriptor {
  return {
    id,
    name,
    tagline: "",
    description: "",
    icon: "box",
    category,
    order,
    status: ModuleStatus.StatusReady,
    accepts: { extensions: [".mp3"], urls: false },
    requires: null,
    recommends: null,
    ...extra,
  } as unknown as Descriptor;
}

function dt(types: Record<string, string>) {
  return { types: Object.keys(types), getData: (k: string) => types[k] ?? "", dropEffect: "", setData: vi.fn(), effectAllowed: "" };
}

let uninstall: () => void;

beforeEach(() => {
  document.elementFromPoint = () => null;
  useModules.getState().setAll([
    mod("trim", "Trim", Category.CategoryMedia, 1),
    mod("trim-pro", "Trim Pro", Category.CategoryMedia, 2, { base: "trim" }),
    mod("convert", "Convert", Category.CategoryMedia, 3),
    mod("stems", "Stems", Category.CategoryAudio, 4),
    mod("later", "Later", Category.CategoryAudio, 5, { status: ModuleStatus.StatusComingSoon }),
    mod("secret", "Secret", Category.CategoryAudio, 6, { hidden: true }),
  ]);
  usePipelines.setState({ entries: [], runs: {} });
  usePrefs.setState({ shortcuts: [], pins: [], collapsedGroups: [], wallpaper: { kind: "gradient" } });
  useDesktop.setState({ area: { w: 1000, h: 700 }, windows: {}, order: [], focused: null });
  useUI.setState({ drop: null, handoff: null, view: "desktop", paletteOpen: false });
  uninstall = installInAppDrops();
});

afterEach(() => {
  uninstall();
  cleanup();
});

const groupOf = (label: string) => screen.getByRole("region", { name: label });
const tilesIn = (label: string) => within(groupOf(label)).queryAllByRole("button").filter((b) => b.hasAttribute("data-tool-tile")).map((b) => b.getAttribute("aria-label"));

describe("tool groups", () => {
  it("shows Shortcuts first, then a group per category in order, variants after their base", () => {
    render(<Surface />);
    const labels = screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"));
    expect(labels[0]).toBe("Shortcuts");
    expect(labels.slice(1)).toHaveLength(2);
    expect(tilesIn(labels[1]!)).toEqual(["Trim", "Trim Pro", "Convert"]);
    expect(tilesIn(labels[2]!)).toEqual(["Stems"]);
  });

  it("leaves out coming-soon and hidden tools", () => {
    render(<Surface />);
    expect(screen.queryByRole("button", { name: "Later" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Secret" })).toBeNull();
  });

  it("collapsing a group hides its tiles and is remembered", () => {
    render(<Surface />);
    const head = within(groupOf("Shortcuts")).getByRole("button", { name: /Shortcuts/ });
    fireEvent.click(head);
    expect(usePrefs.getState().collapsedGroups).toEqual(["shortcuts"]);
    const audio = screen.getAllByRole("region")[2]!;
    const audioHead = within(audio).getAllByRole("button")[0]!;
    expect(within(audio).getByRole("button", { name: "Stems" })).toBeTruthy();
    fireEvent.click(audioHead);
    expect(usePrefs.getState().collapsedGroups).toContain("audio");
    expect(screen.queryByRole("button", { name: "Stems" })).toBeNull();
    expect(audioHead.getAttribute("aria-expanded")).toBe("false");
  });

  it("starts collapsed when the prefs say so", () => {
    usePrefs.setState({ collapsedGroups: ["audio"] });
    render(<Surface />);
    expect(screen.queryByRole("button", { name: "Stems" })).toBeNull();
    expect(screen.getByRole("button", { name: "Trim" })).toBeTruthy();
  });

  it("the desktop menu collapses and expands every group", () => {
    const { container } = render(<Surface />);
    fireEvent.contextMenu(container.firstElementChild!, { clientX: 500, clientY: 500 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Collapse all groups" }));
    expect(usePrefs.getState().collapsedGroups.sort()).toEqual(["audio", "media", "shortcuts"]);
    expect(screen.queryByRole("button", { name: "Trim" })).toBeNull();
    fireEvent.contextMenu(container.firstElementChild!, { clientX: 500, clientY: 500 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Expand all groups" }));
    expect(usePrefs.getState().collapsedGroups).toEqual([]);
  });
});

describe("a tool tile", () => {
  it("opens the tool on a single click", () => {
    render(<Surface />);
    fireEvent.click(screen.getByRole("button", { name: "Stems" }));
    expect(useUI.getState().view).toBe("stems");
  });

  it("opens the tool with files dropped on it (the ones it takes)", () => {
    render(<Surface />);
    const tile = screen.getByRole("button", { name: "Stems" });
    expect(tile.id).toBe("tool-drop:stems");
    expect(tile.hasAttribute("data-file-drop-target")).toBe(true);
    fireEvent.drop(tile, { dataTransfer: dt({ [PATHS_MIME]: JSON.stringify(["/a.mp3", "/b.txt"]) }) });
    expect(useUI.getState().handoff).toEqual({ moduleId: "stems", inputs: ["/a.mp3"] });
  });

  it("is a tool drag, and dropping it on the desktop adds a shortcut once", () => {
    render(<Surface />);
    const tile = screen.getByRole("button", { name: "Stems" });
    const data = dt({});
    fireEvent.dragStart(tile, { dataTransfer: data });
    expect(data.setData).toHaveBeenCalledWith(TOOL_MIME, "stems");

    const grid = document.querySelector("[data-shortcut-grid]")!;
    const drop = () => {
      const ev = createEvent.drop(grid, { dataTransfer: dt({ [TOOL_MIME]: "stems" }) } as never);
      Object.defineProperty(ev, "clientX", { value: 20 });
      Object.defineProperty(ev, "clientY", { value: 20 });
      fireEvent(grid, ev);
    };
    drop();
    drop();
    expect(usePrefs.getState().shortcuts.filter((s) => s.id === "stems")).toHaveLength(1);
    expect(screen.getByRole("option", { name: "Stems" })).toBeTruthy();
  });

  it("right-click: Open, Pin to taskbar, Add to Shortcuts, Show its results in the Library", () => {
    render(<Surface />);
    fireEvent.contextMenu(screen.getByRole("button", { name: "Stems" }), { clientX: 30, clientY: 30 });
    const menu = screen.getByRole("menu", { name: "Tool" });
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual(["Open", "Pin to taskbar", "Add to Shortcuts", "Show its results in the Library"]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Pin to taskbar" }));
    expect(usePrefs.getState().pins).toContain("stems");

    fireEvent.contextMenu(screen.getByRole("button", { name: "Stems" }), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Unpin from taskbar" }));
    expect(usePrefs.getState().pins).not.toContain("stems");

    fireEvent.contextMenu(screen.getByRole("button", { name: "Stems" }), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Add to Shortcuts" }));
    expect(usePrefs.getState().shortcuts.map((s) => s.id)).toEqual(["stems"]);

    fireEvent.contextMenu(screen.getByRole("button", { name: "Stems" }), { clientX: 30, clientY: 30 });
    fireEvent.click(screen.getByRole("menuitem", { name: "Show its results in the Library" }));
    expect(useUI.getState().view).toBe("library");
  });

  it("is keyboard operable: one tab stop per group, arrows move, the menu key opens the menu", () => {
    render(<Surface />);
    const media = screen.getAllByRole("region")[1]!;
    const tiles = within(media).getAllByRole("button").filter((b) => b.hasAttribute("data-tool-tile"));
    expect(tiles.filter((t) => t.tabIndex === 0)).toHaveLength(1);
    tiles[0]!.focus();
    const group = within(media).getByRole("group");
    fireEvent.keyDown(group, { key: "ArrowRight" });
    expect(document.activeElement).toBe(tiles[1]);
    expect(tiles[1]!.tabIndex).toBe(0);
    expect(tiles[0]!.tabIndex).toBe(-1);
    fireEvent.keyDown(group, { key: "End" });
    expect(document.activeElement).toBe(tiles[2]);
    fireEvent.keyDown(group, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(tiles[1]);
    fireEvent.keyDown(group, { key: "ContextMenu" });
    expect(screen.getByRole("menu", { name: "Tool" })).toBeTruthy();
  });
});

describe("empty desktop", () => {
  it("files dropped on the empty desktop still open the chooser", async () => {
    const { container } = render(<Surface />);
    fireEvent.drop(container.firstElementChild!, { dataTransfer: dt({ [PATHS_MIME]: JSON.stringify(["/a.mp3"]) }) });
    await vi.waitFor(() => expect(useUI.getState().drop).not.toBeNull());
  });
});
