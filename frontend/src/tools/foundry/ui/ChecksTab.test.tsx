import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  MarkCheck: vi.fn(),
  AttachShot: vi.fn(),
  ApproveCheck: vi.fn(),
  SendBackCheck: vi.fn(),
  RunDev: vi.fn(async (_id: string) => undefined),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FoundryService: svc };
});
vi.mock("@/lib/thumbs", () => ({ useThumbState: (p: string) => ({ status: "ok", src: `thumb:${p}` }) }));
vi.mock("@/lib/copy", () => ({ copyText: vi.fn() }));

import { FoundryStage, type FoundryItem, type FoundryManualTest, type FoundryProject } from "@/lib/api";
import { copyText } from "@/lib/copy";
import { normalizeItem, useFoundry } from "@/foundry/state";
import { ChecksTab } from "./ChecksTab";

const card = (id: string, extra: Partial<FoundryManualTest> = {}): FoundryManualTest => ({
  id,
  title: `Try ${id}`,
  steps: ["Open it", "Click the thing"],
  expected: "It opens",
  result: "untested",
  note: "",
  shots: [],
  round: 0,
  ...extra,
});

function makeItem(extra: Partial<FoundryItem> = {}): FoundryItem {
  return normalizeItem({
    id: "F-1",
    projectId: "p1",
    title: "Dark mode",
    request: "",
    priority: 1,
    stage: FoundryStage.StageYourCheck,
    round: 0,
    summary: "Added a dark theme toggle.",
    checks: [card("M1"), card("M2")],
    critic: [
      { must: true, file: "src/theme.ts", text: "The toggle isn't saved" },
      { must: false, file: "", text: "Consider a system option" },
    ],
    spec: { acceptance: [{ id: "A1", text: "Toggle switches theme", automated: true }, { id: "A2", text: "Looks right", automated: false }], manualTests: [] },
    ...extra,
  } as unknown as FoundryItem);
}

function Harness({ id = "F-1" }: { id?: string }) {
  const item = useFoundry((s) => s.items[id]);
  return item ? <ChecksTab item={item} /> : null;
}

function load(item: FoundryItem, project: Partial<FoundryProject> = {}) {
  useFoundry.setState({
    items: { [item.id]: item },
    projects: { p1: { id: "p1", name: "Wizard Wars", path: "C:/repos/ww", devCmd: [], ...project } as unknown as FoundryProject },
  });
}

/** MarkCheck answers with the item as the engine would store it. */
function engineMarks() {
  svc.MarkCheck.mockImplementation(async (id: string, cid: string, result: string, note: string) => {
    const it = useFoundry.getState().items[id]!;
    return { ...it, checks: (it.checks ?? []).map((c) => (c.id === cid ? { ...c, result, note } : c)) };
  });
}

