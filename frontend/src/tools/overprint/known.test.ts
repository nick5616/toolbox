import { describe, expect, it } from "vitest";
import type { SoundClip, SoundPlan } from "@/blocks/live-audio/types";
import { diffPlans, ears, firstPhrase, phrases, silences, snapStretch, usedSpans, type Facts } from "./known";
import { emptyBlock, type Study } from "./model";

const clip = (id: string, atSec: number, buffer = "a"): SoundClip => ({ id, buffer, atSec, sec: 4, inSec: 0, loopSec: 0, rate: 1, reverse: false, env: [], fadeIn: 0, fadeOut: 0 });
const plan = (clips: SoundClip[], gainDb = 0, tempoBpm = 120): SoundPlan => ({ version: 1, sampleRate: 48000, seconds: 40, tempoBpm, buffers: [], lanes: [{ id: "l", name: "l", side: "", gainDb, pan: 0, clips, inserts: [], duck: [] }], master: [], events: [], seed: 1, stems: false, mix: true, dry: false, chords: [] }) as unknown as SoundPlan;

describe("diffPlans", () => {
  it("is empty when only ids differ", () => expect(diffPlans(plan([clip("a", 0)]), plan([clip("z", 0)]))).toEqual([]));
  it("says where a clip moved from and to", () => expect(diffPlans(plan([clip("a", 0), clip("b", 8)]), plan([clip("a", 0), clip("b", 20)]))).toEqual([[8, 12], [20, 24]]));
  it("covers the lane when its level changes", () => expect(diffPlans(plan([clip("a", 4)]), plan([clip("a", 4)], -3))).toEqual([[4, 8]]));
  it("covers everything when the tempo changes", () => expect(diffPlans(plan([]), plan([], 0, 130))).toEqual([[0, 40]]));
});

describe("ears", () => {
  const f: Facts = { playing: true, sec: 10, feeding: false, making: "", progress: 0, spans: [[16, 20]], heard: false };
  it("is making while copies are stretched", () => expect(ears({ ...f, making: "old", progress: 0.4 })).toEqual({ state: "making", percent: 40 }));
  it("says rough when it is heard bent to tempo", () => expect(ears({ ...f, making: "rough" })).toEqual({ state: "rough", percent: 0 }));
  it("coming, then now, then behind or quiet", () => {
    expect(ears(f)).toEqual({ state: "coming", sec: 16 });
    expect(ears({ ...f, sec: 17 })).toEqual({ state: "now" });
    expect(ears({ ...f, sec: 30 })).toEqual({ state: "behind", sec: 16 });
    expect(ears({ ...f, sec: 30, heard: true })).toEqual({ state: "quiet" });
  });
  it("asks for a replay when stopped with an unheard change", () => expect(ears({ ...f, playing: false })).toEqual({ state: "replay", sec: 16 }));
  it("claims nothing when nothing sounds different", () => expect(ears({ ...f, spans: [] })).toEqual({ state: "quiet" }));
});

// eight bars of nothing, then sound
const energy = Array.from({ length: 96 }, (_, q) => (q < 32 ? 0 : 0.5));
const study = { id: "t", bars: 24, energy, sung: [] } as unknown as Study;

describe("sound", () => {
  it("finds the silent start", () => expect(silences(study)).toEqual([[0, 8]]));
  it("never starts a stretch in silence", () => {
    expect(snapStretch(study, 4, 8)).toEqual({ bar: 8, bars: 4, silent: false });
    expect(snapStretch(study, 0, 4).silent).toBe(true);
  });
  it("first chooses the first phrase with sound", () => expect(firstPhrase(study)).toEqual({ bar: 8, bars: 8 }));
  it("takes a voice's lines as phrases", () => expect(phrases({ ...study, sung: [[8, 9.5], [9.75, 12], [16, 20]] })).toEqual([{ bar: 8, bars: 4 }, { bar: 16, bars: 4 }]));
  it("says what a print reads of a song", () => expect(usedSpans([emptyBlock("a", "t", 0, 8, 16), emptyBlock("b", "t", 16, 4, 16)], 1, 24)).toEqual([[16, 24]]));
});
