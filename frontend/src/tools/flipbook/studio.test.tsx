import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  size: { width: 1400, height: 700 },
  doc: null as unknown,
  load: vi.fn(),
}));

vi.mock("@/lib/useElementSize", () => ({ useElementSize: () => h.size }));
vi.mock("@/lib/windows", async (orig) => {
  const real = await orig<typeof import("@/lib/windows")>();
  return { ...real, relayOn: () => () => undefined, relaySend: async () => undefined, popOutPart: vi.fn(async () => undefined), closeWindow: vi.fn(async () => undefined) };
});
vi.mock("@/lib/api", async (orig) => {
  const real = await orig<typeof import("@/lib/api")>();
  return {
    ...real,
    FlipbookService: new Proxy(
      {},
      {
        get: (_t, k: string) => {
          if (k === "Load") return h.load;
          if (k === "Stamps") return async () => [];
          if (k === "Inks") return async () => ({});
          return vi.fn(async () => undefined);
        },
      },
    ),
  };
});

import { popOutPart, setCurrentWindowForTest } from "@/lib/windows";
import { useWindows } from "@/state/windows";
import { editFrames, flushNow, newFrame, openFlipbook, persist, redo, undo } from "./actions";
import { newFrameAfter } from "./doc";
import { StagePreview } from "./StagePreview";
import { Studio } from "./Studio";
import { useFlipbook } from "./store";
import { installFakeEngine, makeDoc, setViewport, type FakeEngine } from "./testkit";

let fake: FakeEngine;

async function mountStudio(frames = 3) {
  h.load.mockResolvedValue(makeDoc(frames));
  await act(async () => {
    await openFlipbook("p1", "Sketch");
  });
  return render(<Studio projectId="p1" onBack={() => undefined} />);
}

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  fake = installFakeEngine();
  setViewport(1400, 800);
  h.size = { width: 1400, height: 700 };
  setCurrentWindowForTest(null);
  useWindows.setState({ open: [] });
  localStorage.clear();
});
afterEach(() => {
  fake.restore();
  useFlipbook.getState().close();
  setCurrentWindowForTest(null);
});

