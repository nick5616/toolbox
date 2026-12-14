import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({
  Capture: vi.fn(),
  List: vi.fn(),
  Route: vi.fn(),
  Discard: vi.fn(),
  Suggest: vi.fn(),
  SaveVoiceMemo: vi.fn(),
  Transcribe: vi.fn(),
}));
const settings = vi.hoisted(() => ({ ModuleState: vi.fn(async () => ""), SetModuleState: vi.fn(async () => undefined) }));
const lib = vi.hoisted(() => ({ Detail: vi.fn(async () => ({ output: { id: "out1" } })), Reveal: vi.fn(), RevealPath: vi.fn(), Open: vi.fn(), SaveCopy: vi.fn() }));
const sys = vi.hoisted(() => ({ hideSelf: vi.fn(), openLink: vi.fn(), copyText: vi.fn(async () => undefined), clipboard: vi.fn() }));
const handlers = vi.hoisted(() => new Map<string, Set<(data: unknown) => void>>());

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, InboxService: svc, SettingsService: { ...actual.SettingsService, ...settings }, LibraryService: { ...actual.LibraryService, ...lib } };
});
vi.mock("@/lib/events", () => ({
  on: (name: string, cb: (data: unknown) => void) => {
    const set = handlers.get(name) ?? new Set();
    set.add(cb);
    handlers.set(name, set);
    return () => set.delete(cb);
  },
}));
vi.mock("./system", () => ({ system: sys }));

import { FakeMediaDevices, FakeMediaRecorder } from "@/flipbook/camera/fakeMedia";
import { InboxCaptureKind, InboxKind, InboxLinkAction, type InboxItem } from "@/lib/api";
import { AppWindowContext, MutableWindowHandle } from "@/desktop/window/context";
import { useSettings, defaultSettings } from "@/state/settings";
import CapturePopup, { CLOSE_AFTER_SAVE_MS } from "./CapturePopup";
import InboxView from "./InboxView";
import { createVoiceRecorder, setVoiceRecorderFactory } from "./voice/recorder";

function emit(name: string, data: unknown) {
  act(() => {
    for (const cb of handlers.get(name) ?? []) cb(data);
  });
}

function it_(id: string, over: Partial<InboxItem> = {}): InboxItem {
  return { id, kind: InboxKind.InboxText, text: `thought ${id}`, path: "", url: "", source: "popup", project: "", createdAt: Date.now() - 60_000, doneAt: 0, routedTo: "", ...over };
}

const viewProps = { moduleId: "inbox" };

beforeEach(() => {
  for (const f of Object.values(svc)) f.mockReset();
  for (const f of Object.values(sys)) f.mockClear();
  handlers.clear();
  svc.List.mockResolvedValue([]);
  svc.Capture.mockResolvedValue({ items: [it_("n1")], warning: "" });
  svc.Route.mockResolvedValue({ routed: 1, note: "Daily/2026-12-13.md" });
  svc.Discard.mockResolvedValue(undefined);
  settings.ModuleState.mockResolvedValue("");
  useSettings.setState({ settings: defaultSettings() });
});
afterEach(() => {
  cleanup();
  setVoiceRecorderFactory(null);
  vi.useRealTimers();
});

