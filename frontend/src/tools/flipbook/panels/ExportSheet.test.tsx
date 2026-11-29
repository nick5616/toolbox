import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const exportFn = vi.hoisted(() => vi.fn());
const installFfmpeg = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    FlipbookService: {
      Export: (...a: unknown[]) => exportFn(...a),
      Projects: vi.fn().mockResolvedValue([{ id: "p1", name: "Walk cycle" }]),
    },
    DepsService: { InstallFFmpeg: () => installFfmpeg() },
    JobsService: { Cancel: vi.fn() },
  };
});

import { DepState, JobStatus, type DepStatus, type Job } from "@/lib/api";
import { useDeps } from "@/state/deps";
import { normalizeJob, useJobs } from "@/state/jobs";
import { setFlipDoc } from "../sound/docAccess";
import { makeDoc } from "../sound/testing";
import { ExportSheet, toOptions } from "./ExportSheet";
import { DEFAULT_CHOICE } from "./exportPlan";

const ffmpeg = (state: DepState): DepStatus => ({ id: "ffmpeg", name: "FFmpeg", state }) as DepStatus;

function job(over: Partial<Job>): Job {
  return { id: "job1", moduleId: "flipbook", title: "Export", status: JobStatus.JobRunning, progress: 0, message: "", inputs: null, outputs: null, ...over } as Job;
}

beforeEach(() => {
  exportFn.mockReset();
  installFfmpeg.mockReset();
  useJobs.setState({ byId: {} });
  setFlipDoc(makeDoc(8), 2);
  useDeps.getState().setAll([ffmpeg(DepState.DepMissing)]);
});

afterEach(() => cleanup());

const pick = (label: string | RegExp) => fireEvent.click(screen.getByRole("radio", { name: label }));

