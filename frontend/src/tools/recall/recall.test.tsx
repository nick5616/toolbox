import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  status: vi.fn(),
  projects: vi.fn(),
  ask: vi.fn(),
  cancel: vi.fn(),
  save: vi.fn(),
  openTool: vi.fn(),
  copy: vi.fn(),
  saveText: vi.fn(),
  pickFolder: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    RecallService: {
      Status: () => h.status(),
      Projects: () => h.projects(),
      Ask: (...a: unknown[]) => h.ask(...a),
      Cancel: (...a: unknown[]) => h.cancel(...a),
      SaveToDaily: (...a: unknown[]) => h.save(...a),
    },
    ClipboardService: { CopyText: (t: string) => h.copy(t) },
    FilesService: { PickFolder: () => h.pickFolder(), SaveText: (...a: unknown[]) => h.saveText(...a), Stat: async () => [] },
    LibraryService: { Detail: async () => ({ output: { id: "o1" } }), Open: async () => undefined, RevealPath: async () => undefined, Reveal: async () => undefined, SaveCopy: async () => "" },
    SettingsService: { ModuleState: async () => "", SetModuleState: async () => undefined },
  };
});
vi.mock("@/lib/openTool", () => ({ openTool: (...a: unknown[]) => h.openTool(...a), openToolItems: () => [] }));
vi.mock("../_kit", async (orig) => {
  const actual = await orig<typeof import("../_kit")>();
  return { ...actual, DepsGate: () => <div data-testid="gate" />, RecentResults: () => <div data-testid="recent" /> };
});

import { RecallScopeKind, type RecallAnswer, type RecallSource } from "@/lib/api";
import { useModules } from "@/state/modules";
import { useUI } from "@/state/ui";
import RecallView from "./RecallView";
import { answerFileName, answerMarkdown, positionLabel, splitCitations } from "./citations";
import { useRecall } from "./session";

const noteSource: RecallSource = { n: 1, kind: "note" as never, path: "C:\\lib\\Notes\\Ideas\\Synth.md", title: "Synth", heading: "Parts", line: 12, pos: -1, via: "note", text: "A ladder filter with a 12 dB slope.", itemId: "", score: 1 };
const talkSource: RecallSource = { n: 2, kind: "file" as never, path: "C:\\lib\\Talks\\interview.mp3", title: "interview.mp3", heading: "", line: 0, pos: 62000, via: "speech", text: "I always pick a 100 nF capacitor.", itemId: "", score: 0.8 };
const answer = (over: Partial<RecallAnswer> = {}): RecallAnswer => ({
  question: "What filter did I pick?",
  text: "You chose a ladder filter [1] and a 100 nF capacitor [2].",
  sources: [noteSource, talkSource],
  cited: [1, 2],
  scope: { kind: "all" as never, ref: "" },
  model: "fake",
  empty: false,
  askedAt: 1,
  ...over,
});

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset();
  h.status.mockResolvedValue({ ready: true, model: "qwen", problem: "", notes: 42, searchReady: true });
  h.projects.mockResolvedValue([{ id: "p1", name: "Synth build" }]);
  h.ask.mockResolvedValue(answer());
  h.save.mockResolvedValue("C:\\lib\\Notes\\Daily\\2026-12-13.md");
  useRecall.setState({ turns: [] });
  useModules.setState({ byId: { notes: { id: "notes", name: "Notebook" }, inbox: { id: "inbox", name: "Inbox" } } as never, list: [] });
});

describe("citations", () => {
  it("splits an answer at valid citations only", () => {
    expect(splitCitations("A [1] and [2, 3] but [9] and [x].", 3)).toEqual([{ text: "A " }, { cite: [1] }, { text: " and " }, { cite: [2, 3] }, { text: " but [9] and [x]." }]);
    expect(splitCitations("no cites", 3)).toEqual([{ text: "no cites" }]);
    expect(splitCitations("[1][2]", 2)).toEqual([{ cite: [1] }, { cite: [2] }]);
    expect(splitCitations("[1]", 0)).toEqual([{ text: "[1]" }]);
    expect(splitCitations("", 2)).toEqual([]);
  });
  it("says where a passage sits", () => {
    expect(positionLabel(noteSource)).toBe("section Parts, line 12");
    expect(positionLabel(talkSource)).toBe("at 1:02");
    expect(positionLabel({ ...talkSource, via: "pdf", pos: 2 })).toBe("page 3");
    expect(positionLabel({ ...talkSource, via: "ocr" })).toBe("text read from a picture");
    expect(positionLabel({ ...noteSource, heading: "", line: 0 })).toBe("");
  });
  it("renders the answer as Markdown with only the cited sources", () => {
    const md = answerMarkdown(answer({ cited: [1] }));
    expect(md).toContain("# What filter did I pick?");
    expect(md).toContain("1. [[Synth]]");
    expect(md).not.toContain("interview.mp3");
    expect(answerMarkdown(answer({ cited: [] }))).toContain("2. interview.mp3, at 1:02");
    expect(answerFileName(answer({ question: 'What: is "this"/that?' }))).toBe("Recall - What is thisthat.md");
  });
});

