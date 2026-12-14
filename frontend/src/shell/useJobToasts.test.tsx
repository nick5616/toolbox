import { act, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/popout", () => ({
  runBeforeLeave: vi.fn(async () => undefined),
  popOutToolFlushed: vi.fn(async () => undefined),
}));

import { JobStatus } from "@/lib/api";
import { useToastStore } from "@/components/toast";
import { useDesktop } from "@/desktop/store";
import { descriptor, job, resetDesktop, setJobs, setModules } from "@/desktop/testing";
import { announceWhenDone, muteWhenDone, useJobs } from "@/state/jobs";
import { useUI } from "@/state/ui";
import { BATCH_SETTLE_MS, notifyDone, toolOnScreen, useJobToasts } from "./useJobToasts";

const done = (id: string, moduleId = "downloader") =>
  useJobs.getState().byId[id] ?? (setJobs([job(id, moduleId, JobStatus.JobDone, 1, { outputs: [{ id: "o", jobId: id, moduleId, path: "/lib/a.mp3", name: "a.mp3", kind: "audio", sizeBytes: 1, createdAt: 1, tags: null, missing: false } as never] })]), useJobs.getState().byId[id]!);
const toasts = () => useToastStore.getState().toasts;

beforeEach(() => {
  setModules([descriptor("downloader", "Downloader"), descriptor("stems", "Stems"), descriptor("edit-studio", "Edit Studio", { base: "video-studio" }), descriptor("video-studio", "Video Editor")]);
  resetDesktop();
  useToastStore.setState({ toasts: [] });
});

describe("completion toasts (Phase 28 §7)", () => {
  it("are skipped only when the job's window is focused and visible", () => {
    act(() => void useDesktop.getState().open("downloader"));
    expect(toolOnScreen("downloader")).toBe(true);
    notifyDone("downloader", [done("j1")]);
    expect(toasts()).toHaveLength(0);
  });

  it("show when the window is open but not focused", () => {
    act(() => {
      useDesktop.getState().open("downloader");
      useDesktop.getState().open("stems");
    });
    expect(toolOnScreen("downloader")).toBe(false);
    notifyDone("downloader", [done("j1")]);
    expect(toasts().map((t) => t.title)).toEqual(["Saved a.mp3"]);
  });

  it("show when the window is minimised, asleep or not open", async () => {
    act(() => {
      useDesktop.getState().open("downloader");
      useDesktop.getState().minimize("downloader");
    });
    expect(toolOnScreen("downloader")).toBe(false);
    act(() => void useDesktop.getState().open("downloader"));
    await act(async () => void (await useDesktop.getState().sleep("downloader")));
    expect(toolOnScreen("downloader")).toBe(false);
    act(() => void useDesktop.getState().open("stems"));
    expect(toolOnScreen("downloader")).toBe(false);
  });

  it("treat a family's variant as its window", () => {
    act(() => void useDesktop.getState().open("edit-studio"));
    expect(toolOnScreen("video-studio")).toBe(true);
    expect(toolOnScreen("edit-studio")).toBe(true);
  });

  it("are shown anyway when the tool asked (announceWhenDone), and never for muted jobs", () => {
    act(() => void useDesktop.getState().open("downloader"));
    const j = done("j1");
    announceWhenDone("j1");
    notifyDone("downloader", [j]);
    expect(toasts()).toHaveLength(1);
    muteWhenDone("j1");
    notifyDone("downloader", [j]);
    expect(toasts()).toHaveLength(1);
  });

  it("are skipped while Activity is open", () => {
    useUI.setState({ trayOpen: true });
    notifyDone("downloader", [done("j1")]);
    expect(toasts()).toHaveLength(0);
  });

  it("fall back to the current view when there are no desktop windows", () => {
    useUI.setState({ view: "downloader" });
    expect(toolOnScreen("downloader")).toBe(true);
    useUI.setState({ view: "stems" });
    expect(toolOnScreen("downloader")).toBe(false);
  });
});

describe("the job toast hook", () => {
  it("toasts a finished job once its batch settles, but not one already finished at start", () => {
    vi.useFakeTimers();
    setJobs([job("old", "downloader", JobStatus.JobDone, 1)]);
    function Harness() {
      useJobToasts();
      return null;
    }
    render(<Harness />);
    act(() => {
      setJobs([job("old", "downloader", JobStatus.JobDone, 1), job("new", "downloader", JobStatus.JobRunning, 0.2)]);
    });
    act(() => {
      setJobs([job("old", "downloader", JobStatus.JobDone, 1), job("new", "downloader", JobStatus.JobDone, 1)]);
    });
    act(() => void vi.advanceTimersByTime(BATCH_SETTLE_MS + 50));
    expect(toasts()).toHaveLength(1);
    vi.useRealTimers();
  });
});
