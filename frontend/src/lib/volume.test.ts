import { beforeEach, describe, expect, it, vi } from "vitest";
import { gainOf, setVolume, speakers, toggleMute, useVolume } from "./volume";

const node = () => {
  const n = { gain: { value: 1 }, threshold: {}, knee: {}, ratio: {}, attack: {}, release: {}, disconnect: vi.fn(), connect: vi.fn((to: unknown) => to) };
  return n;
};
const context = () => ({ state: "running", currentTime: 0, destination: {}, createGain: vi.fn(node), createDynamicsCompressor: vi.fn(node) });

describe("the app's volume", () => {
  beforeEach(() => setVolume(1));

  it("is untouched at 100 % and doubles at 200 %", () => {
    expect(gainOf({ level: 1, muted: false })).toBe(1);
    expect(gainOf({ level: 2, muted: false })).toBe(2);
    expect(gainOf({ level: 2, muted: true })).toBe(0);
  });
  it("limits only above 100 %", () => {
    const ctx = context();
    const out = speakers(ctx as never) as unknown as ReturnType<typeof node>;
    expect(speakers(ctx as never)).toBe(out);
    expect(ctx.createDynamicsCompressor).not.toHaveBeenCalled();
    setVolume(1.5);
    expect(out.gain.value).toBe(1.5);
    expect(ctx.createDynamicsCompressor).toHaveBeenCalledOnce();
    setVolume(1);
    expect(out.connect).toHaveBeenLastCalledWith(ctx.destination);
  });
  it("comes back from mute where it was, and is remembered", () => {
    setVolume(0.7);
    toggleMute();
    expect(JSON.parse(localStorage.getItem("toolbox.volume")!)).toEqual({ level: 0.7, muted: true });
    toggleMute();
    expect(useVolume.getState()).toEqual({ level: 0.7, muted: false });
  });
});
