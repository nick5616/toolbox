import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeDocument, FakeMediaDevices, FakeMediaRecorder } from "@/flipbook/camera/fakeMedia";
import { MAX_MEMO_MS, VoiceError, blobToBase64, createVoiceRecorder, pickMemoMime } from "./recorder";

function make(over: Partial<Parameters<typeof createVoiceRecorder>[0]> = {}) {
  const media = new FakeMediaDevices();
  const doc = new FakeDocument();
  FakeMediaRecorder.instances = [];
  FakeMediaRecorder.supported = ["audio/webm;codecs=opus", "audio/webm"];
  const rec = createVoiceRecorder({ media: media.asMediaDevices(), MediaRecorderCtor: FakeMediaRecorder.asCtor(), doc: doc.asDocument(), ...over });
  return { media, doc, rec };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("voice memo recorder", () => {
  it("is off until start, and every track is stopped after stop", async () => {
    const { media, rec } = make();
    expect(media.calls).toHaveLength(0);
    expect(rec.live).toBe(false);
    await rec.start();
    expect(rec.live).toBe(true);
    expect(media.calls).toEqual([{ audio: true }]);
    expect(media.liveTracks()).toBe(1);
    const clip = await rec.stop();
    expect(media.liveTracks()).toBe(0);
    expect(rec.live).toBe(false);
    expect(clip.ext).toBe(".webm");
    expect(clip.blob.size).toBeGreaterThan(0);
  });

  it("prefers m4a when the webview can record it", () => {
    FakeMediaRecorder.supported = ["audio/mp4", "audio/webm"];
    expect(pickMemoMime(FakeMediaRecorder.asCtor())).toEqual({ mime: "audio/mp4", ext: ".m4a" });
    FakeMediaRecorder.supported = [];
    expect(pickMemoMime(FakeMediaRecorder.asCtor()).ext).toBe(".webm");
  });

  it("lets go of the microphone after five minutes but keeps the audio for Save", async () => {
    const { media, rec } = make();
    const reasons: string[] = [];
    rec.onAutoStop((r) => reasons.push(r));
    await rec.start();
    vi.advanceTimersByTime(MAX_MEMO_MS - 1);
    expect(rec.live).toBe(true);
    vi.advanceTimersByTime(2);
    expect(reasons).toEqual(["max"]);
    expect(media.liveTracks()).toBe(0);
    const clip = await rec.stop();
    expect(clip.blob.size).toBeGreaterThan(0);
  });

  it("stops when the document becomes hidden, and refuses to keep listening if started hidden", async () => {
    const { media, doc, rec } = make();
    const reasons: string[] = [];
    rec.onAutoStop((r) => reasons.push(r));
    await rec.start();
    doc.setVisibility("hidden");
    expect(reasons).toEqual(["hidden"]);
    expect(media.liveTracks()).toBe(0);
    expect(doc.listeners()).toBe(0);
    await rec.stop();

    await rec.start();
    expect(reasons).toEqual(["hidden", "hidden"]);
    expect(media.liveTracks()).toBe(0);
  });

  it("halt() (minimised, asleep, covered) releases the microphone at once", async () => {
    const { media, rec } = make();
    const reasons: string[] = [];
    rec.onAutoStop((r) => reasons.push(r));
    await rec.start();
    rec.halt("halt");
    expect(reasons).toEqual(["halt"]);
    expect(media.liveTracks()).toBe(0);
    rec.halt("halt");
    expect(reasons).toHaveLength(1);
  });

  it("releases when the device is unplugged", async () => {
    const { media, rec } = make();
    const reasons: string[] = [];
    rec.onAutoStop((r) => reasons.push(r));
    await rec.start();
    media.streams[0]?.tracks[0]?.end();
    expect(reasons).toEqual(["ended"]);
    expect(rec.live).toBe(false);
  });

  it("cancel throws everything away and stops the microphone", async () => {
    const { media, rec } = make();
    await rec.start();
    rec.cancel();
    expect(media.liveTracks()).toBe(0);
    expect(rec.live).toBe(false);
    await expect(rec.stop()).rejects.toBeInstanceOf(VoiceError);
  });

  it("maps a refused microphone and never leaves a stream open", async () => {
    const { media, rec } = make();
    media.failNext("NotAllowedError");
    await expect(rec.start()).rejects.toMatchObject({ code: "denied" });
    media.failNext("NotFoundError");
    await expect(rec.start()).rejects.toMatchObject({ code: "notFound" });
    expect(media.liveTracks()).toBe(0);
  });

  it("can't start twice", async () => {
    const { rec } = make();
    await rec.start();
    await expect(rec.start()).rejects.toBeInstanceOf(VoiceError);
    rec.cancel();
  });

  it("encodes a blob as base64", async () => {
    vi.useRealTimers();
    expect(await blobToBase64(new Blob([new Uint8Array([1, 2, 3, 250])]))).toBe(btoa(String.fromCharCode(1, 2, 3, 250)));
  });
});
