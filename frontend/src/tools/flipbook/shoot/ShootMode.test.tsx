import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const savePhoto = vi.hoisted(() => vi.fn());
const openPrivacy = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    FlipbookService: {
      SavePhoto: (id: string, url: string) => savePhoto(id, url),
      PhotoURL: vi.fn().mockResolvedValue("/media/t/p.jpg"),
      OpenPrivacySettings: (k: string) => openPrivacy(k),
    },
  };
});

import { setEngine } from "../sound/engine";
import { setFlipDoc, useLocalFlipDoc } from "../sound/docAccess";
import { fakeCamera, fakeInterval, fakeMediaDevices, makeDoc, type FakeMedia } from "../sound/testing";
import { fakeWindow, routeKeys } from "../windowKit";
import { useDeviceLive } from "./liveStore";
import { ShootMode, readShootPrefs } from "./ShootMode";

let media: FakeMedia;
let restore: () => void;
let cameras: ReturnType<typeof fakeCamera>[];

function setVisibility(v: "hidden" | "visible") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => v });
  document.dispatchEvent(new Event("visibilitychange"));
}

async function flush() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

beforeEach(() => {
  media = fakeMediaDevices();
  cameras = [];
  savePhoto.mockReset().mockResolvedValue("photo001");
  openPrivacy.mockReset().mockResolvedValue(undefined);
  restore = setEngine({
    supports: () => true,
    createCamera: () => {
      const c = fakeCamera(media);
      cameras.push(c);
      return c;
    },
    startInterval: fakeInterval,
  });
  setFlipDoc(makeDoc(4), 1);
});

afterEach(() => {
  cleanup();
  restore();
  vi.useRealTimers();
  setVisibility("visible");
  useDeviceLive.setState({ camera: false, mic: false });
});

describe("Shoot mode in a desktop window (Phase 28 §0.4)", () => {
  it("minimising the window stops every track and the badge", async () => {
    const { handle, wrapper } = fakeWindow();
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />, { wrapper });
    await screen.findByText("Camera on");
    expect(media.liveTracks).toBe(1);
    act(() => handle.update({ minimized: true, visible: false }));
    expect(media.liveTracks).toBe(0);
    expect(screen.queryByText("Camera on")).toBeNull();
    expect(useDeviceLive.getState().camera).toBe(false);
  });

  it("a window covered by a full-screen one (visible false, not minimised) stops the camera", async () => {
    const { handle, wrapper } = fakeWindow();
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />, { wrapper });
    await screen.findByText("Camera on");
    act(() => handle.update({ visible: false }));
    expect(media.liveTracks).toBe(0);
    expect(useDeviceLive.getState().camera).toBe(false);
  });

  it("falling asleep (the tree unmounts) and closing both stop every track", async () => {
    const { wrapper } = fakeWindow();
    const { unmount } = render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />, { wrapper });
    await screen.findByText("Camera on");
    unmount();
    expect(media.liveTracks).toBe(0);
    expect(useDeviceLive.getState().camera).toBe(false);
  });

  it("Escape reaches Shoot mode only while its window is the focused one", async () => {
    const { wrapper } = fakeWindow();
    const off = routeKeys("other");
    try {
      const onExit = vi.fn();
      render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={onExit} />, { wrapper });
      await screen.findByText("Camera on");
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onExit).not.toHaveBeenCalled();
      expect(media.liveTracks).toBe(1);
      routeKeys("w1");
      fireEvent.keyDown(window, { key: "Escape" });
      expect(onExit).toHaveBeenCalledTimes(1);
      expect(media.liveTracks).toBe(0);
    } finally {
      off();
    }
  });
});

