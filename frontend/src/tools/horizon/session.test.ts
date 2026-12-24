import { beforeEach, describe, expect, it, vi } from "vitest";

const start = vi.fn<(d: unknown) => Promise<unknown>>();
vi.mock("@/lib/api", async (original) => {
  const api = await original<typeof import("@/lib/api")>();
  return { ...api, HorizonService: { ...api.HorizonService, Start: (d: unknown) => start(d) } };
});

import { emptyDoc, newBlock, type Doc, type Part } from "./model";
import { Session } from "./session";
import { firstState, useHorizon } from "./store";

const part = (id: string): Part => ({ id, path: `/${id}.wav`, name: id, role: "full-mix" as Part["role"], bars: 64, key: "", grid: {} as Part["grid"], leaveAs: false, friends: [], gainDb: 0, color: 0 });

describe("whole songs arriving together", () => {
  beforeEach(() => useHorizon.setState({ ...firstState(), doc: { ...emptyDoc(), parts: [part("a")] } }));

  it("keeps every one of them, however long the first one takes to start", async () => {
    let first = true;
    start.mockImplementation(async (given) => {
      const d = given as Doc;
      // two more are heard while Go is still thinking about the first
      if (first) {
        first = false;
        useHorizon.getState().edit((x) => ({ ...x, parts: [...x.parts, part("b"), part("c")] }));
      }
      return { ...d, horizon: [{ bar: 0, v: 0.5 }, { bar: 16, v: 0.5 }], paths: [{ ...d.paths[0], blocks: [newBlock("a", 0, 16)] }] };
    });
    await (new Session() as unknown as { startSong(): Promise<void> }).startSong();
    const doc = useHorizon.getState().doc;
    expect(doc.parts.map((p) => p.id)).toEqual(["a", "b", "c"]);
    expect(doc.horizon).toHaveLength(2);
    expect(start).toHaveBeenCalledTimes(2);
  });
});
