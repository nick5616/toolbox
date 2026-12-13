import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  RoundsReport: vi.fn(),
  ReportMarkdown: vi.fn(),
  Export: vi.fn(),
  Save: vi.fn(),
  ImageThumb: vi.fn(),
  CopyText: vi.fn(),
  RevealPath: vi.fn(),
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    FilesService: { ImageThumb: api.ImageThumb },
    ClipboardService: { CopyText: api.CopyText },
    LibraryService: { RevealPath: api.RevealPath },
    PicksService: { RoundsReport: api.RoundsReport, ReportMarkdown: api.ReportMarkdown, Export: api.Export, Save: api.Save },
  };
});
vi.mock("@/lib/useElementSize", () => ({ useElementSize: () => ({ width: 1180, height: 700 }) }));

import { ClickInHost } from "@/components";
import type { PicksFunnelReport } from "@/lib/api";
import { useJobs } from "@/state/jobs";
import { makeDoc } from "../fixtures";
import { usePicks } from "../store";
import { Report, duration, headline, sortSets } from "./Report";

const set = (key: number, name: string, liked: number, good: number, survived: number, picked: number, size = 10) => ({
  key,
  name,
  first: `DSC${key}0`,
  last: `DSC${key}9`,
  size,
  liked,
  good,
  survived,
  picked,
  likeRate: liked / size,
  score: picked * 9 + survived * 3 + good * 2 + liked,
  thumbs: [0, 1],
});

const fixture: PicksFunnelReport = {
  total: 30,
  liked1: 12,
  good: 9,
  survived: 6,
  picked: 3,
  target: 3,
  cap1: 400,
  finished: true,
  activeMs: 72 * 60_000,
  round1MedianMs: 2100,
  finalMedianMs: 9000,
  cut: 3,
  picks: ["DSC09967.ARW", "DSC09970.ARW", "IMG_4.jpg"],
  collections: [
    { folder: "1 Picks", about: "Your final picks.", count: 3 },
    { folder: "3 Finalists", about: "Made the final, not picked.", count: 2 },
  ],
  sets: [set(0, "Setup 1", 2, 2, 1, 0), set(1, "Setup 2", 6, 5, 4, 3), set(2, "Setup 3", 4, 2, 1, 0)],
  ranked: [1, 2, 0],
  findings: ["Setup 2 is your favourite: 3 of your 3 picks.", "9 sets got no likes at all."],
  chunks: false,
};

function mount() {
  return render(
    <ClickInHost>
      <Report />
    </ClickInHost>,
  );
}

beforeEach(() => {
  Object.values(api).forEach((m) => m.mockReset());
  api.RoundsReport.mockResolvedValue(fixture);
  api.Save.mockResolvedValue({});
  api.ImageThumb.mockResolvedValue("data:image/jpeg;base64,AAAA");
  api.CopyText.mockResolvedValue(undefined);
  usePicks.getState().closeSession();
  usePicks.getState().openDoc("p1", makeDoc({ setups: 3, bursts: 2, per: 5 }));
  usePicks.getState().startRounds();
});

const rowNames = () => within(screen.getByTestId("sets-table")).getAllByRole("row").slice(1).map((r) => r.querySelector("td")?.textContent);