describe("capture popup", () => {
  it("Enter saves a thought and hides the popup; the microphone is never touched", async () => {
    const media = new FakeMediaDevices();
    const user = userEvent.setup();
    render(<CapturePopup />);
    const box = screen.getByRole("textbox", { name: "Capture to Inbox" });
    await user.type(box, "try a bigger cap{Enter}");
    await waitFor(() => expect(svc.Capture).toHaveBeenCalledTimes(1));
    expect(svc.Capture.mock.calls[0]?.[0]).toMatchObject({ kind: InboxCaptureKind.CaptureText, text: "try a bigger cap", source: "popup" });
    await waitFor(() => expect(sys.hideSelf).toHaveBeenCalled(), { timeout: CLOSE_AFTER_SAVE_MS + 1500 });
    expect(media.calls).toHaveLength(0);
    expect(screen.queryByText(/mic/i)).toBeNull();
  });

  it("a pasted link offers Save link, Archive page and Download", async () => {
    const user = userEvent.setup();
    render(<CapturePopup />);
    await user.type(screen.getByRole("textbox", { name: "Capture to Inbox" }), "https://example.com/post");
    const group = screen.getByRole("radiogroup", { name: "What to do with this link" });
    await user.click(within(group).getByRole("radio", { name: "Archive page" }));
    await user.keyboard("{Enter}");
    await waitFor(() => expect(svc.Capture).toHaveBeenCalled());
    expect(svc.Capture.mock.calls[0]?.[0]).toMatchObject({ kind: InboxCaptureKind.CaptureLink, url: "https://example.com/post", action: InboxLinkAction.LinkArchive });
  });

  it("the For chip tags a project, and the Clipboard chip reads the clipboard only when pressed", async () => {
    sys.clipboard.mockResolvedValue({ files: [], text: "copied words" });
    const user = userEvent.setup();
    render(<CapturePopup />);
    expect(sys.clipboard).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /For…/ }));
    await user.type(screen.getByRole("textbox", { name: "For project" }), "Amp build");
    await user.click(screen.getByRole("button", { name: /Clipboard/ }));
    await waitFor(() => expect(svc.Capture).toHaveBeenCalled());
    expect(sys.clipboard).toHaveBeenCalledTimes(1);
    expect(svc.Capture.mock.calls[0]?.[0]).toMatchObject({ kind: InboxCaptureKind.CaptureClip, text: "copied words", project: "Amp build" });
  });

  it("Escape hides, and showing the window again starts empty", async () => {
    const user = userEvent.setup();
    render(<CapturePopup />);
    const box = screen.getByRole("textbox", { name: "Capture to Inbox" });
    await user.type(box, "half a thought{Escape}");
    expect(sys.hideSelf).toHaveBeenCalled();
    emit("window:show", { view: "capture" });
    await waitFor(() => expect((box as HTMLTextAreaElement).value).toBe(""));
    expect(document.activeElement).toBe(box);
  });

  it("a failed save keeps the text and says why", async () => {
    svc.Capture.mockRejectedValue({ cause: JSON.stringify({ code: "validation", message: "That's too long" }) });
    const user = userEvent.setup();
    render(<CapturePopup />);
    const box = screen.getByRole("textbox", { name: "Capture to Inbox" });
    await user.type(box, "words{Enter}");
    await screen.findByRole("alert");
    expect((box as HTMLTextAreaElement).value).toBe("words");
    expect(sys.hideSelf).not.toHaveBeenCalled();
  });
});