describe("RecallView", () => {
  it("explains itself and what it reads when nothing was asked", async () => {
    render(<RecallView moduleId="recall" />);
    expect(await screen.findByText("Ask your own notes")).toBeTruthy();
    expect(screen.getByText(/Reads 42 notes and your Inbox, plus transcripts/)).toBeTruthy();
    expect(screen.getByTestId("recent")).toBeTruthy();
    expect(screen.getByTestId("gate")).toBeTruthy();
  });

  it("asks, glows while thinking, then shows the answer with citation chips", async () => {
    let resolve!: (a: RecallAnswer) => void;
    h.ask.mockReturnValue(new Promise<RecallAnswer>((r) => (resolve = r)));
    render(<RecallView moduleId="recall" />);
    await screen.findByText("Ask your own notes");
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "What filter did I pick?{Enter}");
    expect(h.ask).toHaveBeenCalledTimes(1);
    const req = h.ask.mock.calls[0]![0] as { question: string; scope: { kind: string }; limit: number; id: string };
    expect(req).toMatchObject({ question: "What filter did I pick?", scope: { kind: "all" }, limit: 8 });
    expect(req.id).toBeTruthy();
    const art = screen.getByRole("article");
    expect(art.getAttribute("aria-busy")).toBe("true");
    expect(within(art).getByRole("progressbar", { name: "Reading your notes" })).toBeTruthy();
    await act(async () => resolve(answer()));
    await waitFor(() => expect(art.getAttribute("aria-busy")).toBe("false"));
    expect(screen.getByRole("button", { name: "1" })).toBeTruthy();
    expect((screen.getByRole("textbox", { name: "Your question" }) as HTMLTextAreaElement).value).toBe("");
  });

  it("a citation chip opens the passage and the way to its source", async () => {
    useRecall.setState({ turns: [{ id: "t1", question: "What filter did I pick?", scope: { kind: RecallScopeKind.ScopeAll, ref: "" }, state: "done", answer: answer() }] });
    render(<RecallView moduleId="recall" />);
    await userEvent.click(await screen.findByRole("button", { name: "1" }));
    const src = screen.getByRole("region", { name: "Source 1: Synth" });
    expect(within(src).getByText("A ladder filter with a 12 dB slope.")).toBeTruthy();
    expect(within(src).getByText("section Parts, line 12")).toBeTruthy();
    await userEvent.click(within(src).getByText("Open note"));
    expect(h.openTool).toHaveBeenCalledWith("notes", ["C:\\lib\\Notes\\Ideas\\Synth.md"], { action: "line:12" });
    // A file source carries the file contract: Reveal, Open, Save a copy.
    await userEvent.click(screen.getByRole("button", { name: "2" }));
    const file = screen.getByRole("region", { name: "Source 2: interview.mp3" });
    expect(within(file).getByText("at 1:02")).toBeTruthy();
    for (const name of [/reveal|show in/i, /^open$/i, /save a copy/i]) expect(within(file).getAllByRole("button", { name }).length).toBeGreaterThan(0);
  });

  it("copies and saves the answer, adds it to today's note, or sends it to Notebook", async () => {
    useRecall.setState({ turns: [{ id: "t1", question: "What filter did I pick?", scope: { kind: RecallScopeKind.ScopeAll, ref: "" }, state: "done", answer: answer() }] });
    render(<RecallView moduleId="recall" />);
    await userEvent.click(await screen.findByRole("button", { name: /copy answer/i }));
    expect(h.copy).toHaveBeenCalledWith(expect.stringContaining("You chose a ladder filter [1]"));
    expect(screen.getByRole("button", { name: /save as/i })).toBeTruthy();
    await userEvent.click(screen.getByText("Add to today's note"));
    await waitFor(() => expect(h.save).toHaveBeenCalledTimes(1));
    await userEvent.click(screen.getByText("Send to Notebook"));
    expect(h.openTool).toHaveBeenCalledWith("notes", [], { text: { title: "Recall: What filter did I pick?", body: expect.stringContaining("Sources:") } });
  });

  it("an empty answer can't be saved", async () => {
    useRecall.setState({ turns: [{ id: "t1", question: "q", scope: { kind: RecallScopeKind.ScopeAll, ref: "" }, state: "done", answer: answer({ empty: true, sources: [], cited: [], text: "I couldn't find anything about that in your notes and files." }) }] });
    render(<RecallView moduleId="recall" />);
    await screen.findByText(/couldn't find anything/);
    expect((screen.getByRole("button", { name: "Add to today's note" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Try another scope/)).toBeTruthy();
  });

  it("stops a question in progress", async () => {
    h.ask.mockReturnValue(new Promise(() => undefined));
    render(<RecallView moduleId="recall" />);
    await screen.findByText("Ask your own notes");
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "slow one{Enter}");
    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(h.cancel).toHaveBeenCalledWith(expect.any(String));
    expect(screen.getByText("Stopped.")).toBeTruthy();
  });

  it("shows an error with a way to try again", async () => {
    h.ask.mockRejectedValueOnce({ code: "internal", message: "The chat engine stopped" });
    render(<RecallView moduleId="recall" />);
    await screen.findByText("Ask your own notes");
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "hello there{Enter}");
    expect(await screen.findByText("Couldn't answer")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(h.ask).toHaveBeenCalledTimes(2));
  });

  it("without a chat model it says so and offers Local Chat; Ask stays unavailable", async () => {
    h.status.mockResolvedValue({ ready: false, model: "", problem: "Download a model in Local Chat first", notes: 3, searchReady: false });
    render(<RecallView moduleId="recall" />);
    expect(await screen.findByText("Recall needs a chat model")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Open Local Chat" }));
    expect(h.openTool).toHaveBeenCalledWith("llm-chat");
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "something{Enter}");
    expect(h.ask).not.toHaveBeenCalled();
    expect((screen.getByRole("button", { name: "Ask" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("scopes: a project, a folder, this week", async () => {
    render(<RecallView moduleId="recall" />);
    await screen.findByText("Ask your own notes");
    await userEvent.click(screen.getByRole("radio", { name: "A project" }));
    expect(screen.getByRole("combobox", { name: "Project" })).toBeTruthy();
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "what is next{Enter}");
    expect(h.ask.mock.calls[0]![0]).toMatchObject({ scope: { kind: "project", ref: "p1" } });
    h.pickFolder.mockResolvedValue("C:\\lib\\Talks");
    await userEvent.click(screen.getByRole("radio", { name: "A folder" }));
    expect((screen.getByRole("button", { name: "Ask" }) as HTMLButtonElement).disabled).toBe(true); // no folder yet
    await userEvent.click(screen.getByRole("button", { name: "Choose…" }));
    await screen.findByRole("button", { name: "Talks" });
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "what did they say{Enter}");
    expect(h.ask.mock.calls[1]![0]).toMatchObject({ scope: { kind: "folder", ref: "C:\\lib\\Talks" } });
    await userEvent.click(screen.getByRole("radio", { name: "This week" }));
    await userEvent.type(screen.getByRole("textbox", { name: "Your question" }), "recap{Enter}");
    expect(h.ask.mock.calls[2]![0]).toMatchObject({ scope: { kind: "week", ref: "" } });
  });

  it("starts from a suggestion and takes a handed-over question", async () => {
    render(<RecallView moduleId="recall" />);
    await userEvent.click(await screen.findByText("What did I work on this week?"));
    expect(h.ask).toHaveBeenCalledTimes(1);
    act(() => useUI.getState().handOff({ moduleId: "recall", inputs: [], text: { title: "What is in this transcript?", body: "x" } }));
    await waitFor(() => expect((screen.getByRole("textbox", { name: "Your question" }) as HTMLTextAreaElement).value).toBe("What is in this transcript?"));
  });

  it("Shift+Enter makes a new line instead of asking", async () => {
    render(<RecallView moduleId="recall" />);
    await screen.findByText("Ask your own notes");
    const box = screen.getByRole("textbox", { name: "Your question" });
    await userEvent.type(box, "line one{Shift>}{Enter}{/Shift}line two");
    expect(h.ask).not.toHaveBeenCalled();
    expect((box as HTMLTextAreaElement).value).toBe("line one\nline two");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(h.ask).toHaveBeenCalledTimes(1);
  });
});
