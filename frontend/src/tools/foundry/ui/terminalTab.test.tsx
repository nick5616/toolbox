import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  interface Handlers {
    data?: (d: string) => void;
    resize?: (s: { cols: number; rows: number }) => void;
  }
  class FakeTerm {
    static all: FakeTerm[] = [];
    cols = 100;
    rows = 30;
    out = "";
    resets = 0;
    disposed = false;
    handlers: Handlers = {};
    dec = new TextDecoder();
    options: Record<string, unknown>;
    buffer = { active: { viewportY: 0, baseY: 0, length: 0, getLine: () => undefined } };
    constructor(opts: Record<string, unknown>) {
      this.options = opts;
      FakeTerm.all.push(this);
    }
    loadAddon() {}
    open() {}
    onScroll() {}
    onWriteParsed() {}
    onResize(cb: (s: { cols: number; rows: number }) => void) {
      this.handlers.resize = cb;
    }
    onData(cb: (d: string) => void) {
      this.handlers.data = cb;
    }
    write(d: Uint8Array | string) {
      this.out += typeof d === "string" ? d : this.dec.decode(d, { stream: true });
    }
    reset() {
      this.resets++;
      this.out = "";
    }
    clear() {}
    focus() {}
    scrollToBottom() {}
    getSelection() {
      return "";
    }
    dispose() {
      this.disposed = true;
    }
  }
  const listeners = new Map<string, Set<(d: unknown) => void>>();
  const svc = {
    Runs: vi.fn(),
    TermBacklog: vi.fn(),
    Transcript: vi.fn(),
    CancelRun: vi.fn(async () => undefined),
    TakeWheel: vi.fn(async () => "pty-1"),
    HandBack: vi.fn(async () => undefined),
    PtyClose: vi.fn(async () => undefined),
    PtyWrite: vi.fn(async () => undefined),
    PtyResize: vi.fn(async () => undefined),
    OpenInSystemTerminal: vi.fn(async () => undefined),
    OpenShell: vi.fn(async () => "pty-shell"),
    Changes: vi.fn(),
  };
  return { FakeTerm, listeners, svc };
});