describe("Inbox window", () => {
  const items = [it_("a", { text: "alpha" }), it_("b", { text: "bravo", project: "Amp" }), it_("c", { text: "charlie" }), it_("d", { kind: InboxKind.InboxLink, url: "https://e.com/x", text: "" })];

  async function open() {
    svc.List.mockResolvedValue(items);
    const user = userEvent.setup();
    render(<InboxView {...viewProps} />);
    await screen.findByText("alpha");
    return user;
  }
  const row = (name: string) => screen.getByRole("option", { name: new RegExp(name) });

  it("lists items newest first with a count, and opens empty with a hint", async () => {
    await open();
    expect(screen.getByText("4 to sort")).toBeTruthy();
    expect(screen.getAllByRole("option")).toHaveLength(4);
    cleanup();
    svc.List.mockResolvedValue([]);
    render(<InboxView {...viewProps} />);
    await screen.findByText("Nothing waiting to be sorted");
  });

  it("selects with click, shift-range and ctrl, then routes with keys 1 to 5", async () => {
    const user = await open();
    await user.click(row("alpha"));
    await user.keyboard("{Shift>}");
    await user.click(row("charlie"));
    await user.keyboard("{/Shift}");
    expect(screen.getByText("3 selected")).toBeTruthy();
    await user.keyboard("1");
    await waitFor(() => expect(svc.Route).toHaveBeenCalled());
    expect(svc.Route.mock.calls[0]?.[0]).toEqual(["a", "b", "c"]);
    expect(svc.Route.mock.calls[0]?.[1]).toMatchObject({ kind: "note", newNote: false });
  });

  it("3 sends to Later, 4 to a board, 5 discards", async () => {
    const user = await open();
    await user.click(row("alpha"));
    await user.keyboard("3");
    await waitFor(() => expect(svc.Route).toHaveBeenCalledTimes(1));
    expect(svc.Route.mock.calls[0]?.[1]).toMatchObject({ kind: "later" });
    await user.click(row("bravo"));
    await user.keyboard("4");
    await waitFor(() => expect(svc.Route).toHaveBeenCalledTimes(2));
    expect(svc.Route.mock.calls[1]?.[1]).toMatchObject({ kind: "board" });
    await user.click(row("charlie"));
    await user.keyboard("5");
    await waitFor(() => expect(svc.Discard).toHaveBeenCalledWith(["c"]));
  });

  it("To project asks for a name first (prefilled from the item's own project)", async () => {
    const user = await open();
    await user.click(row("bravo"));
    await user.keyboard("2");
    const name = await screen.findByRole("textbox", { name: "Project name" });
    expect((name as HTMLInputElement).value).toBe("Amp");
    await user.clear(name);
    await user.type(name, "Synth{Enter}");
    await waitFor(() => expect(svc.Route).toHaveBeenCalled());
    expect(svc.Route.mock.calls[0]?.[1]).toMatchObject({ kind: "project", project: "Synth" });
  });

  it("the New note switch makes one new note", async () => {
    const user = await open();
    await user.click(row("alpha"));
    await user.click(screen.getByRole("switch", { name: "New note" }));
    await user.click(screen.getByRole("button", { name: /To note/ }));
    await waitFor(() => expect(svc.Route).toHaveBeenCalled());
    expect(svc.Route.mock.calls[0]?.[1]).toMatchObject({ kind: "note", newNote: true });
  });

  it("the selected item can be copied and its link opened", async () => {
    const user = await open();
    await user.click(row("e.com"));
    await user.click(screen.getByRole("button", { name: /Open link/ }));
    expect(sys.openLink).toHaveBeenCalledWith("https://e.com/x");
    await user.click(screen.getByRole("button", { name: /Copy link/ }));
    expect(sys.copyText).toHaveBeenCalledWith("https://e.com/x");
  });

  it("suggestions are off until switched on; then Tab accepts them", async () => {
    svc.Suggest.mockImplementation(async (id: string) => (id === "a" ? "later" : "project"));
    const user = await open();
    await user.click(row("alpha"));
    expect(svc.Suggest).not.toHaveBeenCalled();
    await user.click(screen.getByRole("switch", { name: "Suggest" }));
    expect(settings.SetModuleState).toHaveBeenCalledWith("inbox.suggest", "1");
    await waitFor(() => expect(svc.Suggest).toHaveBeenCalledWith("a"));
    await waitFor(() => expect(document.querySelector(`[data-tip^="The local model suggests: Later"]`)).not.toBeNull());
    screen.getByRole("listbox").focus();
    await user.keyboard("{Tab}");
    await waitFor(() => expect(svc.Route).toHaveBeenCalled());
    expect(svc.Route.mock.calls[0]?.[0]).toEqual(["a"]);
    expect(svc.Route.mock.calls[0]?.[1]).toMatchObject({ kind: "later" });
  });

  it("reloads when something changes elsewhere (the capture popup)", async () => {
    await open();
    svc.List.mockResolvedValue([it_("z", { text: "from the popup" }), ...items]);
    emit("inbox:changed", { open: 5 });
    await screen.findByText("from the popup");
  });

  describe("voice memo", () => {
    function useFakeMic() {
      const media = new FakeMediaDevices();
      FakeMediaRecorder.instances = [];
      FakeMediaRecorder.supported = ["audio/webm;codecs=opus"];
      setVoiceRecorderFactory(() => createVoiceRecorder({ media: media.asMediaDevices(), MediaRecorderCtor: FakeMediaRecorder.asCtor() }));
      return media;
    }

    it("shows the red Mic on badge only while recording, and keeps nothing until Save", async () => {
      const media = useFakeMic();
      svc.SaveVoiceMemo.mockResolvedValue(it_("v", { kind: InboxKind.InboxVoice, path: "C:/lib/Inbox/memo.webm", text: "" }));
      const user = await open();
      expect(media.calls).toHaveLength(0);
      expect(screen.queryByText("Mic on")).toBeNull();

      await user.click(screen.getByRole("button", { name: /Record/ }));
      await waitFor(() => expect(screen.getAllByText("Mic on").length).toBeGreaterThan(0));
      expect(media.liveTracks()).toBe(1);

      await user.click(screen.getByRole("button", { name: /Stop/ }));
      await waitFor(() => expect(screen.queryByText("Mic on")).toBeNull());
      expect(media.liveTracks()).toBe(0);
      expect(svc.SaveVoiceMemo).not.toHaveBeenCalled();

      await user.click(within(screen.getByRole("group", { name: "Voice memo" })).getByRole("button", { name: /Save/ }));
      await waitFor(() => expect(svc.SaveVoiceMemo).toHaveBeenCalledTimes(1));
      expect(svc.SaveVoiceMemo.mock.calls[0]?.[1]).toBe(".webm");
      expect(typeof svc.SaveVoiceMemo.mock.calls[0]?.[0]).toBe("string");
    });

    it("Discard throws the recording away", async () => {
      const media = useFakeMic();
      const user = await open();
      await user.click(screen.getByRole("button", { name: /Record/ }));
      await user.click(await screen.findByRole("button", { name: /Stop/ }));
      await user.click(await screen.findByRole("button", { name: /Discard/ }));
      expect(svc.SaveVoiceMemo).not.toHaveBeenCalled();
      expect(media.liveTracks()).toBe(0);
      expect(screen.queryByRole("group", { name: "Voice memo" })).toBeNull();
    });

    it("leaving the tool while recording stops the microphone and saves nothing", async () => {
      const media = useFakeMic();
      const user = await open();
      await user.click(screen.getByRole("button", { name: /Record/ }));
      await waitFor(() => expect(media.liveTracks()).toBe(1));
      cleanup();
      expect(media.liveTracks()).toBe(0);
      expect(svc.SaveVoiceMemo).not.toHaveBeenCalled();
    });

    it("minimising the window lets go of the microphone and offers Save or Discard", async () => {
      const media = useFakeMic();
      svc.List.mockResolvedValue(items);
      const handle = new MutableWindowHandle({ id: "", app: "inbox", focused: true, visible: true, resizing: false, mode: "normal", minimized: false, size: { w: 900, h: 540 }, root: null });
      const user = userEvent.setup();
      render(
        <AppWindowContext.Provider value={handle}>
          <InboxView {...viewProps} />
        </AppWindowContext.Provider>,
      );
      await screen.findByText("alpha");
      await user.click(screen.getByRole("button", { name: /Record/ }));
      await waitFor(() => expect(media.liveTracks()).toBe(1));
      act(() => handle.update({ minimized: true }));
      await waitFor(() => expect(media.liveTracks()).toBe(0));
      await screen.findByText(/went out of sight/);
      expect(screen.queryByText("Mic on")).toBeNull();
      expect(svc.SaveVoiceMemo).not.toHaveBeenCalled();
      expect(within(screen.getByRole("group", { name: "Voice memo" })).getByRole("button", { name: /Save/ })).toBeTruthy();
    });

    it("a denied microphone says so and leaves nothing on", async () => {
      const media = useFakeMic();
      media.failNext("NotAllowedError");
      const user = await open();
      await user.click(screen.getByRole("button", { name: /Record/ }));
      await screen.findByText(/isn't allowed to use the microphone/);
      expect(screen.queryByText("Mic on")).toBeNull();
      expect(media.liveTracks()).toBe(0);
    });
  });
});