describe("Export sheet", () => {
  it("shows the FFmpeg gate for MP4 and not for the formats that don't need it", () => {
    render(<ExportSheet projectId="p1" onClose={vi.fn()} />);
    expect(screen.getByTestId("ffmpeg-gate").textContent).toContain("Needs FFmpeg (Media pack)");
    expect(screen.getByRole("button", { name: /Export/ }).getAttribute("aria-disabled")).toBe("true");
    for (const f of [/PNG frames/, /Sprite sheet/, /Flipbook file/]) {
      pick(f);
      expect(screen.queryByTestId("ffmpeg-gate")).toBeNull();
      expect(screen.getByRole("button", { name: /^Export$/ }).getAttribute("aria-disabled")).toBeNull();
    }
    pick(/Video/);
    expect(screen.getByTestId("ffmpeg-gate")).toBeTruthy();
  });

  it("a GIF of drawings needs nothing; with photos it needs FFmpeg", () => {
    const d = makeDoc(4);
    d.frames[1]!.photo = "photo001";
    setFlipDoc(d, 0);
    render(<ExportSheet projectId="p1" onClose={vi.fn()} />);
    pick(/GIF/);
    expect(screen.getByTestId("ffmpeg-gate").textContent).toContain("A GIF with photos is made with FFmpeg");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "3" } }); // frames 3..4: no photo
    expect(screen.queryByTestId("ffmpeg-gate")).toBeNull();
  });

  it("no gate once FFmpeg is installed", () => {
    useDeps.getState().setAll([ffmpeg(DepState.DepOK)]);
    render(<ExportSheet projectId="p1" onClose={vi.fn()} />);
    expect(screen.queryByTestId("ffmpeg-gate")).toBeNull();
  });

  it("the gate's button installs FFmpeg", async () => {
    installFfmpeg.mockResolvedValue(job({ id: "ff1", moduleId: "system-ffmpeg-install" }));
    render(<ExportSheet projectId="p1" onClose={vi.fn()} />);
    fireEvent.click(within(screen.getByTestId("ffmpeg-gate")).getByRole("button", { name: /Install FFmpeg/ }));
    await waitFor(() => expect(installFfmpeg).toHaveBeenCalled());
  });

  it("predicts the size and length, and follows the options", () => {
    useDeps.getState().setAll([ffmpeg(DepState.DepOK)]);
    render(<ExportSheet projectId="p1" onClose={vi.fn()} />);
    const predict = () => screen.getByTestId("export-predict").textContent;
    expect(predict()).toBe("1280 × 960 px · 1.0 s · 8 frames");
    fireEvent.change(screen.getByLabelText("Scale"), { target: { value: "1" } });
    expect(predict()).toBe("640 × 480 px · 1.0 s · 8 frames");
    fireEvent.change(screen.getByLabelText("Pad to"), { target: { value: "16:9" } });
    expect(predict()).toBe("854 × 480 px · 1.0 s · 8 frames");
    fireEvent.change(screen.getByLabelText("Loops"), { target: { value: "3" } });
    expect(predict()).toBe("854 × 480 px · 3.0 s · 8 frames");
    pick(/Sprite sheet/);
    expect(predict()).toBe("1920 × 1440 px · 8 frames"); // 3 columns × 3 rows of 640 × 480
  });

  it("the scale list shows what Auto means", () => {
    render(<ExportSheet projectId="p1" onClose={vi.fn()} />);
    expect(screen.getByRole("option", { name: "Auto (×2)" })).toBeTruthy();
  });

  it("exports with the chosen options and shows the result with its file actions", async () => {
    useDeps.getState().setAll([ffmpeg(DepState.DepOK)]);
    exportFn.mockImplementation(async () => job({}));
    const { rerender } = render(<ExportSheet projectId="p1" onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("File name"), { target: { value: " my walk " } });
    fireEvent.click(screen.getByRole("button", { name: /^Export$/ }));
    await waitFor(() => expect(exportFn).toHaveBeenCalled());
    expect(exportFn.mock.calls[0]).toEqual(["p1", { format: "mp4", from: 0, to: 5, scale: 0, pad: "", loops: 1, sound: true, name: "my walk" }]);
    await screen.findByRole("button", { name: /Exporting/ });

    useJobs.getState().upsert(job({ status: JobStatus.JobDone, progress: 1, outputs: [{ id: "o1", jobId: "job1", moduleId: "flipbook", path: "C:/Lib/Flipbooks/my walk.mp4", name: "my walk.mp4", missing: false } as never] }));
    rerender(<ExportSheet projectId="p1" onClose={vi.fn()} />);
    const row = await screen.findByTestId("last-export");
    expect(row.textContent).toContain("my walk.mp4");
    expect(row.textContent).toContain("in Flipbooks");
  });

  it("shows a failed export's message", async () => {
    useDeps.getState().setAll([ffmpeg(DepState.DepOK)]);
    exportFn.mockResolvedValue(job({}));
    render(<ExportSheet projectId="p1" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /^Export$/ }));
    await screen.findByRole("button", { name: /Exporting/ });
    useJobs.getState().upsert(normalizeJob(job({ status: JobStatus.JobFailed, error: "Mixing the sound failed", errorHint: "" })));
    expect((await screen.findByRole("alert")).textContent).toContain("Mixing the sound failed");
  });

  it("only sends what the format uses", () => {
    expect(toOptions({ ...DEFAULT_CHOICE, format: "gif", loops: 9, pad: "1:1", sound: true })).toMatchObject({ pad: "", loops: 1, sound: false });
    expect(toOptions({ ...DEFAULT_CHOICE, loops: 99 })).toMatchObject({ loops: 20 });
  });

  it("the file name placeholder is the flipbook's name; Esc closes", async () => {
    const onClose = vi.fn();
    render(<ExportSheet projectId="p1" onClose={onClose} />);
    await waitFor(() => expect((screen.getByLabelText("File name") as HTMLInputElement).placeholder).toBe("Walk cycle"));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