describe("Shoot mode", () => {
  it("shows the red Camera on badge while live and stops every track on unmount", async () => {
    const { unmount } = render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />);
    expect(await screen.findByText("Camera on")).toBeTruthy();
    expect(useDeviceLive.getState().camera).toBe(true);
    expect(media.liveTracks).toBe(1);
    unmount();
    expect(media.liveTracks).toBe(0);
    expect(useDeviceLive.getState().camera).toBe(false);
  });

  it("the badge follows the camera's own live flag", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />);
    await flush();
    expect(screen.getByText("Camera on")).toBeTruthy();
    cameras[0]?.stop(); // the engine stops itself
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(screen.queryByText("Camera on")).toBeNull();
    expect(screen.getByText("Camera paused — click to resume")).toBeTruthy();
  });

  it.each([
    ["NotAllowedError", "denied", "Toolbox isn't allowed to use the camera."],
    ["NotFoundError", "notFound", "No camera found"],
    ["NotReadableError", "inUse", "The camera is being used by another app."],
  ])("%s shows the %s panel", async (name, code, title) => {
    media.failWith(name);
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />);
    const panel = await screen.findByTestId("camera-error");
    expect(panel.getAttribute("data-code")).toBe(code);
    expect(panel.textContent).toContain(title);
    expect(screen.queryByText("Camera on")).toBeNull();
    expect(Boolean(screen.queryByRole("button", { name: /Open camera settings/ }))).toBe(code === "denied");
    expect(screen.getByRole("button", { name: /Try again/ })).toBeTruthy();
  });

  it("denied offers the OS settings and Try again recovers", async () => {
    media.failWith("NotAllowedError");
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: /Open camera settings/ }));
    expect(openPrivacy).toHaveBeenCalledWith("camera");
    media.failWith(null);
    fireEvent.click(screen.getByRole("button", { name: /Try again/ }));
    expect(await screen.findByText("Camera on")).toBeTruthy();
    expect(screen.queryByTestId("camera-error")).toBeNull();
  });

  it("a failed start shows the browser's message", async () => {
    media.failWith("AbortError", "Something odd happened");
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />);
    expect((await screen.findByTestId("camera-error")).textContent).toContain("Something odd happened");
  });

  it("leaving Shoot mode stops the camera and saves the options once", async () => {
    const onExit = vi.fn();
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={onExit} />);
    await screen.findByText("Camera on");
    fireEvent.click(screen.getByRole("button", { name: "Mirror" }));
    fireEvent.click(screen.getByRole("button", { name: "Back to the Desk" }));
    expect(media.liveTracks).toBe(0);
    expect(onExit).toHaveBeenCalledTimes(1);
    const edits = useLocalFlipDoc.getState().edits;
    expect(edits).toEqual([{ label: "Shoot settings" }]);
    expect(readShootPrefs(JSON.parse(useLocalFlipDoc.getState().doc?.view ?? "{}")).mirror).toBe(true);
  });

  it("Escape leaves", async () => {
    const onExit = vi.fn();
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={onExit} />);
    await screen.findByText("Camera on");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onExit).toHaveBeenCalled();
    expect(media.liveTracks).toBe(0);
  });

  it("a hidden window stops the camera and click resumes it", async () => {
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />);
    await screen.findByText("Camera on");
    act(() => setVisibility("hidden"));
    expect(media.liveTracks).toBe(0);
    expect(screen.queryByText("Camera on")).toBeNull();
    setVisibility("visible");
    fireEvent.click(screen.getByText("Camera paused — click to resume"));
    expect(await screen.findByText("Camera on")).toBeTruthy();
    expect(media.liveTracks).toBe(1);
  });

  it("five minutes without a capture pauses the camera", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />);
    await flush();
    expect(media.liveTracks).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * 60_000);
    });
    expect(media.liveTracks).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });
    expect(media.liveTracks).toBe(0);
    expect(screen.getByText("Camera paused — click to resume")).toBeTruthy();
  });

  it("Enter captures at the flipbook's size, saves the photo and announces the frame", async () => {
    const onCapture = vi.fn();
    render(<ShootMode projectId="p1" onCapture={onCapture} onExit={vi.fn()} />);
    await screen.findByText("Camera on");
    fireEvent.keyDown(document.body, { key: "Enter" });
    await waitFor(() => expect(onCapture).toHaveBeenCalledWith("photo001"));
    expect(cameras[0]?.captures).toEqual([{ w: 640, h: 480, mirror: false }]);
    expect(savePhoto.mock.calls[0]?.[0]).toBe("p1");
    expect(String(savePhoto.mock.calls[0]?.[1])).toMatch(/^data:/);
    expect(screen.getByTestId("shoot-announce").textContent).toBe("Frame 3 captured");
  });

  it("capture is disabled with the reason at 999 frames", async () => {
    setFlipDoc(makeDoc(999), 998);
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />);
    await screen.findByText("Camera on");
    const btn = screen.getByRole("button", { name: /Capture/ });
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(btn.getAttribute("data-tip")).toContain("999 frames");
  });

  it("the interval timer counts down, shoots on schedule and Stop ends it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
    const onCapture = vi.fn();
    render(<ShootMode projectId="p1" onCapture={onCapture} onExit={vi.fn()} />);
    await flush();
    fireEvent.click(screen.getByRole("button", { name: "Take a picture every few seconds" }));
    const every = screen.getByLabelText("Every (seconds)");
    fireEvent.change(every, { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: /^Start/ }));
    expect(screen.getByTestId("interval-ring")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(screen.getByTestId("interval-ring").getAttribute("aria-label")).toBe("Next shot in 2 seconds");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1600);
    });
    expect(cameras[0]?.captures.length).toBe(1);
    expect(onCapture).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /^Stop / }));
    expect(screen.queryByTestId("interval-ring")).toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(cameras[0]?.captures.length).toBe(1);
  });

  it("says so when the web view can't use a camera", async () => {
    restore();
    restore = setEngine({ supports: () => false });
    render(<ShootMode projectId="p1" onCapture={vi.fn()} onExit={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toContain("can't use a camera");
    expect(media.tracks.length).toBe(0);
  });
});