describe("layouts", () => {
  it("chooses side by side from 1.3:1 and stacked below it, until you choose", async () => {
    await mountStudio();
    const root = screen.getByTestId("flipbook-studio");
    expect(root.getAttribute("data-layout")).toBe("side");
    expect(screen.getByRole("region", { name: "Stage" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Desk" })).toBeTruthy();
  });

  it("stacks in a portrait window", async () => {
    h.size = { width: 800, height: 900 };
    await mountStudio();
    expect(screen.getByTestId("flipbook-studio").getAttribute("data-layout")).toBe("stacked");
  });

  it("Desk only hides the Stage, and the choice is saved in the document's view", async () => {
    await mountStudio();
    await userEvent.click(screen.getByRole("button", { name: /^Desk only/ }));
    expect(screen.getByTestId("flipbook-studio").getAttribute("data-layout")).toBe("desk");
    expect(screen.queryByTestId("stage-col")).toBeNull();
    const saved = fake.saver.schedule.mock.calls.at(-1)?.[0] as { view: string };
    expect(JSON.parse(saved.view).layout).toBe("desk");
  });

  it("an open Stage window means Desk only", async () => {
    await mountStudio();
    act(() => useWindows.setState({ open: ["part:flipbook.stage"] }));
    expect(screen.getByTestId("flipbook-studio").getAttribute("data-layout")).toBe("desk");
    act(() => useWindows.setState({ open: [] }));
    expect(screen.getByTestId("flipbook-studio").getAttribute("data-layout")).toBe("side");
  });

  it("swapping the screens flips their order", async () => {
    await mountStudio();
    await userEvent.click(screen.getByRole("button", { name: "Swap the screens" }));
    expect(useFlipbook.getState().view.swapped).toBe(true);
    expect(document.querySelector("[data-swapped]")).toBeTruthy();
  });
});

describe("the Stage in a window", () => {
  it("saves first, then opens the flipbook.stage part", async () => {
    await mountStudio();
    await userEvent.click(screen.getByRole("button", { name: "Stage in a window" }));
    await waitFor(() => expect(popOutPart).toHaveBeenCalled());
    expect(fake.saver.flush).toHaveBeenCalled();
    expect(vi.mocked(popOutPart).mock.calls.at(-1)?.[0]).toBe("flipbook.stage");
  });
});

describe("compact trays at 960 x 600", () => {
  it("shows four buttons and opens the pickers as popovers", async () => {
    setViewport(960, 600);
    h.size = { width: 960, height: 520 };
    await mountStudio();
    expect(screen.getByTestId("flipbook-studio").getAttribute("data-compact")).toBe("true");
    expect(screen.queryByRole("group", { name: "Inks" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Inks" }));
    const pop = screen.getByRole("dialog", { name: "Inks" });
    expect(within(pop).getByRole("group", { name: "Inks" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Inks" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: /^Pen size/ }));
    expect(within(screen.getByRole("dialog", { name: "Pen size" })).getByRole("group", { name: "Pen size" })).toBeTruthy();
  });

  it("shows everything inline in a big window", async () => {
    await mountStudio();
    expect(screen.getByRole("group", { name: "Inks" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Pen size" })).toBeTruthy();
    expect(screen.getByRole("group", { name: "Tone pattern" })).toBeTruthy();
  });

  it("collapses the hinge into More… when it has no room", async () => {
    h.size = { width: 700, height: 420 };
    await mountStudio();
    const hinge = screen.getAllByTestId("hinge")[0] as HTMLElement;
    // the mocked size is the same for every element, so the horizontal hinge collapses below 860 px
    expect(hinge.getAttribute("data-collapsed") === "true" || screen.queryByRole("button", { name: /^More:/ }) !== null).toBe(true);
  });
});

describe("the hinge", () => {
  it("types a frame number into the counter", async () => {
    await mountStudio(5);
    await userEvent.click(screen.getByRole("button", { name: /^Frame 1 of 5/ }));
    const input = screen.getByRole("textbox", { name: "Go to frame number" });
    await userEvent.clear(input);
    await userEvent.type(input, "4{Enter}");
    expect(useFlipbook.getState().frameIndex).toBe(3);
    expect(screen.getByRole("button", { name: /^Frame 4 of 5/ })).toBeTruthy();
  });

  it("clamps a number that's too big, and Esc leaves the frame alone", async () => {
    await mountStudio(5);
    await userEvent.click(screen.getByRole("button", { name: /^Frame 1 of 5/ }));
    await userEvent.type(screen.getByRole("textbox", { name: "Go to frame number" }), "{Control>}a{/Control}99{Enter}");
    expect(useFlipbook.getState().frameIndex).toBe(4);
    await userEvent.click(screen.getByRole("button", { name: /^Frame 5 of 5/ }));
    await userEvent.type(screen.getByRole("textbox", { name: "Go to frame number" }), "{Escape}");
    expect(useFlipbook.getState().frameIndex).toBe(4);
    expect(screen.queryByRole("textbox", { name: "Go to frame number" })).toBeNull();
  });

  it("plays and stops from the transport, and the hold counts ticks", async () => {
    await mountStudio();
    await userEvent.click(screen.getByRole("button", { name: "Play from this frame" }));
    expect(useFlipbook.getState().playing).toBe(true);
    expect(screen.getByRole("img", { name: "Stage, playing" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(useFlipbook.getState().playing).toBe(false);
    await userEvent.click(screen.getByRole("button", { name: "Hold this frame for one tick more" }));
    expect(useFlipbook.getState().doc?.frames[0]?.hold).toBe(2);
    expect(screen.getByLabelText("Hold 2 ticks")).toBeTruthy();
  });
});

describe("the reel", () => {
  it("is a listbox: arrows move, Shift+arrows extend, Home and End jump", async () => {
    await mountStudio(5);
    const list = screen.getByRole("listbox", { name: /^Reel/ });
    act(() => list.focus());
    await userEvent.keyboard("{ArrowRight}");
    expect(useFlipbook.getState().frameIndex).toBe(1);
    await userEvent.keyboard("{Shift>}{ArrowRight}{ArrowRight}{/Shift}");
    expect(useFlipbook.getState().frameIndex).toBe(3);
    expect(useFlipbook.getState().anchor).toBe(1);
    const selected = within(list).getAllByRole("option").filter((o) => o.getAttribute("aria-selected") === "true");
    expect(selected).toHaveLength(3);
    await userEvent.keyboard("{End}");
    expect(useFlipbook.getState().frameIndex).toBe(4);
    await userEvent.keyboard("{Home}");
    expect(useFlipbook.getState().frameIndex).toBe(0);
  });

  it("clicking goes to a frame and Shift-click selects a range; holds show as ×n", async () => {
    await mountStudio(5);
    const opts = within(screen.getByRole("listbox", { name: /^Reel/ })).getAllByRole("option");
    await userEvent.click(opts[2] as HTMLElement);
    expect(useFlipbook.getState().frameIndex).toBe(2);
    fireEvent.click(opts[4] as HTMLElement, { shiftKey: true });
    expect(useFlipbook.getState().anchor).toBe(2);
    expect(useFlipbook.getState().frameIndex).toBe(4);
    await userEvent.click(screen.getByRole("button", { name: "Frame actions" }));
    await userEvent.click(screen.getByRole("menuitem", { name: /Set hold: ×2/ }));
    expect(useFlipbook.getState().doc?.frames.map((f) => f.hold)).toEqual([1, 1, 2, 2, 2]);
    expect(within(screen.getByRole("listbox", { name: /^Reel/ })).getAllByText("×2")).toHaveLength(3);
  });

  it("the context menu has the frame actions", async () => {
    await mountStudio(3);
    fireEvent.contextMenu(screen.getByRole("listbox", { name: /^Reel/ }));
    const menu = screen.getByRole("menu", { name: "Frame actions" });
    const names = within(menu).getAllByRole("menuitem").map((m) => m.textContent ?? "");
    for (const want of ["Cut", "Copy", "Paste", "Duplicate", "Delete", "Reverse", "Ping-pong", "Set hold: ×1"]) expect(names.some((n) => n.includes(want))).toBe(true);
  });
});

describe("history and autosave", () => {
  it("new frame, undo and redo are one step each", async () => {
    await mountStudio(2);
    await act(async () => void (await newFrame()));
    expect(useFlipbook.getState().doc?.frames).toHaveLength(3);
    expect(useFlipbook.getState().frameIndex).toBe(1);
    expect(screen.getByRole("button", { name: "Undo" }).getAttribute("aria-disabled")).toBeNull();
    await act(async () => void (await undo()));
    expect(useFlipbook.getState().doc?.frames).toHaveLength(2);
    expect(useFlipbook.getState().frameIndex).toBe(0);
    await act(async () => void (await redo()));
    expect(useFlipbook.getState().doc?.frames).toHaveLength(3);
  });

  it("undoing a frame delete brings the frame (and its drawing) back", async () => {
    await mountStudio(3);
    useFlipbook.getState().setFrame(1);
    const id = useFlipbook.getState().doc?.frames[1]?.id as string;
    await act(async () => void (await import("./actions").then((a) => a.deleteFrames())));
    expect(useFlipbook.getState().doc?.frames.map((f) => f.id)).not.toContain(id);
    await act(async () => void (await undo()));
    expect(useFlipbook.getState().doc?.frames.map((f) => f.id)).toContain(id);
  });

  it("an edit schedules the autosave with the view in the document, and the header says Saving…", async () => {
    await mountStudio(2);
    await act(async () => void (await newFrame()));
    expect(fake.saver.schedule).toHaveBeenCalled();
    const [doc, name] = fake.saver.schedule.mock.calls.at(-1) as [{ frames: unknown[]; view: string }, string];
    expect(doc.frames).toHaveLength(3);
    expect(name).toBe("Sketch");
    expect(JSON.parse(doc.view).tool).toBe("pen");
    expect(screen.getByTestId("save-status").textContent).toBe("Saving…");
    await act(async () => flushNow());
    expect(screen.getByTestId("save-status").textContent).toBe("Saved");
  });

  it("a failed save shows Not saved — retrying", async () => {
    await mountStudio(2);
    fake.saver.flush.mockImplementationOnce(async () => {
      fake.saver.status = "retrying";
      throw new Error("disk full");
    });
    await act(async () => void (await flushNow().catch(() => undefined)));
    expect(screen.getByTestId("save-status").textContent).toBe("Not saved — retrying");
  });

  it("flipping frames saves when something is pending", async () => {
    await mountStudio(3);
    await act(async () => void (await newFrame()));
    fake.saver.flush.mockClear();
    const { goTo } = await import("./actions");
    act(() => goTo(0));
    expect(fake.saver.flush).toHaveBeenCalled();
  });

  it("stops at 999 frames and says so", async () => {
    h.load.mockResolvedValue(makeDoc(999));
    await act(async () => void (await openFlipbook("p1", "Big")));
    expect(await editFrames((f, cur) => newFrameAfter(f, cur))).toBe(false);
    await act(async () => void (await newFrame()));
    expect(useFlipbook.getState().doc?.frames).toHaveLength(999);
    expect(useFlipbook.getState().hint).toMatch(/999 frames/);
  });
});

describe("the Stage window (a replica)", () => {
  it("never saves or edits", async () => {
    await mountStudio(2);
    fake.saver.schedule.mockClear();
    fake.saver.flush.mockClear();
    setCurrentWindowForTest({ kind: "part", key: "part:flipbook.stage", view: "flipbook", part: "flipbook.stage", params: new URLSearchParams() });
    persist();
    await flushNow();
    expect(await newFrame()).toBe(false);
    await undo();
    expect(fake.saver.schedule).not.toHaveBeenCalled();
    expect(fake.saver.flush).not.toHaveBeenCalled();
    expect(useFlipbook.getState().doc?.frames).toHaveLength(2);
  });

  it("shows the Stage edge to edge with a minimal overlay", async () => {
    await mountStudio(2);
    setCurrentWindowForTest({ kind: "part", key: "part:flipbook.stage", view: "flipbook", part: "flipbook.stage", params: new URLSearchParams() });
    render(<StagePreview />);
    const stages = screen.getAllByTestId("stage");
    const replica = stages.at(-1) as HTMLElement;
    expect(within(replica).getByText("1 / 2")).toBeTruthy();
    expect(within(replica).getByText("8 fps")).toBeTruthy();
    expect(within(replica).getByRole("img", { name: "Stage, frame 1" })).toBeTruthy();
  });
});

describe("accessibility", () => {
  it("labels the Desk and the Stage, and the Desk follows the frame", async () => {
    await mountStudio(3);
    expect(screen.getByRole("application", { name: "Desk, frame 1 of 3, layer Top" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Stage, frame 1" })).toBeTruthy();
    act(() => useFlipbook.getState().setFrame(1));
    expect(screen.getByRole("application", { name: "Desk, frame 2 of 3, layer Top" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Stage, frame 2" })).toBeTruthy();
  });

  it("announces frame changes politely", async () => {
    await mountStudio(3);
    const live = screen.getByTestId("live-frame");
    expect(live.getAttribute("aria-live")).toBe("polite");
    act(() => useFlipbook.getState().setFrame(2));
    await waitFor(() => expect(live.textContent).toBe("Frame 3 of 3"));
  });

  it("every control has a name, and every tool says its key", async () => {
    await mountStudio(3);
    for (const b of screen.getAllByRole("button")) {
      const name = b.getAttribute("aria-label") || b.textContent?.trim() || "";
      expect(name, b.outerHTML).not.toBe("");
    }
    const tools = within(screen.getByRole("toolbar", { name: "Tools" })).getAllByRole("button");
    const keys = tools.map((t) => t.getAttribute("data-tip-kbd")).filter(Boolean);
    expect(keys).toEqual(expect.arrayContaining(["P", "E", "L", "G", "S", "T", "I", "H", "Q"]));
    expect(screen.getByRole("toolbar", { name: /^Hinge/ })).toBeTruthy();
    expect(screen.getByRole("toolbar", { name: "Panels" })).toBeTruthy();
  });

  it("a tool is a toggle and the keys switch tools", async () => {
    await mountStudio(3);
    const pen = screen.getByRole("button", { name: "Pen" });
    expect(pen.getAttribute("aria-pressed")).toBe("true");
    await userEvent.keyboard("e");
    expect(useFlipbook.getState().view.tool).toBe("eraser");
    expect(screen.getByRole("button", { name: "Eraser" }).getAttribute("aria-pressed")).toBe("true");
    await userEvent.keyboard("o");
    expect(useFlipbook.getState().onionOn).toBe(false);
    await userEvent.keyboard("n");
    await waitFor(() => expect(useFlipbook.getState().doc?.frames).toHaveLength(4));
  });

  it("the Desk is focusable and the layer lock shows a hint instead of drawing", async () => {
    await mountStudio(2);
    const desk = screen.getByTestId("desk");
    expect(desk.tabIndex).toBe(0);
    const { setLayerProps } = await import("./actions");
    act(() => void setLayerProps("a", { locked: true }));
    fireEvent.pointerDown(desk, { button: 0, clientX: 5, clientY: 5, pointerId: 1 });
    await waitFor(() => expect(useFlipbook.getState().hint).toBe("Top is locked"));
  });
});
