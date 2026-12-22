import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import data from "./fixtures.json";
import { describeBody, drawBody, pigment, PREVIEW_DELAY_MS, SoundBody, traits, type BodyData, type DrawOptions } from "./index";
import { shapeOf } from "./shape";

const bodies = data as unknown as Record<string, BodyData>;
const body = (name: string) => bodies[name] as BodyData;

/** A 2D context that writes down what was asked of it. */
function recorder() {
  const log: string[] = [];
  const gradient = { addColorStop: (o: number, c: string) => log.push(`stop ${o.toFixed(3)} ${c}`) };
  const state: Record<string, unknown> = {};
  const ctx = new Proxy(state, {
    get(t, key: string) {
      if (key in t) return t[key];
      return (...args: unknown[]) => {
        log.push(`${key} ${args.map((a) => (typeof a === "number" ? a.toFixed(2) : String(a))).join(" ")}`);
        return key.startsWith("create") ? gradient : undefined;
      };
    },
    set(t, key: string, value) {
      t[key] = value;
      log.push(`${key}=${typeof value === "object" ? "gradient" : String(value)}`);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, log };
}

function drawing(name: string | null, opts: Partial<DrawOptions> = {}) {
  const { ctx, log } = recorder();
  drawBody(ctx, name === null ? null : body(name), { size: 96, ...opts });
  return log;
}

describe("what a body says", () => {
  it.each([
    ["kick", /^Deep, smooth, low, one hit, very short$/],
    ["hats", /^Bright, noisy, eight hits a bar, 8 seconds$/],
    ["pad", /held, 8 seconds$/],
    ["song vocal", /2:16 long$/],
  ])("%s", (name, want) => {
    expect(describeBody(body(name))).toMatch(want);
  });

  it("says silent", () => {
    expect(describeBody({ ...body("pad"), envelope: [0, 0, 0] })).toBe("Silent");
  });

  it("copes with a body that has nothing in it", () => {
    const empty: BodyData = { ...body("kick"), envelope: null, brightness: null, noise: null, pitch: null, low: null, high: null, onsets: null, strengths: null, gait: null };
    expect(traits(empty).silent).toBe(true);
    expect(() => drawBody(recorder().ctx, empty, { size: 24 })).not.toThrow();
  });
});

describe("the shape", () => {
  const shape = (name: string) => shapeOf(body(name), traits(body(name)), 180);

  it("stays inside its box", () => {
    for (const name of Object.keys(bodies)) {
      const s = shape(name);
      expect(Math.min(s.left, s.top), name).toBeGreaterThan(0.01);
      expect(Math.max(s.right, s.bottom), name).toBeLessThan(0.99);
    }
  });

  it("puts low sounds lower and squatter than high ones", () => {
    const kick = shape("kick");
    const hat = shape("hats");
    expect(kick.cy).toBeGreaterThan(hat.cy - 0.001);
    expect(kick.sx).toBeGreaterThan(1);
    expect(hat.sx).toBeLessThan(1);
  });

  it("makes two kicks closer kin than a kick and a pad", () => {
    const radii = (n: string) => Array.from(shape(n).rs);
    const apart = (a: string, b: string) => radii(a).reduce((s, r, i) => s + Math.abs(r - (radii(b)[i] ?? 0)), 0);
    expect(apart("kick", "kick 2")).toBeLessThan(apart("kick", "pad") / 2);
  });

  it("colours deep and bright differently in both themes", () => {
    for (const theme of ["light", "dark"] as const) {
      const [deep, bright] = [pigment(0, theme), pigment(1, theme)];
      expect(deep[2]).toBeGreaterThan(deep[0]);
      expect(bright[0]).toBeGreaterThan(bright[2]);
    }
  });
});

describe("drawBody", () => {
  it("is the same every time", () => {
    expect(drawing("drums")).toEqual(drawing("drums"));
    expect(drawing("drums")).not.toEqual(drawing("bass"));
  });

  it("stipples noise and not tone", () => {
    const arcs = (n: string) => drawing(n).filter((l) => l.startsWith("arc ")).length;
    expect(arcs("open hat")).toBeGreaterThan(200);
    expect(arcs("chords")).toBeLessThan(40);
  });

  it("draws every state", () => {
    const rest = drawing("pad");
    expect(drawing("pad", { muted: true })).not.toEqual(rest);
    expect(drawing("pad", { missing: true }).some((l) => l.startsWith("fillText ?"))).toBe(true);
    expect(drawing("pad", { playing: true, position: 0.5, level: 1 }).length).toBeGreaterThan(rest.length);
    expect(drawing("pad", { progress: 0.3 })).not.toEqual(drawing("pad", { progress: 0.8 }));
    expect(drawing(null).length).toBeGreaterThan(5);
    expect(drawing("pad", { size: 0 })).toEqual([]);
  });

  it("is quick at any size", () => {
    for (const size of [24, 96, 600]) {
      const t = performance.now();
      for (const name of Object.keys(bodies)) drawBody(recorder().ctx, body(name), { size });
      expect(performance.now() - t).toBeLessThan(4000);
    }
  });
});

describe("SoundBody", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("says what it is", () => {
    render(<SoundBody body={body("hats")} name="tick" muted />);
    expect(screen.getByRole("img", { name: /tick\. Bright, noisy, eight hits a bar.*muted/ })).toBeTruthy();
  });

  it("says when it isn't ready or isn't there", () => {
    const { rerender } = render(<SoundBody body={null} name="a" />);
    expect(screen.getByRole("img", { name: "a. Not listened to yet" })).toBeTruthy();
    rerender(<SoundBody body={null} name="a" progress={0.4} />);
    expect(screen.getByRole("img", { name: "a. Preparing, 40%" })).toBeTruthy();
    rerender(<SoundBody body={body("pad")} name="a" missing />);
    expect(screen.getByRole("img", { name: "a. File missing" })).toBeTruthy();
  });

  it("plays its best second after a moment's hover or focus, and stops on leaving", () => {
    const play = vi.fn();
    const end = vi.fn();
    render(<SoundBody body={body("song keys")} name="keys" onPreview={play} onPreviewEnd={end} />);
    const el = screen.getByRole("img");
    fireEvent.pointerEnter(el);
    fireEvent.pointerLeave(el);
    act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS * 2));
    expect(play).not.toHaveBeenCalled();
    expect(end).not.toHaveBeenCalled();
    fireEvent.focus(el);
    act(() => void vi.advanceTimersByTime(PREVIEW_DELAY_MS));
    expect(play).toHaveBeenCalledWith(body("song keys").bestMs);
    fireEvent.blur(el);
    expect(end).toHaveBeenCalledTimes(1);
  });

  it("is a button when it does something", () => {
    const click = vi.fn();
    render(<SoundBody body={body("kick")} name="kick" onClick={click} selected />);
    const el = screen.getByRole("button", { pressed: true });
    expect(el.tabIndex).toBe(0);
    fireEvent.keyDown(el, { key: "Enter" });
    fireEvent.keyDown(el, { key: " " });
    fireEvent.click(el);
    expect(click).toHaveBeenCalledTimes(3);
  });
});
