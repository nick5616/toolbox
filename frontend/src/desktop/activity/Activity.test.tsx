import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { JobStatus } from "@/lib/api";
import { TOAST_HISTORY_MAX, toast, useToastHistory, useToastStore } from "@/components/toast";
import { useUI } from "@/state/ui";
import { descriptor, job, resetDesktop, setJobs, setModules } from "../testing";
import { Activity } from "./Activity";
import { agoText } from "./Notifications";

beforeEach(() => {
  setModules([descriptor("downloader", "Downloader")]);
  resetDesktop();
  useToastStore.setState({ toasts: [] });
  useToastHistory.setState({ history: [] });
});

describe("toast history", () => {
  it("keeps the last 30 toasts of the session, newest first", () => {
    for (let i = 1; i <= TOAST_HISTORY_MAX + 5; i++) toast({ title: `T${i}` });
    const h = useToastHistory.getState().history;
    expect(h).toHaveLength(TOAST_HISTORY_MAX);
    expect(h[0]?.title).toBe(`T${TOAST_HISTORY_MAX + 5}`);
    expect(h[h.length - 1]?.title).toBe("T6");
  });

  it("outlives the toast itself", () => {
    const id = toast({ title: "Saved" });
    useToastStore.setState({ toasts: [] });
    expect(useToastHistory.getState().history.map((t) => t.id)).toContain(id);
  });
});

describe("Activity flyout", () => {
  it("renders only while open (Mod+J / the Jobs item set trayOpen)", () => {
    render(<Activity />);
    expect(screen.queryByRole("dialog", { name: "Activity" })).toBeNull();
    act(() => useUI.getState().setTrayOpen(true));
    expect(screen.getByRole("dialog", { name: "Activity" })).toBeTruthy();
  });

  it("lists notifications above the jobs, with their actions", () => {
    const reveal = vi.fn();
    toast({ title: "Saved clip.mp4", tone: "success", action: { label: "Reveal", onClick: reveal }, secondaryAction: { label: "Show in Library", onClick: vi.fn() } });
    toast({ title: "Downloader failed", tone: "danger", description: "No network" });
    setJobs([job("j1", "downloader", JobStatus.JobRunning, 0.4, { title: "A long download" })]);
    useUI.setState({ trayOpen: true });
    render(<Activity />);
    const flyout = screen.getByRole("dialog", { name: "Activity" });
    const notes = within(flyout).getAllByTestId("notification");
    expect(notes.map((n) => n.textContent)).toEqual([expect.stringContaining("Downloader failed"), expect.stringContaining("Saved clip.mp4")]);
    expect(notes[0]?.textContent).toContain("No network");
    fireEvent.click(within(notes[1]!).getByRole("button", { name: "Reveal" }));
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(within(notes[1]!).getByRole("button", { name: "Show in Library" })).toBeTruthy();
    // The jobs are the tray's content, below the notifications.
    const heading = within(flyout).getByText("Notifications");
    const jobTitle = within(flyout).getByText("A long download");
    expect(heading.compareDocumentPosition(jobTitle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(flyout).getByText("1 job")).toBeTruthy();
  });

  it("says so when nothing happened, and clears the history", () => {
    useUI.setState({ trayOpen: true });
    const { rerender } = render(<Activity />);
    expect(screen.getByText("Nothing yet this session.")).toBeTruthy();
    act(() => void toast({ title: "Once" }));
    rerender(<Activity />);
    fireEvent.click(screen.getByRole("button", { name: "Clear notifications" }));
    expect(screen.getByText("Nothing yet this session.")).toBeTruthy();
  });

  it("closes on Escape and on a press outside, and marks failures seen while open", () => {
    setJobs([job("f", "downloader", JobStatus.JobFailed)]);
    useUI.setState({ trayOpen: true });
    render(<Activity />);
    expect(useUI.getState().seenFailed).toEqual(["f"]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUI.getState().trayOpen).toBe(false);
    act(() => useUI.getState().setTrayOpen(true));
    fireEvent.pointerDown(document.body);
    expect(useUI.getState().trayOpen).toBe(false);
  });

  it("steps aside when a modal opens (it never covers one)", async () => {
    useUI.setState({ trayOpen: true });
    render(<Activity />);
    const modal = document.createElement("div");
    modal.setAttribute("aria-modal", "true");
    modal.setAttribute("role", "dialog");
    document.body.appendChild(modal);
    await vi.waitFor(() => expect(useUI.getState().trayOpen).toBe(false));
    modal.remove();
  });
});

describe("agoText", () => {
  it("is human", () => {
    const now = 10_000_000;
    expect(agoText(now - 5_000, now)).toBe("just now");
    expect(agoText(now - 3 * 60_000, now)).toBe("3 min ago");
    expect(agoText(now - 2 * 3_600_000, now)).toBe("2 h ago");
  });
});
