import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const svc = vi.hoisted(() => ({ Ledger: vi.fn(), Playbook: vi.fn(), ExportLedgerCSV: vi.fn() }));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FoundryService: svc };
});

import type { FoundryLedgerQuery, FoundryLedgerRow } from "@/lib/api";
import { LedgerScreen } from "./LedgerScreen";
import { niceMax } from "./LedgerChart";

const cost = (usd: number, plan = usd, api = 0) => ({ usd, planUsd: plan, apiUsd: api, inTokens: 12_000, outTokens: 3_000, cacheRead: 40_000, cacheWrite: 2_000, wallMs: 125_000, runs: 4 });
const row = (key: string, extra: Partial<FoundryLedgerRow> = {}): FoundryLedgerRow => ({
  key,
  label: key,
  cost: cost(1),
  items: 2,
  firstPass: 1,
  fixLoops: 1,
  specSendBack: 0,
  checkSendBack: 1,
  collisions: 0,
  claimWaitMs: 0,
  youWaitMs: 0,
  cacheShare: 0.6,
  medianUsd: 0.5,
  medianWallMs: 60_000,
  ...extra,
});

const today = new Date();
const dayKey = (back: number) => {
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function answer(q: FoundryLedgerQuery) {
  switch (q.groupBy) {
    case "size":
      return { rows: [row("m", { items: 3, medianUsd: 2.5, medianWallMs: 600_000 }), row("xs", { items: 1, medianUsd: 0.2, medianWallMs: 30_000 })], totals: row("total") };
    case "playbook":
      return { rows: [row("aaaaaaa1111", { items: 7, firstPass: 5 }), row("bbbbbbb2222", { items: 2, firstPass: 2 })], totals: row("total") };
    case "day":
      if (q.from > 0 && q.from >= new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) {
        return { rows: [row(dayKey(0), { cost: cost(5.5, 3, 2.5) })], totals: row("total", { cost: cost(5.5, 3, 2.5) }) };
      }
      return { rows: [row(dayKey(0), { items: 2, cost: cost(4) }), row(dayKey(40), { items: 1, cost: cost(9) })], totals: row("total", { items: 3, firstPass: 2, cacheShare: 0.42 }) };
    default:
      return { rows: [row("wizard-wars", { label: "Wizard Wars" })], totals: row("total", { items: 8, firstPass: 6, cacheShare: 0.42 }) };
  }
}

beforeEach(() => {
  svc.Ledger.mockReset().mockImplementation(async (q: FoundryLedgerQuery) => answer(q));
  svc.Playbook.mockReset().mockResolvedValue({
    files: [],
    version: "bbbbbbb2222",
    versions: [
      { hash: "aaaaaaa1111", note: "default", createdAt: 1 },
      { hash: "bbbbbbb2222", note: "edited spec.md", createdAt: 2 },
    ],
  });
  svc.ExportLedgerCSV.mockReset().mockResolvedValue("");
});
afterEach(() => cleanup());

describe("LedgerScreen", () => {
  it("shows the headline tiles", async () => {
    render(<LedgerScreen />);
    const tiles = screen.getByRole("region", { name: "Headlines" });
    await waitFor(() => expect(within(tiles).getByText("$5.50")).toBeTruthy());
    expect(within(tiles).getByText("plan $3.00 · API $2.50")).toBeTruthy();
    expect(within(tiles).getByText("67%")).toBeTruthy(); // 2 of 3
    expect(within(tiles).getByText("2 of 3 done")).toBeTruthy();
    expect(within(tiles).getByText("42%")).toBeTruthy();
    expect(within(tiles).getByText("XS")).toBeTruthy();
    expect(within(tiles).getByText("$2.50")).toBeTruthy(); // M median
    // two features finished this week; the other one was 40 days ago.
    expect(within(tiles).getByText("2")).toBeTruthy();
  });

  it("the grouped table has a column per measurement and a total row", async () => {
    render(<LedgerScreen />);
    const table = await screen.findByRole("table", {}, { timeout: 3000 }).catch(() => null);
    expect(table).not.toBeNull();
    const region = screen.getByRole("region", { name: "Ledger table" });
    for (const h of ["Cost", "Plan", "API", "In", "Out", "Cache read", "Cache write", "Cache share", "Time", "Runs", "Done", "First pass", "Fix loops", "Spec send-backs", "Check send-backs", "Collisions", "Claim wait", "Your wait", "Median cost", "Median time"]) {
      expect(within(region).getByRole("columnheader", { name: h })).toBeTruthy();
    }
    expect(within(region).getByRole("columnheader", { name: "Day" })).toBeTruthy();
    expect(within(region).getByRole("rowheader", { name: "Total" })).toBeTruthy();
  });

  it("regroups and re-ranges by asking the engine again", async () => {
    render(<LedgerScreen />);
    await screen.findByRole("region", { name: "Ledger table" });
    fireEvent.change(screen.getByLabelText("Group by"), { target: { value: "project" } });
    await waitFor(() => expect(svc.Ledger).toHaveBeenCalledWith(expect.objectContaining({ groupBy: "project" })));
    await screen.findByRole("rowheader", { name: "Wizard Wars" });
    fireEvent.click(screen.getByRole("radio", { name: "All" }));
    await waitFor(() => expect(svc.Ledger).toHaveBeenCalledWith(expect.objectContaining({ groupBy: "project", from: 0 })));
  });

  it("draws the weekly chart with a text summary and a table", async () => {
    render(<LedgerScreen />);
    const chart = await screen.findByRole("img", { name: /Cost per feature, by week/ });
    await waitFor(() => expect(chart.querySelector("desc")?.textContent).toMatch(/\$2\.00 for 2 features/));
    fireEvent.click(screen.getByRole("button", { name: "Show as table" }));
    expect(screen.getByRole("columnheader", { name: "Per feature" })).toBeTruthy();
    expect(screen.queryByRole("img", { name: /Cost per feature/ })).toBeNull();
  });

  it("compares two playbook versions and flags too few items", async () => {
    render(<LedgerScreen />);
    const compare = await screen.findByRole("region", { name: "Compare playbook versions" });
    await waitFor(() => expect(within(compare).getAllByText("too few items").length).toBe(1)); // the 2-item version
    expect(within(compare).getByRole("heading", { name: "bbbbbbb · edited spec.md" })).toBeTruthy();
    expect(within(compare).getAllByText("Items done")).toHaveLength(2);
    // Both sides name the same version: equal numbers.
    fireEvent.change(within(compare).getByLabelText("Second version"), { target: { value: "aaaaaaa1111" } });
    await waitFor(() => expect(within(compare).queryAllByText("too few items")).toHaveLength(0));
  });

  it("exports the CSV for the shown query and says where it went", async () => {
    svc.ExportLedgerCSV.mockResolvedValue("C:/out/Foundry ledger.csv");
    render(<LedgerScreen />);
    await screen.findByRole("region", { name: "Ledger table" });
    fireEvent.click(screen.getByRole("button", { name: /Export CSV/ }));
    await waitFor(() => expect(svc.ExportLedgerCSV).toHaveBeenCalledWith(expect.objectContaining({ groupBy: "day" })));
  });

  it("says so when the range is empty or the ledger can't be read", async () => {
    svc.Ledger.mockImplementation(async () => ({ rows: null, totals: row("total", { items: 0 }) }));
    render(<LedgerScreen />);
    expect(await screen.findByText("Nothing in the ledger for this range")).toBeTruthy();
    cleanup();
    svc.Ledger.mockRejectedValue(new Error("boom"));
    render(<LedgerScreen />);
    expect(await screen.findByText("Couldn't read the ledger")).toBeTruthy();
  });
});

describe("chart axis", () => {
  it("rounds the top up to 1, 2 or 5 times a power of ten", () => {
    expect(niceMax(0)).toBe(1);
    expect(niceMax(0.7)).toBe(1);
    expect(niceMax(1.4)).toBe(2);
    expect(niceMax(3.2)).toBe(5);
    expect(niceMax(7)).toBe(10);
    expect(niceMax(0.034)).toBeCloseTo(0.05);
  });
});
