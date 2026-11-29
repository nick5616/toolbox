import { describe, expect, it } from "vitest";
import type { FlipSound } from "@/flipbook/types";
import { clampGain, cueSpans, moveCue, mutedLanes, newId, nudgeCue, placeCue, removeCue, removeSound, setCueGain, setLaneMuted, setSoundOff, soundOff } from "./lanes";
import { makeDoc } from "./testing";

const snd = (id: string, durationMs: number): FlipSound => ({ id, name: id, kind: "imported", durationMs });

function docWith(...sounds: FlipSound[]) {
  return makeDoc(6, { sounds });
}

describe("lanes", () => {
  it("makes 8-character ids like Go's NewID", () => {
    for (let i = 0; i < 20; i++) expect(newId()).toMatch(/^[a-z0-9]{8}$/);
  });

  it("places a cue and adds the sound in one step", () => {
    const d = makeDoc(4);
    const s = snd("sound001", 500);
    const r = placeCue(d, { lane: 1, frameId: "frame002", soundId: "sound001", sound: s });
    expect(r?.doc.sounds).toEqual([s]);
    expect(r?.doc.cues).toHaveLength(1);
    expect(r?.doc.cues[0]).toMatchObject({ lane: 1, frame: "frame002", sound: "sound001", gain: 0 });
  });

  it("refuses unknown lanes, frames and sounds", () => {
    const d = docWith(snd("sound001", 500));
    expect(placeCue(d, { lane: 4, frameId: "frame000", soundId: "sound001" })).toBeNull();
    expect(placeCue(d, { lane: 0, frameId: "nope", soundId: "sound001" })).toBeNull();
    expect(placeCue(d, { lane: 0, frameId: "frame000", soundId: "ghost" })).toBeNull();
  });

  it("is monophonic: a second cue at the same lane and frame replaces the first", () => {
    let d = docWith(snd("sound001", 500), snd("sound002", 500));
    d = placeCue(d, { lane: 0, frameId: "frame001", soundId: "sound001" })?.doc ?? d;
    d = placeCue(d, { lane: 0, frameId: "frame001", soundId: "sound002" })?.doc ?? d;
    expect(d.cues.filter((c) => c.lane === 0 && c.frame === "frame001").map((c) => c.sound)).toEqual(["sound002"]);
    // another lane at the same frame is fine
    d = placeCue(d, { lane: 1, frameId: "frame001", soundId: "sound001" })?.doc ?? d;
    expect(d.cues).toHaveLength(2);
  });

  it("a cue plays to its end or until the next cue on its lane", () => {
    // 8 fps, hold 1: a frame is 125 ms. A 1000 ms sound would fill 8 frames.
    let d = docWith(snd("long", 1000), snd("short", 100));
    d = placeCue(d, { lane: 0, frameId: "frame000", soundId: "long" })?.doc ?? d;
    d = placeCue(d, { lane: 0, frameId: "frame003", soundId: "short" })?.doc ?? d;
    d = placeCue(d, { lane: 1, frameId: "frame004", soundId: "long" })?.doc ?? d;
    const spans = cueSpans(d);
    const a = spans.find((s) => s.cue.frame === "frame000");
    const b = spans.find((s) => s.cue.frame === "frame003");
    const c = spans.find((s) => s.cue.lane === 1);
    expect(a).toMatchObject({ start: 0, span: 3, cutOff: true });
    expect(b).toMatchObject({ start: 3, span: 1, cutOff: false });
    expect(c).toMatchObject({ start: 4, span: 2, cutOff: false }); // runs to the end of a 6-frame reel
  });

  it("holds stretch a cue's span", () => {
    let d = docWith(snd("s", 400));
    d = { ...d, frames: d.frames.map((f, i) => (i === 0 ? { ...f, hold: 4 } : f)) };
    d = placeCue(d, { lane: 0, frameId: "frame000", soundId: "s" })?.doc ?? d;
    expect(cueSpans(d)[0]).toMatchObject({ start: 0, span: 1 }); // frame 0 lasts 500 ms
  });

  it("moves a cue, replacing whatever sits at the target", () => {
    let d = docWith(snd("a", 100), snd("b", 100));
    const first = placeCue(d, { lane: 0, frameId: "frame000", soundId: "a" });
    d = first?.doc ?? d;
    d = placeCue(d, { lane: 2, frameId: "frame004", soundId: "b" })?.doc ?? d;
    const moved = moveCue(d, first?.cue.id ?? "", 2, "frame004");
    expect(moved?.cues).toHaveLength(1);
    expect(moved?.cues[0]).toMatchObject({ lane: 2, frame: "frame004", sound: "a" });
  });

  it("nudges by a frame and stops at the ends", () => {
    let d = docWith(snd("a", 100));
    const r = placeCue(d, { lane: 0, frameId: "frame000", soundId: "a" });
    d = r?.doc ?? d;
    const id = r?.cue.id ?? "";
    expect(nudgeCue(d, id, -1)).toBeNull();
    expect(nudgeCue(d, id, 1)?.cues[0]?.frame).toBe("frame001");
  });

  it("clamps gain and edits it", () => {
    expect(clampGain(40)).toBe(12);
    expect(clampGain(-99)).toBe(-24);
    let d = docWith(snd("a", 100));
    const r = placeCue(d, { lane: 0, frameId: "frame000", soundId: "a", gain: 99 });
    d = r?.doc ?? d;
    expect(d.cues[0]?.gain).toBe(12);
    expect(setCueGain(d, r?.cue.id ?? "", -6).cues[0]?.gain).toBe(-6);
  });

  it("removes cues, and a sound takes its cues with it", () => {
    let d = docWith(snd("a", 100), snd("b", 100));
    const r = placeCue(d, { lane: 0, frameId: "frame000", soundId: "a" });
    d = r?.doc ?? d;
    d = placeCue(d, { lane: 1, frameId: "frame000", soundId: "b" })?.doc ?? d;
    expect(removeCue(d, r?.cue.id ?? "").cues).toHaveLength(1);
    const gone = removeSound(d, "a");
    expect(gone.sounds.map((s) => s.id)).toEqual(["b"]);
    expect(gone.cues.map((c) => c.sound)).toEqual(["b"]);
  });

  it("keeps lane mutes and the master switch in the view and leaves other keys alone", () => {
    let d = { ...makeDoc(2), view: JSON.stringify({ layout: "stacked" }) };
    expect(mutedLanes(d)).toEqual([false, false, false, false]);
    d = setLaneMuted(d, 2, true);
    d = setSoundOff(d, true);
    expect(mutedLanes(d)).toEqual([false, false, true, false]);
    expect(soundOff(d)).toBe(true);
    expect(JSON.parse(d.view).layout).toBe("stacked");
  });
});
