import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAudioContext, FakeDocument, FakeMediaDevices, FakeMediaRecorder } from "../camera/fakeMedia";
import { createRecorder, pickMime, toMono48k } from "./recorder";
import { decodeWavHeader } from "./wav";

function setup(maxMs?: number, ctxRate = 44100) {
  const media = new FakeMediaDevices();
  const doc = new FakeDocument();
  const contexts: FakeAudioContext[] = [];
  FakeMediaRecorder.instances = [];
  FakeMediaRecorder.supported = ["audio/webm;codecs=opus", "audio/webm"];
  const rec = createRecorder({
    media: media.asMediaDevices(),
    maxMs,
    doc: doc.asDocument(),
    MediaRecorderCtor: FakeMediaRecorder.asCtor(),
    createContext: () => {
      const c = new FakeAudioContext(ctxRate, 0.5, 2);
      contexts.push(c);
      return c.asContext();
    },
  });
  return { media, doc, rec, contexts };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("recorder", () => {
  it("asks for raw audio and prefers webm/opus", async () => {
    const { rec, media } = setup();
    await rec.start();
    expect(media.calls[0]).toEqual({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    expect(FakeMediaRecorder.instances[0]?.mimeType).toBe("audio/webm;codecs=opus");
    expect(rec.live).toBe(true);
    rec.cancel();
  });

  it("falls back to what isTypeSupported offers", () => {
    expect(pickMime({ isTypeSupported: (t: string) => t === "audio/mp4" })).toBe("audio/mp4");
    expect(pickMime({ isTypeSupported: () => false })).toBe("");
  });

  it("stop() returns a mono 48 kHz s16le WAV and releases the microphone", async () => {
    const { rec, media, contexts } = setup();
    await rec.start();
    const wav = await rec.stop();
    const h = decodeWavHeader(wav);
    expect(h.sampleRate).toBe(48000);
    expect(h.channels).toBe(1);
    expect(h.bitsPerSample).toBe(16);
    expect(h.frames).toBe(24000); // 0.5 s
    expect(rec.live).toBe(false);
    expect(media.liveTracks()).toBe(0);
    await vi.advanceTimersByTimeAsync(0);
    expect(contexts.every((c) => c.closed)).toBe(true);
  });

  it("the meter reads the analyser while live and 0 otherwise", async () => {
    const { rec } = setup();
    expect(rec.level()).toBe(0);
    await rec.start();
    const lv = rec.level();
    expect(lv).toBeGreaterThan(0);
    expect(lv).toBeLessThanOrEqual(1);
    rec.cancel();
    expect(rec.level()).toBe(0);
  });

  it("cancel() stops every track and discards the recording", async () => {
    const { rec, media } = setup();
    await rec.start();
    rec.cancel();
    expect(rec.live).toBe(false);
    expect(media.liveTracks()).toBe(0);
    await expect(rec.stop()).rejects.toMatchObject({ code: "failed" });
  });

  it("stops by itself after 60 s and keeps what it heard for stop()", async () => {
    const { rec, media } = setup();
    const reasons: string[] = [];
    rec.onAutoStop((r) => reasons.push(r));
    await rec.start();
    await vi.advanceTimersByTimeAsync(59_999);
    expect(rec.live).toBe(true);
    await vi.advanceTimersByTimeAsync(2);
    expect(rec.live).toBe(false);
    expect(media.liveTracks()).toBe(0);
    expect(reasons).toEqual(["max"]);
    const h = decodeWavHeader(await rec.stop());
    expect(h.frames).toBeGreaterThan(0);
  });

  it("lets go of the microphone when the window is hidden", async () => {
    const { rec, media, doc } = setup();
    const reasons: string[] = [];
    rec.onAutoStop((r) => reasons.push(r));
    await rec.start();
    doc.setVisibility("hidden");
    expect(rec.live).toBe(false);
    expect(media.liveTracks()).toBe(0);
    expect(reasons).toEqual(["hidden"]);
    expect(doc.listeners()).toBe(0);
    expect((await rec.stop()).length).toBeGreaterThan(44);
  });

  it.each([
    ["NotAllowedError", "denied"],
    ["NotFoundError", "notFound"],
    ["NotReadableError", "inUse"],
    ["TypeError", "failed"],
  ])("maps %s to %s", async (name, code) => {
    const { rec, media } = setup();
    media.failNext(name);
    await expect(rec.start()).rejects.toMatchObject({ code });
    expect(rec.live).toBe(false);
    expect(media.liveTracks()).toBe(0);
  });

  it("can't start twice", async () => {
    const { rec } = setup();
    await rec.start();
    await expect(rec.start()).rejects.toMatchObject({ code: "failed" });
    rec.cancel();
  });

  it("can record again after a stop", async () => {
    const { rec, media } = setup();
    await rec.start();
    await rec.stop();
    await rec.start();
    expect(media.streams).toHaveLength(2);
    rec.cancel();
    expect(media.liveTracks()).toBe(0);
  });

  it("fails cleanly without MediaRecorder", async () => {
    const media = new FakeMediaDevices();
    const rec = createRecorder({ media: media.asMediaDevices(), MediaRecorderCtor: undefined, doc: new FakeDocument().asDocument() });
    // jsdom has no MediaRecorder either.
    if (typeof MediaRecorder === "undefined") await expect(rec.start()).rejects.toMatchObject({ code: "failed" });
    expect(media.calls).toHaveLength(0);
  });
});

describe("toMono48k", () => {
  const mk = (rate: number, chans: number[][]) => ({
    sampleRate: rate,
    numberOfChannels: chans.length,
    length: chans[0]?.length ?? 0,
    getChannelData: (c: number) => Float32Array.from(chans[c] ?? []),
  });
  it("averages channels and keeps 48 kHz as is", () => {
    expect(Array.from(toMono48k(mk(48000, [[1, 0], [0, 0]])))).toEqual([0.5, 0]);
  });
  it("resamples to 48 kHz by length", () => {
    const out = toMono48k(mk(24000, [[0, 1, 0, 1]]));
    expect(out.length).toBe(8);
    expect(out[0]).toBe(0);
    expect(out[1]).toBeCloseTo(0.5);
    expect(out[2]).toBeCloseTo(1);
  });
});