beforeEach(() => {
  for (const f of Object.values(svc)) f.mockReset();
  vi.mocked(copyText).mockReset();
  svc.ApproveCheck.mockResolvedValue(undefined);
  svc.SendBackCheck.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const off = (el: HTMLElement) => el.getAttribute("aria-disabled") === "true";

describe("ChecksTab at your check", () => {
  it("shows what was built, acceptance chips, the critic's notes and the cards", () => {
    load(makeItem());
    render(<Harness />);
    expect(screen.getByText("Added a dark theme toggle.")).toBeTruthy();
    expect(screen.getByText("A1 · tested")).toBeTruthy();
    expect(screen.getByText("A2")).toBeTruthy();
    expect(screen.getByText("must fix")).toBeTruthy();
    expect(screen.getByText("The toggle isn't saved")).toBeTruthy();
    expect(screen.getByText("Consider a system option")).toBeTruthy();
    expect(screen.getAllByRole("listitem", { name: /^M\d/ })).toHaveLength(2);
    expect(screen.getAllByText("Click the thing")).toHaveLength(2);
    expect(screen.getAllByText("It opens")).toHaveLength(2);
  });

  it("offers the project's dev command to run or copy", () => {
    load(makeItem(), { devCmd: ["npm", "run", "dev", "--", "--name", "my app"] });
    render(<Harness />);
    expect(screen.getByText('npm run dev -- --name "my app"')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Copy/ }));
    expect(copyText).toHaveBeenCalledWith('npm run dev -- --name "my app"', expect.anything());
    fireEvent.click(screen.getByRole("button", { name: /Run it/ }));
    expect(svc.RunDev).toHaveBeenCalledWith("p1");
  });

  it("keeps Approve off until every card is marked (Skip counts), then approves", async () => {
    engineMarks();
    load(makeItem());
    render(<Harness />);
    const approve = screen.getByRole("button", { name: "Approve" });
    expect(off(approve)).toBe(true);
    expect(approve.getAttribute("title")).toMatch(/other 2 cards/);
    fireEvent.click(approve);
    expect(svc.ApproveCheck).not.toHaveBeenCalled();

    fireEvent.click(within("M1")[0]!);
    await waitFor(() => expect(svc.MarkCheck).toHaveBeenCalledWith("F-1", "M1", "works", ""));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/1 of 2 marked/));
    expect(off(screen.getByRole("button", { name: "Approve" }))).toBe(true);
    fireEvent.click(within("M2")[2]!);
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/2 of 2 marked/));
    const ready = screen.getByRole("button", { name: "Approve" });
    expect(off(ready)).toBe(false);
    fireEvent.click(ready);
    await waitFor(() => expect(svc.ApproveCheck).toHaveBeenCalledWith("F-1"));
  });

  it("pressing the lit mark takes it back", async () => {
    engineMarks();
    load(makeItem({ checks: [card("M1", { result: "works" })] }));
    render(<Harness />);
    fireEvent.click(within("M1")[0]!);
    await waitFor(() => expect(svc.MarkCheck).toHaveBeenCalledWith("F-1", "M1", "untested", ""));
  });

  it("Send back needs a Doesn't or a general note", async () => {
    engineMarks();
    load(makeItem());
    render(<Harness />);
    const back = screen.getByRole("button", { name: "Send back" });
    expect(off(back)).toBe(true);
    fireEvent.change(screen.getByLabelText("General note"), { target: { value: "  the header is off " } });
    expect(off(screen.getByRole("button", { name: "Send back" }))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Send back" }));
    await waitFor(() => expect(svc.SendBackCheck).toHaveBeenCalledWith("F-1", "the header is off"));
    // Or a broken card.
    fireEvent.change(screen.getByLabelText("General note"), { target: { value: "" } });
    expect(off(screen.getByRole("button", { name: "Send back" }))).toBe(true);
    fireEvent.click(within("M2")[1]!);
    await waitFor(() => expect(svc.MarkCheck).toHaveBeenCalledWith("F-1", "M2", "broken", ""));
    await waitFor(() => expect(off(screen.getByRole("button", { name: "Send back" }))).toBe(false));
  });

  it("saves a note when the field loses focus and after a pause", async () => {
    engineMarks();
    load(makeItem());
    render(<Harness />);
    const note = screen.getByLabelText("Note for M1");
    fireEvent.change(note, { target: { value: "Flickers" } });
    fireEvent.blur(note);
    await waitFor(() => expect(svc.MarkCheck).toHaveBeenCalledWith("F-1", "M1", "untested", "Flickers"));
    svc.MarkCheck.mockClear();

    vi.useFakeTimers();
    const note2 = screen.getByLabelText("Note for M2");
    fireEvent.change(note2, { target: { value: "Slow" } });
    expect(svc.MarkCheck).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(700);
    });
    expect(svc.MarkCheck).toHaveBeenCalledWith("F-1", "M2", "untested", "Slow");
  });

  it("attaches a pasted picture and shows it as a thumbnail", async () => {
    const shot = "C:/support/foundry/items/F-1/shots/M1-1.png";
    svc.AttachShot.mockImplementation(async (id: string, cid: string) => {
      const it = useFoundry.getState().items[id]!;
      return { ...it, checks: (it.checks ?? []).map((c) => (c.id === cid ? { ...c, shots: [shot] } : c)) };
    });
    load(makeItem());
    render(<Harness />);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 9, 9]);
    const file = { arrayBuffer: async () => png.buffer } as unknown as File;
    const clipboardData = { items: [{ kind: "file", type: "image/png", getAsFile: () => file }] };
    fireEvent.paste(screen.getByLabelText("Note for M1"), { clipboardData });
    await waitFor(() => expect(svc.AttachShot).toHaveBeenCalledWith("F-1", "M1", btoa(String.fromCharCode(...png))));
    const img = await screen.findByRole("img", { name: /Screenshot 1 for M1/ });
    expect(img.getAttribute("src")).toBe(`thumb:${shot}`);
  });

  it("a text paste is left alone", () => {
    load(makeItem());
    render(<Harness />);
    const clipboardData = { items: [{ kind: "string", type: "text/plain", getAsFile: () => null }] };
    fireEvent.paste(screen.getByLabelText("Note for M1"), { clipboardData });
    expect(svc.AttachShot).not.toHaveBeenCalled();
  });

  it("foundry:sendback focuses the general note (only for this item)", () => {
    load(makeItem());
    render(<Harness />);
    const note = screen.getByLabelText("General note");
    window.dispatchEvent(new CustomEvent("foundry:sendback", { detail: { id: "F-9" } }));
    expect(document.activeElement).not.toBe(note);
    window.dispatchEvent(new CustomEvent("foundry:sendback", { detail: { id: "F-1" } }));
    expect(document.activeElement).toBe(note);
    (note as HTMLElement).blur();
    window.dispatchEvent(new CustomEvent("foundry:sendback"));
    expect(document.activeElement).toBe(note);
  });
});

describe("ChecksTab outside your check", () => {
  it("is read-only: results, notes, round chips, no buttons", () => {
    load(
      makeItem({
        stage: FoundryStage.StageReady,
        round: 1,
        checks: [card("M1", { result: "works", round: 0 }), card("M2", { result: "broken", note: "Was slow", round: 1 }), card("M3")],
      }),
    );
    render(<Harness />);
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Works" })).toBeNull();
    expect(screen.queryByLabelText("General note")).toBeNull();
    expect(screen.getByText("Works")).toBeTruthy();
    expect(screen.getByText("Doesn't work")).toBeTruthy();
    expect(screen.getByText("Not tried")).toBeTruthy();
    expect(screen.getByText("Was slow")).toBeTruthy();
    expect(screen.getByText("round 1")).toBeTruthy();
  });

  it("says so when there are no checks", () => {
    load(makeItem({ stage: FoundryStage.StageBuilding, checks: [], critic: [], summary: "" }));
    render(<Harness />);
    expect(screen.getByText("No checks for this item")).toBeTruthy();
  });
});

/** The Works / Doesn't / Skip buttons of one card. */
function within(cardId: string): HTMLElement[] {
  const li = screen.getByRole("listitem", { name: new RegExp(`^${cardId} `) });
  return Array.from(li.querySelectorAll<HTMLElement>("[aria-pressed]"));
}
