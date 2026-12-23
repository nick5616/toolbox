import { describe, expect, it } from "vitest";
import { musicOf, recall, unpack } from "./previewStore";

describe("kept previews", () => {
  it("finds the same music whether or not it was stretched yet", () => {
    expect(musicOf("p1:123:0")).toBe("p1:123");
    expect(musicOf("p1:123:1")).toBe(musicOf("p1:123:0"));
  });
  it("does without storage", async () => {
    expect(await recall("p1:123:0")).toBeNull(); // jsdom has no IndexedDB
  });
  it("unpacks to -1..1", () => expect([...unpack(Int16Array.of(32767, -32767, 0))]).toEqual([1, -1, 0]));
});
