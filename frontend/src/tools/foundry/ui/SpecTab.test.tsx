import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Note = { anchor: string; quote: string; text: string };
const approve = vi.hoisted(() => vi.fn(async (_id: string, _version: number): Promise<void> => undefined));
const sendBack = vi.hoisted(() => vi.fn(async (_id: string, _notes: Note[] | null): Promise<void> => undefined));
const saveEdit = vi.hoisted(() => vi.fn<(id: string, markdown: string, acceptance: unknown, tests: unknown) => Promise<unknown>>());
const versionsFn = vi.hoisted(() => vi.fn<(id: string) => Promise<unknown[]>>());
const exportSpec = vi.hoisted(() => vi.fn(async (_id: string, _version: number): Promise<string> => ""));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    FoundryService: {
      ...actual.FoundryService,
      ApproveSpec: approve,
      SendBackSpec: sendBack,
      SaveSpecEdit: saveEdit,
      SpecVersions: versionsFn,
      ExportSpec: exportSpec,
    },
  };
});

import { FoundryStage, type FoundryItem, type FoundryProject, type FoundrySpec } from "@/lib/api";
import { useFoundry } from "@/foundry/state";
import { SpecTab } from "./SpecTab";
import { clearAllDrafts } from "./specDraft";

function spec(over: Partial<FoundrySpec> = {}): FoundrySpec {
  return {
    version: 1,
    by: "opus",
    title: "Add dark mode",
    summary: "A short summary.",
    markdown: "## Goal\n\nShip dark mode.\n\n## Design\n\nEdit `src/theme.ts` carefully.\n\nSecond design paragraph.",
    acceptance: [
      { id: "A1", text: "Toggle works", automated: true },
      { id: "A2", text: "Looks right", automated: false },
    ],
    manualTests: [{ id: "M1", title: "Flip the switch", steps: ["Open settings", "Click the toggle"], expected: "The app turns dark", result: "untested", note: "", shots: [], round: 0 }],
    files: ["src/theme.ts"],
    size: "m",
    questions: [],
    notes: [],
    createdAt: 1,
    ...over,
  };
}

function item(over: Partial<FoundryItem> = {}): FoundryItem {
  const s = over.spec === undefined ? spec() : over.spec;
  return { id: "F-1", projectId: "p1", title: "Dark mode", stage: FoundryStage.StageSpecReview, quick: false, spec: s, specVersion: s?.version ?? 0, ...over } as FoundryItem;
}

beforeEach(() => {
  clearAllDrafts();
  versionsFn.mockResolvedValue([]);
  useFoundry.setState({ projects: { p1: { id: "p1", name: "App", scan: { dirtyFiles: [] } } as unknown as FoundryProject } });
});
afterEach(() => {
  cleanup();
  approve.mockClear();
  sendBack.mockClear();
  saveEdit.mockReset();
  versionsFn.mockReset();
  exportSpec.mockClear();
});

const sendBtn = () => screen.getByRole("button", { name: /Send back/ });
const approveBtn = () => screen.getByRole("button", { name: /Approve/ });

