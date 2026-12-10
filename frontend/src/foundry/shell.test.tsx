import { act, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ handlers: new Map<string, Set<(v: unknown) => void>>(), status: vi.fn() }));

vi.mock("@/lib/events", () => ({
  on: (name: string, cb: (v: unknown) => void) => {
    const set = h.handlers.get(name) ?? new Set();
    set.add(cb);
    h.handlers.set(name, set);
    return () => set.delete(cb);
  },
}));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FoundryService: { Status: h.status } };
});

import { mkStatus } from "./fixtures";
import { subscribeFoundryStatus, useFoundryNeedsYou } from "./shell";
import { EMPTY_STATUS, useFoundry } from "./state";

function Probe() {
  return <span data-testid="n">{useFoundryNeedsYou()}</span>;
}

afterEach(() => {
  useFoundry.setState({ status: EMPTY_STATUS });
  h.handlers.clear();
  h.status.mockReset();
});

describe("the sidebar's Foundry count", () => {
  it("reads the status once and follows foundry:status", async () => {
    h.status.mockResolvedValue(mkStatus({ needsYou: 2 }));
    render(<Probe />);
    await waitFor(() => expect(screen.getByTestId("n").textContent).toBe("2"));
    act(() => {
      for (const cb of h.handlers.get("foundry:status") ?? []) cb(mkStatus({ needsYou: 5 }));
    });
    expect(screen.getByTestId("n").textContent).toBe("5");
  });

  it("is quiet when Foundry isn't there, and holds one listener however many hold it", async () => {
    h.status.mockRejectedValue(new Error("not ready"));
    const a = subscribeFoundryStatus();
    const b = subscribeFoundryStatus();
    expect(h.handlers.get("foundry:status")?.size).toBe(1);
    await Promise.resolve();
    expect(useFoundry.getState().status.needsYou).toBe(0);
    a();
    expect(h.handlers.get("foundry:status")?.size).toBe(1);
    b();
    expect(h.handlers.get("foundry:status")?.size).toBe(0);
  });
});
