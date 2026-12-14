import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const saveSound = vi.hoisted(() => vi.fn());
const setMusic = vi.hoisted(() => vi.fn());
const pickWith = vi.hoisted(() => vi.fn());
const openPrivacy = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    FilesService: { PickWith: (...a: unknown[]) => pickWith(...a) },
    FlipbookService: {
      SaveSound: (...a: unknown[]) => saveSound(...a),
      SetMusic: (...a: unknown[]) => setMusic(...a),
      OpenPrivacySettings: (k: string) => openPrivacy(k),
    },
  };
});

import type { FlipSound } from "@/flipbook/types";
import { fakeWindow } from "../windowKit";
import { useDeviceLive } from "../shoot/liveStore";
import { COL, SoundDrawer } from "./SoundDrawer";
import { setFlipDoc, useLocalFlipDoc } from "./docAccess";
import { setEngine } from "./engine";
import { mutedLanes } from "./lanes";
import { fakeMediaDevices, fakeRecorder, makeDoc, type FakeMedia } from "./testing";

const MIME = "application/x-flipbook-sound";
const pop: FlipSound = { id: "snd00001", name: "Pop", kind: "kit", kitId: "pop", durationMs: 200 };
const clap: FlipSound = { id: "snd00002", name: "Door", kind: "imported", durationMs: 300 };

const doc = () => useLocalFlipDoc.getState().doc;

function drop(el: HTMLElement, soundId: string, frame: number) {
  const ev = createEvent.drop(el, { dataTransfer: { getData: (t: string) => (t === MIME ? soundId : ""), types: [MIME] } });
  Object.defineProperty(ev, "clientX", { value: frame * COL + 5 });
  fireEvent(el, ev);
}

let media: FakeMedia;
let restore: () => void;

beforeEach(() => {
  media = fakeMediaDevices();
  saveSound.mockReset().mockImplementation(async (_id: string, name: string, kind: string, kitId: string) => ({ id: `new${String(saveSound.mock.calls.length).padStart(5, "0")}`, name, kind, kitId, durationMs: 200 }));
  setMusic.mockReset();
  pickWith.mockReset();
  openPrivacy.mockReset().mockResolvedValue(undefined);
  restore = setEngine({ supports: () => true, createRecorder: () => fakeRecorder(media), decodeFile: async () => ({ samples: new Float32Array(10), durationMs: 90_000 }) });
  setFlipDoc(makeDoc(6, { sounds: [pop, clap] }), 1);
});

afterEach(() => {
  cleanup();
  restore();
  useDeviceLive.setState({ camera: false, mic: false });
});

