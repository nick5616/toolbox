import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CameraError } from "../types";
import { coverRect, createCamera } from "./camera";
import { FakeCanvas, FakeDocument, FakeMediaDevices, FakeVideo } from "./fakeMedia";

function setup(idleMs?: number) {
  const media = new FakeMediaDevices();
  const doc = new FakeDocument();
  const canvases: FakeCanvas[] = [];
  const videos: FakeVideo[] = [];
  const cam = createCamera({
    media: media.asMediaDevices(),
    idleMs,
    doc: doc.asDocument(),
    createCanvas: (w, h) => {
      const c = new FakeCanvas(w, h);
      canvases.push(c);
      return c.asCanvas();
    },
    createVideo: () => {
      const v = new FakeVideo(1280, 720);
      videos.push(v);
      return v.asVideo();
    },
  });
  return { media, doc, cam, canvases, videos };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("camera", () => {
  it("lists only cameras", async () => {
    const { cam } = setup();
    expect((await cam.devices()).map((d) => d.deviceId)).toEqual(["cam-1", "cam-2"]);
  });

  it("starts with ideal sizes and the chosen device, and the badge follows live", async () => {
    const { cam, media } = setup();
    expect(cam.live).toBe(false);
    await cam.start("cam-2", 640, 480);
    expect(cam.live).toBe(true);
    expect(media.calls).toEqual([{ video: { deviceId: { exact: "cam-2" }, width: { ideal: 640 }, height: { ideal: 480 } } }]);
    cam.stop();
    expect(cam.live).toBe(false);
  });

  it("omits the device when none is chosen", async () => {
    const { cam, media } = setup();
    await cam.start("", 320, 240);
    expect(media.calls[0]).toEqual({ video: { width: { ideal: 320 }, height: { ideal: 240 } } });
  });

  it("falls back to {video: true} on OverconstrainedError", async () => {
    const { cam, media } = setup();
    media.failNext("OverconstrainedError");
    await cam.start("gone", 640, 480);
    expect(media.calls).toHaveLength(2);
    expect(media.calls[1]).toEqual({ video: true });
    expect(cam.live).toBe(true);
  });

  it.each([
    ["NotAllowedError", "denied"],
    ["NotFoundError", "notFound"],
    ["NotReadableError", "inUse"],
    ["AbortError", "failed"],
  ])("maps %s to %s", async (name, code) => {
    const { cam, media } = setup();
    media.failNext(name);
    await expect(cam.start("", 640, 480)).rejects.toMatchObject({ name: "CameraError", code });
    expect(cam.live).toBe(false);
    expect(media.liveTracks()).toBe(0);
  });

  it("maps an OverconstrainedError whose fallback finds no camera to notFound", async () => {
    const { cam, media } = setup();
    media.failNext("OverconstrainedError", "NotFoundError");
    await expect(cam.start("x", 640, 480)).rejects.toMatchObject({ code: "notFound" });
  });

  it("captures a cover-fitted JPEG at the requested size", async () => {
    const { cam, canvases } = setup();
    await cam.start("", 640, 480);
    const blob = await cam.capture(480, 480, false);
    expect(blob.type).toBe("image/jpeg");
    const c = canvases[0];
    expect(c?.width).toBe(480);
    expect(c?.height).toBe(480);
    expect(c?.lastEncode).toEqual({ type: "image/jpeg", quality: 0.92 });
    // 16:9 into a square: scaled to the height, cropped left and right.
    const d = c?.drawn[0];
    expect(d?.dh).toBeCloseTo(480);
    expect(d?.dw).toBeCloseTo((480 * 16) / 9);
    expect(d?.dx).toBeCloseTo((480 - (480 * 16) / 9) / 2);
    expect(d?.dy).toBeCloseTo(0);
    expect(d?.scaleX).toBe(1);
  });

  it("mirrors when asked", async () => {
    const { cam, canvases } = setup();
    await cam.start("", 640, 480);
    await cam.capture(320, 240, true);
    expect(canvases[0]?.drawn[0]?.scaleX).toBe(-1);
  });

  it("refuses to capture when it's off", async () => {
    const { cam } = setup();
    await expect(cam.capture(10, 10, false)).rejects.toBeInstanceOf(CameraError);
  });

  it("stop() stops every track and is idempotent", async () => {
    const { cam, media } = setup();
    await cam.start("", 640, 480);
    expect(media.liveTracks()).toBe(1);
    cam.stop();
    cam.stop();
    expect(media.liveTracks()).toBe(0);
    expect(media.streams[0]?.tracks[0]?.stopCount).toBe(1);
  });

  it("starting again stops the previous stream first", async () => {
    const { cam, media } = setup();
    await cam.start("", 640, 480);
    await cam.start("cam-2", 640, 480);
    expect(media.liveTracks()).toBe(1);
  });

  it("stops when the document becomes hidden, and says why", async () => {
    const { cam, media, doc } = setup();
    const reasons: string[] = [];
    cam.onStopped((r) => reasons.push(r));
    await cam.start("", 640, 480);
    doc.setVisibility("hidden");
    expect(cam.live).toBe(false);
    expect(media.liveTracks()).toBe(0);
    expect(reasons).toEqual(["hidden"]);
    expect(doc.listeners()).toBe(0);
  });

  it("stops after 5 idle minutes by default, and a capture restarts the clock", async () => {
    const { cam, media } = setup();
    const reasons: string[] = [];
    cam.onStopped((r) => reasons.push(r));
    await cam.start("", 640, 480);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    await cam.capture(100, 100, false);
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(cam.live).toBe(true);
    await vi.advanceTimersByTimeAsync(60_001);
    expect(cam.live).toBe(false);
    expect(media.liveTracks()).toBe(0);
    expect(reasons).toEqual(["idle"]);
  });

  it("honours a custom idle time", async () => {
    const { cam } = setup(1000);
    await cam.start("", 640, 480);
    await vi.advanceTimersByTimeAsync(1001);
    expect(cam.live).toBe(false);
  });

  it("drops a stream that arrives after stop()", async () => {
    const { cam, media } = setup();
    const p = cam.start("", 640, 480);
    cam.stop();
    await expect(p).rejects.toBeInstanceOf(CameraError);
    expect(cam.live).toBe(false);
    expect(media.liveTracks()).toBe(0);
  });

  it("stops when the device is unplugged", async () => {
    const { cam, media } = setup();
    const reasons: string[] = [];
    cam.onStopped((r) => reasons.push(r));
    await cam.start("", 640, 480);
    media.streams[0]?.tracks[0]?.end();
    expect(cam.live).toBe(false);
    expect(reasons).toEqual(["ended"]);
  });

  it("reports an environment without getUserMedia as failed", async () => {
    const cam = createCamera({ media: {} as MediaDevices, doc: new FakeDocument().asDocument() });
    await expect(cam.start("", 1, 1)).rejects.toMatchObject({ code: "failed" });
  });
});

describe("coverRect", () => {
  it("covers and centres", () => {
    expect(coverRect(1280, 720, 100, 100)).toEqual({ dx: -(100 * 16) / 9 / 2 + 50, dy: 0, dw: (100 * 16) / 9, dh: 100 });
    expect(coverRect(720, 1280, 100, 100).dw).toBe(100);
    const same = coverRect(200, 100, 200, 100);
    expect(same).toEqual({ dx: 0, dy: 0, dw: 200, dh: 100 });
  });
});
