import { afterEach, describe, expect, it, vi } from "vitest";

const loadCovers = vi.fn<(songs: string[][]) => Promise<void>>(() => Promise.resolve());
vi.mock("@/lib/covers", () => ({ loadCovers, useCovers: () => "" }));

afterEach(() => vi.useRealTimers());

describe("askSoon", () => {
  it("asks for the rows that came into sight together in one go", async () => {
    vi.useFakeTimers();
    const { askSoon } = await import("./Thumb");
    askSoon(["a.flac"]);
    askSoon(["b.flac", "c.flac"]);
    expect(loadCovers).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(loadCovers.mock.calls).toEqual([[[["a.flac"], ["b.flac", "c.flac"]]]]);
  });
});