describe("Sound drawer", () => {
  it("lays out a Music lane and four sound lanes", () => {
    render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
    expect(screen.getByTestId("lane-music")).toBeTruthy();
    for (let i = 0; i < 4; i++) expect(screen.getByTestId(`lane-${i}`)).toBeTruthy();
    expect(screen.getByTestId("lane-0").style.width).toBe(`${6 * COL}px`);
  });

  it("drops a bin sound onto a lane at the frame under the pointer", () => {
    render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
    drop(screen.getByTestId("lane-2"), "snd00001", 3);
    expect(doc()?.cues).toHaveLength(1);
    expect(doc()?.cues[0]).toMatchObject({ lane: 2, frame: "frame003", sound: "snd00001", gain: 0 });
    expect(useLocalFlipDoc.getState().edits.at(-1)?.label).toBe("Place sound");
  });

  it("lanes are monophonic: dropping onto an occupied lane and frame replaces the cue", () => {
    render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
    drop(screen.getByTestId("lane-0"), "snd00001", 2);
    drop(screen.getByTestId("lane-0"), "snd00002", 2);
    const cues = doc()?.cues.filter((c) => c.lane === 0 && c.frame === "frame002") ?? [];
    expect(cues.map((c) => c.sound)).toEqual(["snd00002"]);
  });

  it("pressing a bin sound places it on the picked lane at the current frame", () => {
    render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Lane 3" }));
    fireEvent.click(screen.getByText("Door"));
    expect(doc()?.cues[0]).toMatchObject({ lane: 2, frame: "frame001", sound: "snd00002" });
  });

  it("a kit button copies the sound into the flipbook and places a cue", async () => {
    render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Boing" }));
    await waitFor(() => expect(doc()?.cues).toHaveLength(1));
    expect(saveSound).toHaveBeenCalledTimes(1);
    const args = saveSound.mock.calls[0] ?? [];
    expect(args.slice(0, 5)).toEqual(["p1", "Boing", "kit", "boing", ""]);
    expect(typeof args[5]).toBe("string");
    expect(doc()?.sounds.some((s) => s.kitId === "boing")).toBe(true);
    // pressing it again reuses the copy
    fireEvent.click(screen.getByRole("button", { name: "Boing" }));
    await waitFor(() => expect(doc()?.cues).toHaveLength(1)); // same lane+frame: replaced
    expect(saveSound).toHaveBeenCalledTimes(1);
  });

  it("mute per lane and the master switch live in the document", () => {
    render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
    const mute = screen.getByRole("button", { name: "Mute lane 2" });
    expect(mute.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(mute);
    expect(mutedLanes(doc() ?? makeDoc())).toEqual([false, true, false, false]);
    expect(screen.getByRole("button", { name: "Mute lane 2" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Sound on/ }));
    expect(JSON.parse(doc()?.view ?? "{}").soundOff).toBe(true);
    expect(screen.getByRole("button", { name: /Sound off/ })).toBeTruthy();
  });

  it("cues are buttons: arrows move them, Delete removes them", () => {
    render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
    drop(screen.getByTestId("lane-1"), "snd00001", 2);
    const cue = within(screen.getByTestId("lane-1")).getByRole("button", { name: /Pop, lane 2, frame 3/ });
    fireEvent.keyDown(cue, { key: "ArrowRight" });
    expect(doc()?.cues[0]?.frame).toBe("frame003");
    fireEvent.keyDown(within(screen.getByTestId("lane-1")).getByRole("button", { name: /frame 4/ }), { key: "Delete" });
    expect(doc()?.cues).toHaveLength(0);
  });

  it("a cue's loudness is edited from -24 to +12 dB", () => {
    render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
    drop(screen.getByTestId("lane-0"), "snd00001", 0);
    fireEvent.click(within(screen.getByTestId("lane-0")).getByRole("button", { name: /Pop/ }));
    const slider = screen.getByLabelText("Loudness") as HTMLInputElement;
    expect(slider.min).toBe("-24");
    expect(slider.max).toBe("12");
    fireEvent.change(slider, { target: { value: "-6" } });
    expect(doc()?.cues[0]?.gain).toBe(-6);
  });

  describe("recording", () => {
    it("records into the bin with the red Mic on badge, then stops the mic", async () => {
      render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: "3-2-1" })); // count-in off
      fireEvent.click(screen.getByRole("button", { name: /Record/ }));
      expect(await screen.findByText("Mic on")).toBeTruthy();
      expect(useDeviceLive.getState().mic).toBe(true);
      expect(media.liveTracks).toBe(1);
      fireEvent.click(screen.getByRole("button", { name: /^Stop/ }));
      await waitFor(() => expect(doc()?.sounds.some((s) => s.kind === "recorded")).toBe(true));
      expect(screen.queryByText("Mic on")).toBeNull();
      expect(media.liveTracks).toBe(0);
      expect(saveSound.mock.calls.at(-1)?.slice(1, 3)).toEqual(["Recording 1", "recorded"]);
      expect(doc()?.cues).toHaveLength(0);
    });

    it("record over playback places the recording as a cue at the start frame on the picked lane", async () => {
      render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: "3-2-1" }));
      fireEvent.click(screen.getByRole("button", { name: "Over playback" }));
      fireEvent.click(screen.getByRole("button", { name: "Lane 4" }));
      fireEvent.click(screen.getByRole("button", { name: /Record/ }));
      await screen.findByText("Mic on");
      fireEvent.click(screen.getByRole("button", { name: /^Stop/ }));
      await waitFor(() => expect(doc()?.cues).toHaveLength(1));
      expect(doc()?.cues[0]).toMatchObject({ lane: 3, frame: "frame001" });
    });

    it("counts in 3-2-1 before the microphone starts", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
      try {
        render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
        fireEvent.click(screen.getByRole("button", { name: /Record/ }));
        expect(screen.getByRole("button", { name: /Recording in 3/ })).toBeTruthy();
        expect(media.tracks).toHaveLength(0);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000);
        });
        expect(screen.getByRole("button", { name: /Recording in 2/ })).toBeTruthy();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(2100);
        });
        expect(media.liveTracks).toBe(1);
        expect(screen.getByText("Mic on")).toBeTruthy();
      } finally {
        vi.useRealTimers();
      }
    });

    it("a permission error shows the microphone panel with the settings button", async () => {
      media.failWith("NotAllowedError");
      render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: "3-2-1" }));
      fireEvent.click(screen.getByRole("button", { name: /Record/ }));
      const panel = await screen.findByTestId("microphone-error");
      expect(panel.textContent).toContain("microphone");
      fireEvent.click(screen.getByRole("button", { name: /Open microphone settings/ }));
      expect(openPrivacy).toHaveBeenCalledWith("microphone");
      expect(screen.queryByText("Mic on")).toBeNull();
    });

    it("leaving the drawer while recording turns the microphone off", async () => {
      const { unmount } = render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: "3-2-1" }));
      fireEvent.click(screen.getByRole("button", { name: /Record/ }));
      await screen.findByText("Mic on");
      unmount();
      expect(media.liveTracks).toBe(0);
      expect(useDeviceLive.getState().mic).toBe(false);
    });

    it("minimising or covering the window ends the take and turns the microphone off", async () => {
      const { handle, wrapper } = fakeWindow();
      render(<SoundDrawer projectId="p1" onClose={vi.fn()} />, { wrapper });
      fireEvent.click(screen.getByRole("button", { name: "3-2-1" }));
      fireEvent.click(screen.getByRole("button", { name: /Record/ }));
      await screen.findByText("Mic on");
      act(() => handle.update({ minimized: true, visible: false }));
      await waitFor(() => expect(media.liveTracks).toBe(0));
      expect(useDeviceLive.getState().mic).toBe(false);
      expect(screen.queryByText("Mic on")).toBeNull();
    });

    it("Record is aria-disabled with the reason when the window can't record", () => {
      restore();
      restore = setEngine({ supports: () => false });
      render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
      const btn = screen.getByRole("button", { name: /Record/ });
      expect(btn.getAttribute("aria-disabled")).toBe("true");
      expect(btn.getAttribute("data-tip")).toContain("can't use a microphone");
    });
  });

  describe("import and music", () => {
    it("a file over a minute offers Use as music", async () => {
      pickWith.mockResolvedValue(["C:/songs/long take.mp3"]);
      setMusic.mockResolvedValue({ file: "music/a.mp3", name: "long take", source: "C:/songs/long take.mp3", offsetMs: 0, gain: 0, durationMs: 90_000 });
      render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: /^Import/ }));
      await screen.findByText(/is 1:30 long/);
      expect(saveSound).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole("button", { name: "Use as music" }));
      await waitFor(() => expect(doc()?.music?.name).toBe("long take"));
      expect(setMusic).toHaveBeenCalledWith("p1", "C:/songs/long take.mp3");
    });

    it("a short file goes to the bin as an imported sound", async () => {
      restore();
      restore = setEngine({ supports: () => true, decodeFile: async () => ({ samples: new Float32Array(10), durationMs: 2000 }) });
      pickWith.mockResolvedValue(["C:/fx/door.wav"]);
      render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
      fireEvent.click(screen.getByRole("button", { name: /^Import/ }));
      await waitFor(() => expect(doc()?.sounds).toHaveLength(3));
      expect(saveSound.mock.calls[0]?.slice(0, 5)).toEqual(["p1", "door", "imported", "", "C:/fx/door.wav"]);
    });

    it("music has a start offset and loudness", () => {
      setFlipDoc(makeDoc(6, { music: { file: "music/a.mp3", name: "Song", source: "", offsetMs: 0, gain: 0, durationMs: 120_000 } }), 0);
      render(<SoundDrawer projectId="p1" onClose={vi.fn()} />);
      fireEvent.click(within(screen.getByTestId("lane-music")).getByRole("button", { name: /Song/ }));
      fireEvent.change(screen.getByLabelText("Start at"), { target: { value: "12" } });
      expect(doc()?.music?.offsetMs).toBe(12_000);
      fireEvent.change(screen.getByLabelText("Loudness"), { target: { value: "-9" } });
      expect(doc()?.music?.gain).toBe(-9);
    });
  });
});
