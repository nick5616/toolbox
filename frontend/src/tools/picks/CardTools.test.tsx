import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    PicksService: { Save: vi.fn().mockResolvedValue({}) },
    FilesService: { ImageThumb: vi.fn().mockResolvedValue("data:image/jpeg;base64,AAAA"), PickWith: vi.fn(), Stat: vi.fn() },
    MediaService: { URLFor: vi.fn(async (p: string) => `/media/t/${p}`) },
  };
});

import { CardTools, LabelDots, LabelManager, LabelMenu } from "./CardTools";
import { flatDoc } from "./fixtures";
import { PICKED, REJECTED, type Doc } from "./logic";
import { usePicks } from "./store";

const ALBUM = { id: "album", name: "For the album", color: "blue" };
const PRINT = { id: "print", name: "Print", color: "green" };

function withDoc(tweak: (d: Doc) => Doc = (d) => d): Doc {
  const doc = tweak(flatDoc(6));
  act(() => usePicks.getState().openDoc("p1", doc));
  return doc;
}

beforeEach(() => {
  window.localStorage.clear();
  usePicks.getState().closeSession();
});
afterEach(() => usePicks.getState().closeSession());

function spies() {
  const s = {
    togglePick: vi.fn(),
    toggleReject: vi.fn(),
    toggleLabelOn: vi.fn(),
    openLabelMenu: vi.fn(),
    openInspect: vi.fn(),
    addLabel: vi.fn(() => "new"),
    editLabel: vi.fn(),
    deleteLabel: vi.fn(),
    closeLabelMenu: vi.fn(),
  };
  act(() => usePicks.setState(s));
  return s;
}

