import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  Versions: vi.fn(),
  RestoreVersion: vi.fn(),
  Save: vi.fn(),
  Load: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, PicksService: { ...api } };
});

import { useToastStore } from "@/components/toast";
import type { PicksVersionInfo } from "@/lib/api";
import { saveNow } from "./actions";
import { flatDoc } from "./fixtures";
import { toWire } from "./logic";
import { usePicks } from "./store";
import { VersionsDialog, openVersions, relativeTime, summaryLine, useVersions } from "./VersionsDialog";

const SUMMARY = { liked1: 0, goodEnough: 0, survive: 0, picked: 0, round: 0, votes: 0, elimHeats: 0, elimDone: false, ranked: 0, pickedStates: 0, rejected: 0 };
const VERSIONS: PicksVersionInfo[] = [
  { id: "a.json.gz", time: Date.UTC(2026, 11, 28, 10), reason: "before-loss", bytes: 10, summary: { ...SUMMARY, round: 4, votes: 900, liked1: 744, goodEnough: 409, survive: 263 } },
  { id: "b.json.gz", time: Date.UTC(2026, 11, 28, 9), reason: "auto", bytes: 10, summary: { ...SUMMARY, elimHeats: 12 } },
  { id: "c.json.gz", time: Date.UTC(2026, 11, 28, 8), reason: "rescue", bytes: 10, summary: { ...SUMMARY, ranked: 300 } },
];

beforeEach(() => {
  api.Versions.mockReset().mockResolvedValue(VERSIONS);
  api.RestoreVersion.mockReset();
  api.Save.mockReset();
  useToastStore.setState({ toasts: [] });
  useVersions.getState().close();
  usePicks.getState().closeSession();
});
afterEach(() => vi.restoreAllMocks());

describe("summary lines", () => {
  it("names what a version held", () => {
    expect(summaryLine(VERSIONS[0]!.summary)).toBe("Rounds: Final · 744 liked · 409 good enough · 263 left after flaws · 0 picked");
    expect(summaryLine(VERSIONS[1]!.summary)).toBe("Eliminate: 12 heats");
    expect(summaryLine(VERSIONS[2]!.summary)).toBe("Ranked 300");
    expect(summaryLine(SUMMARY)).toBe("Nothing decided yet");
  });
  it("says how long ago", () => {
    const now = Date.UTC(2026, 11, 28, 12);
    expect(relativeTime(Date.UTC(2026, 11, 28, 10), now)).toBe("2 hours ago");
    expect(relativeTime(now - 5000, now)).toBe("just now");
  });
});

describe("VersionsDialog", () => {
  it("lists the versions newest first with why and what", async () => {
    render(<VersionsDialog />);
    openVersions("s1", "Shoot");
    const rows = await screen.findAllByTestId("version-row");
    expect(api.Versions).toHaveBeenCalledWith("s1");
    expect(rows).toHaveLength(3);
    expect(within(rows[0]!).getByText("Before a big change")).toBeTruthy();
    expect(within(rows[0]!).getByText(/Rounds: Final/)).toBeTruthy();
    expect(within(rows[1]!).getByText("Saved while you worked")).toBeTruthy();
    expect(within(rows[2]!).getByText("A save that failed")).toBeTruthy();
  });

  it("restores after a confirm and the store adopts the document without a save", async () => {
    const doc = flatDoc(6);
    usePicks.getState().openDoc("s1", doc);
    api.RestoreVersion.mockResolvedValue(toWire(flatDoc(4)));
    const user = userEvent.setup();
    render(<VersionsDialog />);
    openVersions("s1", "Shoot");
    const rows = await screen.findAllByTestId("version-row");
    await user.click(within(rows[1]!).getByRole("button", { name: "Restore" }));
    expect(api.RestoreVersion).not.toHaveBeenCalled(); // asks first
    expect(screen.getByText("What you have now is kept as a version too.")).toBeTruthy();
    const dialog = screen.getByText("Put this version back?").closest("[role=dialog]") as HTMLElement;
    await user.click(within(dialog).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(api.RestoreVersion).toHaveBeenCalledWith("s1", "b.json.gz"));
    await waitFor(() => expect(usePicks.getState().doc?.items.length).toBe(4));
    expect(usePicks.getState().dirty).toBe(false);
    expect(api.Save).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts.some((t) => t.title.startsWith("Restored the version from"))).toBe(true);
    await waitFor(() => expect(useVersions.getState().id).toBe(""));
  });
});

describe("a failed save", () => {
  it("shows a toast that stays until dismissed and says the work is kept", async () => {
    usePicks.getState().openDoc("s1", flatDoc(3));
    usePicks.getState().markDirty();
    api.Save.mockRejectedValue({ code: "validation", message: "Give the session a name", hint: "Your work is kept: Versions… in this session's menu has it." });
    await saveNow();
    const t = useToastStore.getState().toasts.find((x) => x.title === "Couldn't save the session");
    expect(t).toBeTruthy();
    expect(t?.duration).toBe(0);
    expect(t?.description).toContain("Your work is kept");
    expect(usePicks.getState().dirty).toBe(true);
    // A second failure does not stack another one.
    await saveNow();
    expect(useToastStore.getState().toasts.filter((x) => x.title === "Couldn't save the session")).toHaveLength(1);
  });
});