vi.mock("@xterm/xterm", () => ({ Terminal: h.FakeTerm }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("@/lib/events", () => ({
  on: (name: string, cb: (d: unknown) => void) => {
    let s = h.listeners.get(name);
    if (!s) h.listeners.set(name, (s = new Set()));
    s.add(cb);
    return () => s.delete(cb);
  },
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FoundryService: h.svc };
});

import type { FoundryItem, FoundryRunRecord } from "@/lib/api";
import { useRunSelection } from "@/foundry/term/selection";
import { TerminalTab } from "./TerminalTab";

const emit = (name: string, data: unknown) => act(() => void h.listeners.get(name)?.forEach((cb) => cb(data)));
const b64 = (s: string) => btoa(s);
const cost = { usd: 0, planUsd: 0, apiUsd: 0, inTokens: 0, outTokens: 0, cacheRead: 0, cacheWrite: 0, wallMs: 0, runs: 0 };
const mkRun = (id: string, status: string, startedAt: number): FoundryRunRecord =>
  ({ id, itemId: "F-1", projectId: "p", kind: "build", model: "claude-sonnet-5-5", effort: "medium", mode: "acceptEdits", session: "s", billing: "plan", status, activity: "", cost, turns: 0, exitCode: 0, error: "", result: "", transcript: "", startedAt, endedAt: 0, playbook: "", problem: null }) as unknown as FoundryRunRecord;
const item = { id: "F-1", projectId: "p", commits: [], touched: [], cost } as unknown as FoundryItem;

async function mountWithRuns(runs: FoundryRunRecord[]) {
  h.svc.Runs.mockResolvedValue(runs);
  render(<TerminalTab item={item} />);
  await waitFor(() => expect(h.FakeTerm.all.length).toBeGreaterThan(0));
  return h.FakeTerm.all[h.FakeTerm.all.length - 1]!;
}

beforeEach(() => {
  h.FakeTerm.all.length = 0;
  h.listeners.clear();
  for (const f of Object.values(h.svc)) f.mockClear();
  h.svc.TermBacklog.mockResolvedValue({ runId: "run-live", from: 0, data: b64("hello "), live: true });
  useRunSelection.setState({ byItem: {}, views: {}, sessions: {} });
});

describe("TerminalTab live view", () => {
  it("shows the live run: backlog first, then live chunks without duplicates", async () => {
    const term = await mountWithRuns([mkRun("run-old", "ok", 1), mkRun("run-live", "running", 2)]);
    await waitFor(() => expect(h.svc.TermBacklog).toHaveBeenCalledWith("run-live", 0));
    await waitFor(() => expect(term.out).toBe("hello "));
    expect((screen.getByLabelText("Run") as HTMLSelectElement).value).toBe("run-live");
    expect(term.options.disableStdin).toBe(true);

    emit("foundry:term", { runId: "run-live", seq: 6, data: b64("world") });
    expect(term.out).toBe("hello world");
    emit("foundry:term", { runId: "run-live", seq: 6, data: b64("world") }); // duplicate
    emit("foundry:term", { runId: "other-run", seq: 11, data: b64("!!!") }); // another run
    expect(term.out).toBe("hello world");
  });

  it("re-reads the backlog from where it stopped when a chunk skips ahead", async () => {
    const term = await mountWithRuns([mkRun("run-live", "running", 2)]);
    await waitFor(() => expect(term.out).toBe("hello "));
    h.svc.TermBacklog.mockResolvedValue({ runId: "run-live", from: 6, data: b64("middle "), live: true });
    emit("foundry:term", { runId: "run-live", seq: 13, data: b64("end") });
    await waitFor(() => expect(h.svc.TermBacklog).toHaveBeenCalledWith("run-live", 6));
    await waitFor(() => expect(term.out).toBe("hello middle end"));
  });

  it("offers Cancel run only while the run is running, and cancels it", async () => {
    await mountWithRuns([mkRun("run-live", "running", 2)]);
    fireEvent.click(await screen.findByRole("button", { name: "Cancel run" }));
    await waitFor(() => expect(h.svc.CancelRun).toHaveBeenCalledWith("run-live"));
  });

  it("has no Cancel run for a finished run", async () => {
    await mountWithRuns([mkRun("run-done", "ok", 1)]);
    await screen.findByRole("button", { name: "Take the wheel" });
    expect(screen.queryByRole("button", { name: "Cancel run" })).toBeNull();
  });

  it("follows another run picked in the Runs tab", async () => {
    useRunSelection.getState().select("F-1", "run-old");
    h.svc.TermBacklog.mockResolvedValue({ runId: "run-old", from: 0, data: b64("old"), live: false });
    await mountWithRuns([mkRun("run-old", "ok", 1), mkRun("run-live", "running", 2)]);
    await waitFor(() => expect(h.svc.TermBacklog).toHaveBeenCalledWith("run-old", 0));
    expect((screen.getByLabelText("Run") as HTMLSelectElement).value).toBe("run-old");
  });
});

describe("Take the wheel", () => {
  it("opens an interactive session, relays keys and output, and hands back", async () => {
    await mountWithRuns([mkRun("run-live", "running", 2)]);
    fireEvent.click(await screen.findByRole("button", { name: "Take the wheel" }));
    await waitFor(() => expect(h.svc.TakeWheel).toHaveBeenCalledWith("F-1", 100, 30));

    await waitFor(() => expect(h.FakeTerm.all.length).toBe(2));
    const pty = h.FakeTerm.all[1]!;
    expect(pty.options.disableStdin).toBe(false);
    await waitFor(() => expect(h.svc.PtyResize).toHaveBeenCalledWith("pty-1", 100, 30));

    emit("foundry:pty", { ptyId: "pty-1", data: b64("$ "), exited: false, code: 0 });
    emit("foundry:pty", { ptyId: "pty-2", data: b64("not mine"), exited: false, code: 0 });
    expect(pty.out).toBe("$ ");

    pty.handlers.data?.("ls\r");
    expect(h.svc.PtyWrite).toHaveBeenCalledWith("pty-1", btoa("ls\r"));

    emit("foundry:pty", { ptyId: "pty-1", data: "", exited: true, code: 3 });
    expect(await screen.findByText("Session ended (code 3)")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Hand back" })[0]!);
    await waitFor(() => expect(h.svc.HandBack).toHaveBeenCalledWith("F-1"));
    expect(h.svc.PtyClose).toHaveBeenCalledWith("pty-1");
    // back on the run view
    await screen.findByRole("button", { name: "Take the wheel" });
    expect(useRunSelection.getState().sessions["F-1"]).toBeUndefined();
  });

  it("hands back from the ended-session button without closing the pty twice", async () => {
    useRunSelection.getState().setSession("F-1", { kind: "wheel", ptyId: "pty-9" });
    h.svc.Runs.mockResolvedValue([]);
    render(<TerminalTab item={item} />);
    await waitFor(() => expect(h.FakeTerm.all.length).toBe(1));
    emit("foundry:pty", { ptyId: "pty-9", data: "", exited: true, code: 0 });
    const ended = await screen.findByText("Session ended (code 0)");
    fireEvent.click(ended.closest("section")!.querySelector("button")!);
    await waitFor(() => expect(h.svc.HandBack).toHaveBeenCalledWith("F-1"));
    expect(h.svc.PtyClose).not.toHaveBeenCalled();
  });
});

describe("xterm is lazy", () => {
  const sources = import.meta.glob("./*.tsx", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
  it("is never statically imported by a Foundry view", () => {
    const stat = /^\s*import\s+(?!type\b)[^"']*from\s+["']@xterm\//m;
    const bare = /^\s*import\s+["']@xterm\//m;
    const offenders = Object.entries(sources)
      .filter(([f, src]) => !f.endsWith(".test.tsx") && (stat.test(src) || bare.test(src)))
      .map(([f]) => f);
    expect(offenders).toEqual([]);
    expect(sources["./Xterm.tsx"]).toMatch(/import\(\s*["']@xterm\/xterm["']\s*\)/);
    expect(sources["./Xterm.tsx"]).toMatch(/import\(\s*["']@xterm\/xterm\/css\/xterm\.css["']\s*\)/);
  });
});