describe("CardTools", () => {
  it("each button calls its action on the picture", async () => {
    withDoc();
    const s = spies();
    render(<CardTools item={2} list={[2, 0, 1]} />);
    await userEvent.click(screen.getByRole("button", { name: "Mark as pick" }));
    expect(s.togglePick).toHaveBeenCalledWith([2]);
    await userEvent.click(screen.getByRole("button", { name: "Mark as favorite" }));
    expect(s.toggleLabelOn).toHaveBeenCalledWith([2], "fav");
    await userEvent.click(screen.getByRole("button", { name: "Mark as reject" }));
    expect(s.toggleReject).toHaveBeenCalledWith([2]);
    await userEvent.click(screen.getByRole("button", { name: "Labels…" }));
    expect(s.openLabelMenu).toHaveBeenCalledWith([2]);
    await userEvent.click(screen.getByRole("button", { name: "Look closer" }));
    expect(s.openInspect).toHaveBeenCalledWith(2, [2, 0, 1]);
  });

  it("acts on the group when the card is in it, otherwise on the card", async () => {
    withDoc();
    const s = spies();
    const { rerender } = render(<CardTools item={1} group={[0, 1, 4]} />);
    await userEvent.click(screen.getByRole("button", { name: "Mark as pick" }));
    expect(s.togglePick).toHaveBeenLastCalledWith([0, 1, 4]);
    rerender(<CardTools item={3} group={[0, 1, 4]} />);
    await userEvent.click(screen.getByRole("button", { name: "Mark as pick" }));
    expect(s.togglePick).toHaveBeenLastCalledWith([3]);
    // Look closer without a list lets the store pick what the screen shows.
    await userEvent.click(screen.getByRole("button", { name: "Look closer" }));
    expect(s.openInspect).toHaveBeenLastCalledWith(3);
  });

  it("shows the current state with aria-pressed", () => {
    withDoc((d) => ({
      ...d,
      items: d.items.map((it, i) => (i === 0 ? { ...it, state: PICKED, labels: ["fav"] } : i === 1 ? { ...it, state: REJECTED } : it)),
    }));
    const { unmount } = render(<CardTools item={0} />);
    expect(screen.getByRole("button", { name: "Mark as pick" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Mark as favorite" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "Mark as reject" }).getAttribute("aria-pressed")).toBe("false");
    unmount();
    render(<CardTools item={1} />);
    expect(screen.getByRole("button", { name: "Mark as reject" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("clicks, double clicks and presses never reach the card underneath", async () => {
    withDoc();
    spies();
    const click = vi.fn();
    const down = vi.fn();
    const dbl = vi.fn();
    render(
      <div onClick={click} onPointerDown={down} onDoubleClick={dbl}>
        <CardTools item={0} />
      </div>,
    );
    const pick = screen.getByRole("button", { name: "Mark as pick" });
    await userEvent.click(pick);
    await userEvent.dblClick(pick);
    expect(click).not.toHaveBeenCalled();
    expect(down).not.toHaveBeenCalled();
    expect(dbl).not.toHaveBeenCalled();
  });

  it("Enter on a tool button does not also reach the stage's keys", () => {
    withDoc();
    spies();
    const key = vi.fn();
    window.addEventListener("keydown", key);
    render(<CardTools item={0} />);
    fireEvent.keyDown(screen.getByRole("button", { name: "Mark as pick" }), { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("button", { name: "Mark as pick" }), { key: "p" });
    window.removeEventListener("keydown", key);
    expect(key).toHaveBeenCalledTimes(1); // only the P: Enter and Space are the button's own
  });
});

describe("LabelDots", () => {
  it("shows a heart, up to four dots and +n, and names them", () => {
    const own = ["a", "b", "c", "d", "e", "f"].map((id) => ({ id, name: `Label ${id}`, color: "red" }));
    withDoc((d) => ({ ...d, labels: own, items: d.items.map((it, i) => (i === 0 ? { ...it, labels: ["fav", "a", "b", "c", "d", "e", "f"] } : it)) }));
    render(<LabelDots item={0} />);
    const dots = screen.getByTestId("label-dots");
    expect(dots.querySelectorAll("[data-label]")).toHaveLength(4);
    expect(dots.textContent).toBe("+2");
    expect(dots.getAttribute("data-tip")).toBe("Favorite, Label a, Label b, Label c, Label d, Label e, Label f");
  });

  it("shows nothing for a picture without labels", () => {
    withDoc();
    render(<LabelDots item={0} />);
    expect(screen.queryByTestId("label-dots")).toBeNull();
  });
});

describe("LabelMenu", () => {
  function openMenu(items: number[]) {
    withDoc((d) => ({ ...d, labels: [ALBUM, PRINT], items: d.items.map((it, i) => (i === 0 ? { ...it, labels: ["album"] } : it)) }));
    const s = spies();
    act(() => usePicks.setState({ labelMenu: { items } }));
    return s;
  }

  it("lists Favorite and the session's labels and toggles one on a click", async () => {
    const s = openMenu([0]);
    render(<LabelMenu />);
    const rows = screen.getAllByRole("menuitemcheckbox");
    expect(rows.map((r) => r.textContent?.replace(/[0-9]+$/, "").trim())).toEqual(["Favorite", "For the album", "Print"]);
    expect(rows[1]!.getAttribute("aria-checked")).toBe("true");
    expect(rows[2]!.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(rows[2]!);
    expect(s.toggleLabelOn).toHaveBeenCalledWith([0], "print");
  });

  it("shows a mixed state when only some pictures carry the label", () => {
    openMenu([0, 1]);
    render(<LabelMenu />);
    expect(screen.getByRole("menuitemcheckbox", { name: /For the album/ }).getAttribute("aria-checked")).toBe("mixed");
  });

  it("1 to 9 toggle the nth label and Esc or T closes", () => {
    const s = openMenu([0]);
    render(<LabelMenu />);
    const menu = screen.getByRole("menu");
    fireEvent.keyDown(menu, { key: "3" });
    expect(s.toggleLabelOn).toHaveBeenCalledWith([0], "print");
    fireEvent.keyDown(menu, { key: "1" });
    expect(s.toggleLabelOn).toHaveBeenLastCalledWith([0], "fav");
    fireEvent.keyDown(menu, { key: "t" });
    expect(s.closeLabelMenu).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(s.closeLabelMenu).toHaveBeenCalledTimes(2);
  });

  it("a click outside closes it", () => {
    const s = openMenu([0]);
    render(<LabelMenu />);
    fireEvent.pointerDown(document.body);
    expect(s.closeLabelMenu).toHaveBeenCalled();
  });

  it("adds a new label on Enter, for these pictures", async () => {
    const s = openMenu([0, 2]);
    render(<LabelMenu />);
    const field = screen.getByRole("textbox", { name: "New label" });
    await userEvent.type(field, "Cover");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(s.addLabel).toHaveBeenCalledWith("Cover", undefined, [0, 2]);
  });

  it("says why a label can't be added and doesn't add it", async () => {
    const s = openMenu([0]);
    render(<LabelMenu />);
    const field = screen.getByRole("textbox", { name: "New label" });
    await userEvent.type(field, "print");
    expect(screen.getByRole("alert").textContent).toBe("There's a label with that name");
    fireEvent.keyDown(field, { key: "Enter" });
    expect(s.addLabel).not.toHaveBeenCalled();
  });

  it("is anchored on the card of the first picture when it is on screen", () => {
    withDoc((d) => ({ ...d, labels: [ALBUM] }));
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const box = (left: number, top: number, w: number, h: number) => ({ left, top, width: w, height: h, right: left + w, bottom: top + h, x: left, y: top, toJSON: () => ({}) });
      if (this.getAttribute("data-testid") === "host") return box(0, 0, 800, 600);
      if (this.getAttribute("data-item") === "2") return box(100, 50, 120, 90);
      return rect.call(this);
    };
    try {
      render(
        <div data-testid="host">
          <div data-item="2" />
          <LabelMenu />
        </div>,
      );
      act(() => usePicks.setState({ labelMenu: { items: [2] } }));
      const menu = screen.getByRole("menu");
      expect(menu.style.left).toBe("100px");
      expect(menu.style.top).toBe("144px"); // under the card
      expect(menu.hasAttribute("data-centered")).toBe(false);
    } finally {
      Element.prototype.getBoundingClientRect = rect;
    }
  });

  it("Edit labels… closes the menu and opens the manager", async () => {
    const s = openMenu([0]);
    render(<LabelMenu />);
    await userEvent.click(screen.getByRole("menuitem", { name: /Edit labels/ }));
    expect(s.closeLabelMenu).toHaveBeenCalled();
    expect(screen.getByRole("dialog", { name: "Labels" })).toBeTruthy();
  });
});

describe("LabelManager", () => {
  it("renames and recolours a label", async () => {
    withDoc((d) => ({ ...d, labels: [ALBUM, PRINT] }));
    const s = spies();
    render(<LabelManager onClose={() => undefined} />);
    const rows = screen.getAllByTestId("manage-row");
    expect(rows).toHaveLength(2);
    const name = within(rows[0]!).getByRole("textbox");
    await userEvent.clear(name);
    await userEvent.type(name, "Album 2");
    fireEvent.keyDown(name, { key: "Enter" });
    expect(s.editLabel).toHaveBeenCalledWith("album", { name: "Album 2" });
    await userEvent.click(within(rows[1]!).getByRole("button", { name: "purple" }));
    expect(s.editLabel).toHaveBeenLastCalledWith("print", { color: "purple" });
  });

  it("asks before deleting and says how many pictures carry the label", async () => {
    withDoc((d) => ({ ...d, labels: [ALBUM], items: d.items.map((it, i) => (i < 3 ? { ...it, labels: ["album"] } : it)) }));
    const s = spies();
    render(<LabelManager onClose={() => undefined} />);
    await userEvent.click(screen.getByRole("button", { name: "Delete For the album" }));
    const confirm = screen.getByRole("dialog", { name: /Delete "For the album"\?/ });
    expect(confirm.textContent).toContain("3 pictures carry this label");
    expect(s.deleteLabel).not.toHaveBeenCalled();
    // Cancel keeps it.
    await userEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(s.deleteLabel).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Delete For the album" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete label" }));
    expect(s.deleteLabel).toHaveBeenCalledWith("album");
  });

  it("says so when there are no labels of your own", () => {
    withDoc();
    render(<LabelManager onClose={() => undefined} />);
    expect(screen.getByText(/No labels of your own yet/)).toBeTruthy();
  });
});