describe("SpecTab", () => {
  it("shows the header, acceptance chips and manual test cards", async () => {
    render(<SpecTab item={item()} />);
    expect(screen.getByLabelText("Spec version")).toBeTruthy();
    expect(screen.getByText("M")).toBeTruthy();
    expect(screen.getByText("1 file")).toBeTruthy();
    expect(screen.getByText("by Opus")).toBeTruthy();
    expect(screen.getByText("A1")).toBeTruthy();
    expect(screen.getByText("automated")).toBeTruthy();
    expect(screen.getByText("Flip the switch")).toBeTruthy();
    expect(screen.getByText("Open settings")).toBeTruthy();
    expect(screen.getByText(/The app turns dark/)).toBeTruthy();
    expect(screen.getByText("src/theme.ts").getAttribute("title")).toBe("In this repo");
    await waitFor(() => expect(versionsFn).toHaveBeenCalledWith("F-1"));
  });

  it("approves with the spec's version", async () => {
    const user = userEvent.setup();
    render(<SpecTab item={item({ spec: spec({ version: 3 }) })} />);
    await user.click(approveBtn());
    expect(approve).toHaveBeenCalledWith("F-1", 3);
  });

  it("keeps Send back off until there is a note or an answer", async () => {
    const user = userEvent.setup();
    render(<SpecTab item={item()} />);
    expect(sendBtn().getAttribute("aria-disabled")).toBe("true");
    await user.click(sendBtn());
    expect(sendBack).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("General note"), "Please add a rollback plan");
    expect(sendBtn().getAttribute("aria-disabled")).toBeNull();
    await user.click(sendBtn());
    expect(sendBack).toHaveBeenCalledWith("F-1", [{ anchor: "", quote: "", text: "Please add a rollback plan" }]);
  });

  it("turns answers to questions into notes with anchors Q<n>", async () => {
    const user = userEvent.setup();
    render(<SpecTab item={item({ spec: spec({ questions: ["Which theme library?", "Persist the choice?"] }) })} />);
    expect(screen.getByText("Which theme library?")).toBeTruthy();
    await user.type(screen.getByLabelText("Answer to question 2"), "Yes, in settings");
    await user.click(sendBtn());
    expect(sendBack).toHaveBeenCalledWith("F-1", [{ anchor: "Q2", quote: "Persist the choice?", text: "Yes, in settings" }]);
  });

  it("pins a note to a paragraph and sends it with its anchor and quote", async () => {
    const user = userEvent.setup();
    render(<SpecTab item={item()} />);
    const pins = screen.getAllByRole("button", { name: "Pin a note to this paragraph" });
    // heading Goal, p, heading Design, p, p
    await user.click(pins[3]!);
    await user.type(screen.getByLabelText("Note"), "Mention the theme file");
    await user.click(screen.getByRole("button", { name: "Add note" }));
    expect(screen.getAllByText("Mention the theme file").length).toBeGreaterThan(0);
    expect(screen.getByText("Notes (1)")).toBeTruthy();
    await user.click(sendBtn());
    expect(sendBack).toHaveBeenCalledWith("F-1", [{ anchor: "h2:design/p:1", quote: "Edit src/theme.ts carefully.", text: "Mention the theme file" }]);
  });

  it("pins notes on criteria and manual tests with A<n> and M<n> anchors", async () => {
    const user = userEvent.setup();
    render(<SpecTab item={item()} />);
    await user.click(screen.getByRole("button", { name: "Pin a note to A2" }));
    await user.type(screen.getByLabelText("Note"), "Define right");
    await user.click(screen.getByRole("button", { name: "Add note" }));
    await user.click(screen.getByRole("button", { name: "Pin a note to M1" }));
    await user.type(screen.getByLabelText("Note"), "Add a step");
    fireEvent.keyDown(screen.getByLabelText("Note"), { key: "Enter", ctrlKey: true });
    await user.click(sendBtn());
    const notes = sendBack.mock.calls[0]?.[1] ?? [];
    expect(notes.map((n) => [n.anchor, n.text])).toEqual([
      ["A2", "Define right"],
      ["M1", "Add a step"],
    ]);
  });

  it("removes a note and cancels an open note box", async () => {
    const user = userEvent.setup();
    render(<SpecTab item={item()} />);
    await user.click(screen.getByRole("button", { name: "Pin a note to A1" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Note")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Pin a note to A1" }));
    await user.type(screen.getByLabelText("Note"), "x");
    await user.click(screen.getByRole("button", { name: "Add note" }));
    await user.click(screen.getByRole("button", { name: "Remove note" }));
    expect(screen.getByText("Notes (0)")).toBeTruthy();
    expect(sendBtn().getAttribute("aria-disabled")).toBe("true");
  });

  it("keeps notes when the tab is switched away and back", async () => {
    const user = userEvent.setup();
    const first = render(<SpecTab item={item()} />);
    await user.type(screen.getByLabelText("General note"), "Keep me");
    first.unmount();
    render(<SpecTab item={item()} />);
    expect((screen.getByLabelText("General note") as HTMLTextAreaElement).value).toBe("Keep me");
  });

  it("switches versions and makes older ones read-only", async () => {
    const user = userEvent.setup();
    const v1 = spec({ version: 1, markdown: "## Goal\n\nOld wording.", acceptance: [], manualTests: [], files: [], notes: [{ anchor: "h2:goal/p:1", quote: "Old wording.", text: "Make it bolder" }] });
    const v2 = spec({ version: 2, by: "opus", markdown: "## Goal\n\nNew wording." });
    versionsFn.mockResolvedValue([v1, v2]);
    render(<SpecTab item={item({ spec: v2, specVersion: 2 })} />);
    expect(screen.getByText("New wording.")).toBeTruthy();
    const picker = screen.getByLabelText("Spec version") as HTMLSelectElement;
    await waitFor(() => expect(picker.options.length).toBe(2));
    await user.selectOptions(picker, "1");
    expect(screen.getAllByText("Old wording.").length).toBeGreaterThan(0);
    expect(screen.getByText("Version 1: read only")).toBeTruthy();
    expect(screen.getAllByText("Make it bolder").length).toBeGreaterThan(0);
    expect(approveBtn().getAttribute("aria-disabled")).toBe("true");
    await user.click(approveBtn());
    expect(approve).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Edit")).toBeNull();
  });

  it("shows what changed against the previous version", async () => {
    const user = userEvent.setup();
    const v1 = spec({ version: 1, markdown: "## Goal\n\nOld line.\n\nGone line." });
    const v2 = spec({ version: 2, markdown: "## Goal\n\nNew line." });
    versionsFn.mockResolvedValue([v1, v2]);
    const { container } = render(<SpecTab item={item({ spec: v2, specVersion: 2 })} />);
    const btn = screen.getByRole("button", { name: "What changed" });
    await waitFor(() => expect(btn.getAttribute("aria-disabled")).toBeNull());
    await user.click(btn);
    expect(screen.getByText(/Since v1: 0 added, 1 changed, 1 removed/)).toBeTruthy();
    expect(container.querySelector('[data-diff="changed"]')).toBeTruthy();
    expect(container.querySelector('[data-diff="removed"]')?.textContent).toContain("Gone line.");
  });

  it("edits the markdown and saves it as a new version", async () => {
    const user = userEvent.setup();
    const s = spec();
    const saved = item({ spec: spec({ version: 2, by: "you", markdown: "## Goal\n\nEdited." }), specVersion: 2 });
    saveEdit.mockResolvedValue(saved);
    render(<SpecTab item={item({ spec: s })} />);
    await user.click(screen.getByRole("button", { name: "Edit" }));
    const area = screen.getByLabelText("Edit the spec") as HTMLTextAreaElement;
    expect(area.value).toBe(s.markdown);
    expect(approveBtn().getAttribute("aria-disabled")).toBe("true");
    await user.clear(area);
    await user.type(area, "## Goal\n\nEdited.");
    await user.click(screen.getByRole("button", { name: "Save as v2" }));
    expect(saveEdit).toHaveBeenCalledWith("F-1", "## Goal\n\nEdited.", s.acceptance, s.manualTests);
    await waitFor(() => expect(useFoundry.getState().items["F-1"]?.specVersion).toBe(2));
    expect(screen.queryByLabelText("Edit the spec")).toBeNull();
  });

  it("warns when the spec's files have uncommitted changes", () => {
    useFoundry.setState({ projects: { p1: { id: "p1", name: "App", scan: { dirtyFiles: ["src\\theme.ts", "other.go"] } } as unknown as FoundryProject } });
    render(<SpecTab item={item()} />);
    expect(screen.getByText(/You have uncommitted changes in src\/theme\.ts/)).toBeTruthy();
  });

  it("focuses the general note on the foundry:sendback event", async () => {
    render(<SpecTab item={item()} />);
    act(() => {
      window.dispatchEvent(new CustomEvent("foundry:sendback"));
    });
    expect(document.activeElement).toBe(screen.getByLabelText("General note"));
  });

  it("offers no review actions outside the spec gate", () => {
    render(<SpecTab item={item({ stage: FoundryStage.StageBuilding })} />);
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Send back/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Pin a note to this paragraph" })).toBeNull();
    expect(screen.getByRole("button", { name: /Copy/ })).toBeTruthy();
  });

  it("shows an error when approving fails", async () => {
    const user = userEvent.setup();
    approve.mockRejectedValueOnce(new Error("Spec changed under you"));
    render(<SpecTab item={item()} />);
    await user.click(approveBtn());
    expect(await screen.findByText("Spec changed under you")).toBeTruthy();
  });

  it("saves a copy and shows where it went", async () => {
    const user = userEvent.setup();
    exportSpec.mockResolvedValueOnce("C:\\Users\\me\\Documents\\F-1 spec v1.md");
    render(<SpecTab item={item()} />);
    await user.click(screen.getByRole("button", { name: /Save a copy/ }));
    expect(exportSpec).toHaveBeenCalledWith("F-1", 1);
    const saved = await screen.findByText("F-1 spec v1.md");
    expect(saved.tagName).toBe("STRONG");
  });

  it("shows the right empty state while there is no spec", () => {
    const { rerender } = render(<SpecTab item={item({ spec: null, stage: FoundryStage.StageSpeccing })} />);
    expect(screen.getByText("Opus is writing the spec…")).toBeTruthy();
    rerender(<SpecTab item={item({ spec: null, stage: FoundryStage.StageQueued })} />);
    expect(screen.getByText("Queued")).toBeTruthy();
    const { container } = render(<SpecTab item={item({ spec: null, stage: FoundryStage.StageSpeccing, quick: true })} />);
    expect(within(container).getByText("Sonnet is writing the spec…")).toBeTruthy();
  });

  it("renders spec HTML as text", () => {
    const { container } = render(<SpecTab item={item({ spec: spec({ markdown: '<img src=x onerror="alert(1)">\n\n<script>1</script>' }) })} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("script")).toBeNull();
    expect(container.textContent).toContain("<script>1</script>");
  });
});
