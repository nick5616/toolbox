import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { OutputKind } from "@/lib/api";
import { useLibrary } from "@/state/library";
import { RecentDownloads } from "./RecentDownloads";

describe("RecentDownloads", () => {
  beforeEach(() => {
    useLibrary.getState().setPage(
      [{ id: "o1", jobId: "j", moduleId: "downloader", path: "/lib/a.mp3", name: "a.mp3", kind: OutputKind.KindAudio, sizeBytes: 1, createdAt: Date.now(), missing: false, tags: [] }] as never,
      "",
    );
  });

  it("shows the SHA-256, kind and warnings of a file download", async () => {
    const { useJobs } = await import("@/state/jobs");
    const hex = "ab".repeat(32);
    useJobs.getState().upsert({
      id: "j", moduleId: "downloader", status: "done", inputs: [], outputs: [], title: "", options: "", message: "", progress: 1,
      resultJson: JSON.stringify({ url: "https://x.com/a.mp3", file: "/lib/a.mp3", bytes: 1, sha256: hex, kind: "program", program: true, extMismatch: true }),
    } as never);
    render(<RecentDownloads />);
    expect(screen.getByText(hex)).toBeTruthy();
    expect(screen.getByText(/This is a program\. Scan it/)).toBeTruthy();
    expect(screen.getByText("Named .mp3 but it is a program")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Copy SHA-256" })).toBeTruthy();
  });

  it("offers Send to on each finished file", () => {
    render(<RecentDownloads />);
    expect(screen.getByText("a.mp3").getAttribute("data-tip")).toBe("/lib/a.mp3");
    expect(screen.getByRole("button", { name: "Send to…" })).toBeTruthy();
  });
});