describe("Report", () => {
  it("formats the headline and durations", () => {
    expect(headline(fixture)).toBe("You picked 3 from 30 in 4 rounds: 12 liked in round 1, 9 good enough, 6 went on to the final. 1 h 12 min of deciding.");
    expect(headline({ ...fixture, finished: false })).toContain("So far");
    expect(duration(40_000)).toBe("40 s");
    expect(duration(7 * 60_000)).toBe("7 min");
  });

  it("sorts the sets four ways", () => {
    expect(sortSets(fixture, "ranked")).toEqual([1, 2, 0]);
    expect(sortSets(fixture, "rate")).toEqual([1, 2, 0]);
    expect(sortSets(fixture, "picks")).toEqual([1, 2, 0]);
    expect(sortSets(fixture, "order")).toEqual([0, 1, 2]);
  });

  it("shows the headline, the timeline, the findings and the table liked most first", async () => {
    mount();
    expect((await screen.findByTestId("headline")).textContent).toContain("You picked 3 from 30");
    expect(screen.getAllByTestId("timeline-set")).toHaveLength(3);
    expect(within(screen.getByTestId("findings")).getAllByRole("listitem")).toHaveLength(2);
    expect(rowNames()).toEqual(["Setup 2", "Setup 3", "Setup 1"]);
    fireEvent.click(screen.getByRole("radio", { name: "Shooting order" }));
    expect(rowNames()).toEqual(["Setup 1", "Setup 2", "Setup 3"]);
  });

  it("has a Good enough column and says what the score is made of", async () => {
    mount();
    await screen.findByTestId("headline");
    const heads = within(screen.getByTestId("sets-table")).getAllByRole("columnheader").map((h) => h.textContent);
    expect(heads).toEqual(["Set", "Photos", "Liked", "Good enough", "Went on", "Picks", ""]);
    const cells = within(screen.getByTestId("sets-table")).getAllByRole("row")[1]!.querySelectorAll("td");
    expect(cells[3]?.textContent).toBe("5"); // Setup 2: good enough
    expect(cells[4]?.textContent).toBe("4"); // went on
    expect(screen.getByRole("radio", { name: "Liked most" }).closest("[data-tip]")?.getAttribute("data-tip") ?? screen.getByRole("radio", { name: "Liked most" }).getAttribute("data-tip")).toContain("good enough × 2");
  });

  it("shows the names box with the real count and copies the names", async () => {
    mount();
    expect(await screen.findByText("Your 3 picks")).toBeTruthy();
    expect(screen.getByTestId("names-box").textContent).toBe("DSC09967.ARW\nDSC09970.ARW\nIMG_4.jpg");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy names" }));
    });
    expect(api.CopyText).toHaveBeenCalledWith("DSC09967.ARW\nDSC09970.ARW\nIMG_4.jpg");
  });

  it("says the names are the final's current likes before Finish, and has an empty state", async () => {
    api.RoundsReport.mockResolvedValue({ ...fixture, finished: false });
    const { unmount } = mount();
    expect(await screen.findByText(/final's likes so far/)).toBeTruthy();
    unmount();
    api.RoundsReport.mockResolvedValue({ ...fixture, picks: [] });
    mount();
    expect(await screen.findByText("Your 0 picks")).toBeTruthy();
    expect(screen.getByText(/No picks yet/)).toBeTruthy();
    expect(screen.queryByTestId("names-box")).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy names" })).toBeNull();
  });

  it("lists the folders Make folders will write, then submits exactly its options", async () => {
    api.Export.mockResolvedValue({ id: "j2", moduleId: "picks", status: "running", inputs: [], outputs: [], progress: 0.1, message: "" });
    mount();
    const preview = await screen.findByTestId("folders-preview");
    expect(within(preview).getByText("1 Picks")).toBeTruthy();
    expect(within(preview).getByText("3 Finalists").closest("li")?.getAttribute("data-tip")).toBe("Made the final, not picked.");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Make folders" }));
    });
    await waitFor(() => expect(api.Export).toHaveBeenCalledWith({ projectId: "p1", list: false, sheet: false, copies: false, report: true, collections: true, folder: "" }));
  });

  it("shows the parent folder and each child folder with its count once the job is done", async () => {
    const result = { folder: "C:/Lib/Picks/Test shoot", collections: [{ name: "1 Picks", folder: "C:/Lib/Picks/Test shoot/1 Picks", count: 3 }, { name: "3 Finalists", folder: "C:/Lib/Picks/Test shoot/3 Finalists", count: 2 }] };
    api.Export.mockResolvedValue({ id: "j3", moduleId: "picks", status: "done", inputs: [], outputs: [], progress: 1, message: "", resultJson: JSON.stringify(result) });
    api.RevealPath.mockResolvedValue(undefined);
    mount();
    await screen.findByTestId("headline");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Make folders" }));
    });
    const made = await screen.findByTestId("folders-made");
    expect(within(made).getByText("Test shoot")).toBeTruthy();
    const rows = within(made).getAllByTestId("folder-made");
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("1 Picks"), expect.stringContaining("3 Finalists")]);
    expect(rows[0]?.textContent).toContain("3");
    fireEvent.click(within(rows[1] as HTMLElement).getByRole("button", { name: "Reveal" }));
    expect(api.RevealPath).toHaveBeenCalledWith("C:/Lib/Picks/Test shoot/3 Finalists");
    expect(screen.queryByTestId("folders-preview")).toBeNull();
  });

  it("shows a failed Make folders job as an error", async () => {
    api.Export.mockResolvedValue({ id: "j4", moduleId: "picks", status: "failed", inputs: [], outputs: [], progress: 0, message: "", error: "disk full" });
    mount();
    await screen.findByTestId("headline");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Make folders" }));
    });
    expect(await screen.findByText("Couldn't make the folders")).toBeTruthy();
    expect(screen.getByText("disk full")).toBeTruthy();
  });

  it("says so when the report can't be made", async () => {
    api.RoundsReport.mockRejectedValue(new Error("nope"));
    mount();
    expect(await screen.findByText("Couldn't make the report")).toBeTruthy();
  });

  it("opens a set's photos read-only when its row is clicked", async () => {
    mount();
    fireEvent.click((await screen.findByText("Setup 2")).closest("tr") as HTMLElement);
    const dlg = screen.getByRole("dialog", { name: "This set's photos" });
    expect(within(dlg).getAllByRole("group")).toHaveLength(10);
    expect(within(dlg).queryByRole("button", { name: /^Like/ })).toBeNull();
  });

  it("Save report asks for the report files and shows the saved ones", async () => {
    api.Export.mockResolvedValue({ id: "j1", moduleId: "picks", status: "done", inputs: [], outputs: [], progress: 1, message: "" });
    mount();
    await screen.findByTestId("headline");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save report" }));
    });
    await waitFor(() => expect(api.Export).toHaveBeenCalledWith({ projectId: "p1", list: false, sheet: false, copies: false, report: true, collections: false, folder: "" }));
    expect(useJobs.getState().byId["j1"]).toBeTruthy();
  });

  it("Copy puts the Markdown on the clipboard", async () => {
    api.ReportMarkdown.mockResolvedValue("# Report");
    mount();
    await screen.findByTestId("headline");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    });
    expect(api.ReportMarkdown).toHaveBeenCalledWith("p1");
    expect(api.CopyText).toHaveBeenCalledWith("# Report");
  });
});
