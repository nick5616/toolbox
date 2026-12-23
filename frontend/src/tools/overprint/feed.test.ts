import { describe, expect, it } from "vitest";
import type { SoundPlan } from "@/blocks/live-audio/types";
import { Feed, type Fed } from "./feed";

const plan = { seconds: 1 } as SoundPlan;
const slow = () => {
  const calls: string[] = [];
  const open: (() => void)[] = [];
  const wait = (name: string) => {
    calls.push(name);
    return new Promise<void>((r) => open.push(r));
  };
  const engine: Fed = { load: () => wait("load"), update: () => wait("update") };
  return { engine, calls, open };
};

describe("feeding the live engine", () => {
  it("loads once, however many plans arrive while it decodes", () => {
    const { engine, calls } = slow();
    const feed = new Feed(async (p) => p);
    void feed.give(engine, plan);
    void feed.give(engine, plan);
    expect(calls).toEqual(["load", "update"]);
  });

  it("isn't settled until the sounds are in", async () => {
    const { engine, open } = slow();
    const feed = new Feed(async (p) => p);
    void feed.give(engine, plan);
    let ready = false;
    const waited = feed.settled().then(() => (ready = true));
    await Promise.resolve();
    expect(ready).toBe(false);
    open[0]!();
    await waited;
    expect(ready).toBe(true);
  });

  it("loads again into a new engine", () => {
    const a = slow();
    const b = slow();
    const feed = new Feed(async (p) => p);
    void feed.give(a.engine, plan);
    void feed.give(b.engine, plan);
    expect(b.calls).toEqual(["load"]);
  });
});
