import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  Playbook: vi.fn(),
  Lessons: vi.fn(),
  Proposals: vi.fn(),
  Status: vi.fn(),
  Ledger: vi.fn(),
  SavePlaybookFile: vi.fn(),
  ResetPlaybookFile: vi.fn(),
  DecideLesson: vi.fn(),
  DecideProposal: vi.fn(),
  StartScout: vi.fn(),
}));
const openUrl = vi.hoisted(() => vi.fn());
const runHandlers = vi.hoisted(() => ({ current: null as null | ((r: { id: string; status: string; error: string }) => void) }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FoundryService: svc };
});
vi.mock("@wailsio/runtime", async (orig) => {
  const actual = await orig<typeof import("@wailsio/runtime")>();
  return { ...actual, Browser: { OpenURL: openUrl } };
});
vi.mock("@/lib/events", () => ({
  on: (name: string, cb: (r: { id: string; status: string; error: string }) => void) => {
    if (name === "foundry:run") runHandlers.current = cb;
    return () => {
      runHandlers.current = null;
    };
  },
}));
vi.mock("@/lib/copy", () => ({ copyText: vi.fn() }));

import type { FoundryLesson, FoundryProposal, FoundryProject } from "@/lib/api";
import { copyText } from "@/lib/copy";
import { EMPTY_STATUS, useFoundry } from "@/foundry/state";
import { groupAccepted } from "./LessonsPanel";
import { PlaybookScreen } from "./PlaybookScreen";
import { isWebUrl } from "./ScoutPanel";

const lesson = (id: string, extra: Partial<FoundryLesson> = {}): FoundryLesson => ({
  id,
  scope: "global",
  projectId: "",
  text: `Lesson ${id}`,
  evidence: "It broke twice",
  itemId: "F-3",
  status: "proposed",
  createdAt: 1,
  ...extra,
});
const proposal = (id: string, extra: Partial<FoundryProposal> = {}): FoundryProposal => ({
  id,
  title: `Proposal ${id}`,
  file: "build.md",
  change: "line 1\nline 2",
  why: "Fewer retries",
  effect: "Cheaper builds",
  sources: [{ title: "A write-up", url: "https://example.com/post" }],
  status: "proposed",
  needsApp: false,
  runId: "r1",
  createdAt: 1,
  ...extra,
});

const FILES = [
  { name: "principles.md", content: "# Principles\nBe small.", overridden: false, default: "# Principles\nBe small." },
  { name: "spec.md", content: "# Spec\nedited", overridden: true, default: "# Spec" },
];

beforeEach(() => {
  for (const f of Object.values(svc)) f.mockReset();
  openUrl.mockReset().mockResolvedValue(undefined);
  vi.mocked(copyText).mockReset();
  svc.Playbook.mockResolvedValue({ files: FILES, version: "abcdef0123", versions: [{ hash: "abcdef0123", note: "edited spec.md", createdAt: 5 }] });
  svc.Lessons.mockResolvedValue([lesson("L1"), lesson("L2", { status: "accepted", scope: "project", projectId: "p1", text: "Run go vet" })]);
  svc.Proposals.mockResolvedValue([proposal("P1"), proposal("P2", { needsApp: true, file: "", change: "Add --foo flag support" }), proposal("P3", { status: "dismissed" })]);
  svc.Status.mockResolvedValue({ ...EMPTY_STATUS, proposedLessons: 1 });
  svc.Ledger.mockResolvedValue({ rows: [], totals: {} });
  svc.SavePlaybookFile.mockResolvedValue("v2");
  svc.ResetPlaybookFile.mockResolvedValue("v3");
  svc.DecideLesson.mockResolvedValue(undefined);
  svc.DecideProposal.mockResolvedValue(undefined);
  useFoundry.setState({ projects: { p1: { id: "p1", name: "Wizard Wars" } as unknown as FoundryProject }, status: EMPTY_STATUS });
});
afterEach(() => cleanup());

