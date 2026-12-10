import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  Transcript: vi.fn(),
  SaveText: vi.fn(async (_n: string, _t: string) => "C:/out/t.txt"),
  CopyText: vi.fn(async (_t: string) => undefined),
}));
vi.mock("@/lib/events", () => ({ on: () => () => undefined }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    FoundryService: { Transcript: h.Transcript },
    FilesService: { SaveText: h.SaveText },
    ClipboardService: { CopyText: h.CopyText },
  };
});

import { S1C_LINES } from "@/foundry/term/fixtures";
import { TranscriptView } from "./TranscriptView";

describe("TranscriptView", () => {
  it("reads every page, folds tool results and expands a call", async () => {
    h.Transcript.mockImplementation(async (_id: string, offset: number) =>
      offset === 0 ? { lines: S1C_LINES.slice(0, 3), next: 3 } : { lines: S1C_LINES.slice(3), next: -1 },
    );
    render(<TranscriptView runId="run-1" />);
    expect(await screen.findByText("claude-haiku-5-5")).toBeTruthy();
    expect(h.Transcript).toHaveBeenCalledWith("run-1", 0, 400);
    expect(h.Transcript).toHaveBeenCalledWith("run-1", 3, 400);
    expect(screen.getByText("refused")).toBeTruthy();
    expect(screen.getByText(/more lines/)).toBeTruthy(); // the Bash result is folded to 3 lines

    const bash = screen.getAllByRole("button", { expanded: false }).find((b) => b.textContent?.startsWith("Bash"))!;
    fireEvent.click(bash);
    expect(await screen.findByText("Input")).toBeTruthy();
  });

  it("searches, and copies and saves the readable transcript", async () => {
    h.Transcript.mockResolvedValue({ lines: S1C_LINES, next: -1 });
    render(<TranscriptView runId="run-1" />);
    await screen.findByText("claude-haiku-5-5");
    fireEvent.change(screen.getByLabelText("Search the transcript"), { target: { value: "ls -la" } });
    expect(screen.getByText("1 of 5")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Search the transcript"), { target: { value: "zzz-nothing" } });
    expect(screen.getByText("No entries match")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Save as…" }));
    await waitFor(() => expect(h.SaveText).toHaveBeenCalled());
    expect(h.SaveText.mock.calls[0]![0]).toBe("transcript-run-1.txt");
    expect(h.SaveText.mock.calls[0]![1]).toContain("> Bash");
    fireEvent.click(screen.getByRole("button", { name: "Copy transcript" }));
    await waitFor(() => expect(h.CopyText).toHaveBeenCalled());
  });
});