describe("PlaybookScreen: files", () => {
  it("lists the files with the edited marker and renders the selected one", async () => {
    render(<PlaybookScreen />);
    const nav = await screen.findByRole("navigation", { name: "Playbook files" });
    await screen.findByRole("article", { name: "principles.md" });
    expect(within(nav).getByText("principles.md")).toBeTruthy();
    expect(within(nav).getAllByText("edited")).toHaveLength(1);
    expect((await screen.findByRole("article", { name: "principles.md" })).textContent).toContain("Be small.");
    fireEvent.click(within(nav).getByText("spec.md"));
    expect(screen.getByRole("article", { name: "spec.md" }).textContent).toContain("edited");
    const history = screen.getByRole("region", { name: "Version history" });
    expect(within(history).getByText("abcdef0")).toBeTruthy();
    expect(within(history).getByText("current")).toBeTruthy();
  });

  it("edits a file and saves an override", async () => {
    render(<PlaybookScreen />);
    await screen.findByRole("navigation", { name: "Playbook files" });
    await screen.findByRole("article", { name: "principles.md" });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const area = screen.getByLabelText("Edit principles.md");
    expect(off(screen.getByRole("button", { name: "Save" }))).toBe(true);
    fireEvent.change(area, { target: { value: "# Principles\nBe tiny." } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(svc.SavePlaybookFile).toHaveBeenCalledWith("principles.md", "# Principles\nBe tiny."));
    await waitFor(() => expect(screen.queryByLabelText("Edit principles.md")).toBeNull());
    expect(svc.Playbook).toHaveBeenCalledTimes(2); // reloaded
  });

  it("resets an overridden file after a confirm", async () => {
    render(<PlaybookScreen />);
    const nav = await screen.findByRole("navigation", { name: "Playbook files" });
    await screen.findByRole("article", { name: "principles.md" });
    expect(screen.queryByRole("button", { name: "Reset to default" })).toBeNull();
    fireEvent.click(within(nav).getByText("spec.md"));
    fireEvent.click(screen.getByRole("button", { name: "Reset to default" }));
    expect(svc.ResetPlaybookFile).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    await waitFor(() => expect(svc.ResetPlaybookFile).toHaveBeenCalledWith("spec.md"));
  });

  it("asks before leaving unsaved edits", async () => {
    render(<PlaybookScreen />);
    const nav = await screen.findByRole("navigation", { name: "Playbook files" });
    await screen.findByRole("article", { name: "principles.md" });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Edit principles.md"), { target: { value: "changed" } });
    fireEvent.click(within(nav).getByText("spec.md"));
    expect(screen.getByText("Discard your changes?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.getByRole("article", { name: "spec.md" })).toBeTruthy();
  });
});

describe("PlaybookScreen: lessons", () => {
  it("shows a count on Lessons and lists proposed lessons first", async () => {
    render(<PlaybookScreen />);
    await screen.findByRole("navigation", { name: "Playbook files" });
    await screen.findByRole("article", { name: "principles.md" });
    const tab = screen.getByRole("radio", { name: "Lessons (1)" });
    fireEvent.click(tab);
    const proposed = screen.getByRole("region", { name: "Proposed lessons" });
    expect(within(proposed).getByText("Lesson L1")).toBeTruthy();
    expect(within(proposed).getByText("all projects")).toBeTruthy();
    const accepted = screen.getByRole("region", { name: "Accepted lessons" });
    expect(within(accepted).getByText("Run go vet")).toBeTruthy();
    expect(within(accepted).getByText("1 of 30")).toBeTruthy();
  });

  it("accepts an edited lesson and reloads the list and the count", async () => {
    render(<PlaybookScreen />);
    await screen.findByRole("navigation", { name: "Playbook files" });
    await screen.findByRole("article", { name: "principles.md" });
    fireEvent.click(screen.getByRole("radio", { name: "Lessons (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Lesson text"), { target: { value: "Better lesson" } });
    fireEvent.click(screen.getByRole("button", { name: "Accept edited" }));
    await waitFor(() => expect(svc.DecideLesson).toHaveBeenCalledWith("L1", "accepted", "Better lesson"));
    await waitFor(() => expect(svc.Lessons).toHaveBeenCalledTimes(2));
    expect(svc.Status).toHaveBeenCalled();

  });

  it("groups accepted lessons: all projects first, then projects by name", () => {
    const ls = [
      lesson("a", { status: "accepted", scope: "project", projectId: "p2" }),
      lesson("b", { status: "accepted", scope: "global" }),
      lesson("c", { status: "accepted", scope: "project", projectId: "p1" }),
      lesson("d", { status: "dismissed" }),
    ];
    const g = groupAccepted(ls, (id) => (id === "p1" ? "Zeta" : "Alpha"));
    expect(g.map((x) => x.title)).toEqual(["All projects", "Alpha", "Zeta"]);
  });
});

describe("PlaybookScreen: Scout", () => {
  async function toScout() {
    render(<PlaybookScreen />);
    await screen.findByRole("navigation", { name: "Playbook files" });
    await screen.findByRole("article", { name: "principles.md" });
    fireEvent.click(screen.getByRole("radio", { name: "Scout (2)" }));
  }

  it("says what Scout does and starts a run, then reloads when the run ends", async () => {
    svc.StartScout.mockResolvedValue("r9");
    await toScout();
    expect(screen.getByText(/You approve every change/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Run Scout" }));
    await screen.findByText(/Scout is looking/);
    svc.Proposals.mockClear();
    await act(async () => runHandlers.current?.({ id: "r9", status: "ok", error: "" }));
    await waitFor(() => expect(svc.Proposals).toHaveBeenCalled());
    expect(screen.getByText("Scout finished.")).toBeTruthy();
  });

  it("shows a proposal's why, effect, sources and change; accept applies it and reloads the playbook", async () => {
    await toScout();
    const card = screen.getByRole("listitem", { name: "Proposal: Proposal P1" });
    expect(within(card).getByText("Fewer retries")).toBeTruthy();
    expect(within(card).getByText("Cheaper builds")).toBeTruthy();
    expect(within(card).getByText("changes build.md")).toBeTruthy();
    expect(card.textContent).toContain("line 1");
    fireEvent.click(within(card).getByRole("button", { name: "Accept" }));
    await waitFor(() => expect(svc.DecideProposal).toHaveBeenCalledWith("P1", "accepted"));
    await waitFor(() => expect(svc.Playbook).toHaveBeenCalledTimes(2));
  });

  it("a needs-an-update proposal can be copied and dismissed, never accepted", async () => {
    await toScout();
    const card = screen.getByRole("listitem", { name: "Proposal: Proposal P2" });
    expect(within(card).queryByRole("button", { name: "Accept" })).toBeNull();
    fireEvent.click(within(card).getByRole("button", { name: "Copy" }));
    expect(copyText).toHaveBeenCalledWith("Add --foo flag support", expect.anything());
    fireEvent.click(within(card).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(svc.DecideProposal).toHaveBeenCalledWith("P2", "dismissed"));
  });

  it("opens a source only after a confirm", async () => {
    await toScout();
    const card = screen.getByRole("listitem", { name: "Proposal: Proposal P1" });
    fireEvent.click(within(card).getByRole("button", { name: "A write-up" }));
    expect(openUrl).not.toHaveBeenCalled();
    expect(screen.getByText("https://example.com/post", { selector: "span" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(openUrl).toHaveBeenCalledWith("https://example.com/post");
  });

  it("only web links are links", () => {
    expect(isWebUrl("https://a.dev/x")).toBe(true);
    expect(isWebUrl("http://a.dev")).toBe(true);
    expect(isWebUrl("file:///C:/secret")).toBe(false);
    expect(isWebUrl("javascript:alert(1)")).toBe(false);
    expect(isWebUrl("nonsense")).toBe(false);
  });

  it("keeps earlier decisions in a folded list", async () => {
    await toScout();
    expect(screen.getByText("Earlier proposals (1)")).toBeTruthy();
  });
});

const off = (el: HTMLElement) => el.getAttribute("aria-disabled") === "true";
