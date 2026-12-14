import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/events", () => ({ on: () => () => undefined }));
vi.mock("@/tools", () => ({
  shellOverlays: [],
  toolViews: {
    paint: () => <div data-testid="paint-view">paint</div>,
    stems: () => <div data-testid="stems-view">stems</div>,
    picks: () => <div data-testid="picks-view">picks</div>,
  },
  popupViews: {},
}));
vi.mock("@/viz/RenderHost", () => ({ default: () => null }));
vi.mock("@/views/LibraryView", () => ({ LibraryView: () => <div>library stub</div> }));

import { useUI } from "@/state/ui";
import { DesktopShell } from "./DesktopShell";
import { Z } from "./layers";
import { useDesktop } from "./store";
import { descriptor, resetDesktop, setModules } from "./testing";

const frame = (id: string) => document.querySelector<HTMLElement>(`[data-window="${id}"]`);
const titleBarSlot = (id: string) => frame(id)?.querySelector('[data-testid="header-slot"]') ?? null;

beforeEach(() => {
  sessionStorage.clear();
  (document as { elementFromPoint?: unknown }).elementFromPoint = () => null;
  setModules([descriptor("paint", "Paint+"), descriptor("stems", "Stem Splitter"), descriptor("picks", "Picks")]);
  resetDesktop();
  useUI.setState({ view: "desktop", studioLease: null });
});

afterEach(() => cleanup());

describe("Studio mode is a window's full screen", () => {
  it("a normal window keeps its title bar and sits below the taskbar", () => {
    render(<DesktopShell />);
    act(() => void useDesktop.getState().open("paint"));
    const f = frame("paint")!;
    expect(screen.getByTestId("paint-view")).toBeTruthy();
    expect(f.dataset.mode).not.toBe("fullscreen");
    expect(titleBarSlot("paint")).not.toBeNull();
    expect(Number(f.style.zIndex)).toBeLessThan(Z.taskbar);
  });

  it("Paint+ in full screen hides its title bar and covers the taskbar", () => {
    render(<DesktopShell />);
    act(() => void useDesktop.getState().open("paint"));
    act(() => useDesktop.getState().setMode("paint", "fullscreen"));
    const f = frame("paint")!;
    expect(f.dataset.mode).toBe("fullscreen");
    expect(titleBarSlot("paint")).toBeNull();
    expect(screen.getByTestId("paint-view")).toBeTruthy();
    expect(Number(f.style.zIndex)).toBeGreaterThan(Z.taskbar);
  });

  it("a non-studio tool keeps its chrome while Paint+ is full screen", () => {
    render(<DesktopShell />);
    act(() => {
      void useDesktop.getState().open("stems");
      void useDesktop.getState().open("paint");
      useDesktop.getState().setMode("paint", "fullscreen");
    });
    expect(titleBarSlot("stems")).not.toBeNull();
    expect(frame("stems")!.dataset.mode).not.toBe("fullscreen");
  });

  it("leaseStudio makes Picks' window full screen and gives the previous mode back", () => {
    render(<DesktopShell />);
    act(() => void useDesktop.getState().open("picks"));
    const before = frame("picks")!.dataset.mode;
    expect(before).not.toBe("fullscreen");
    act(() => useUI.getState().leaseStudio("picks"));
    expect(frame("picks")!.dataset.mode).toBe("fullscreen");
    expect(titleBarSlot("picks")).toBeNull();
    act(() => useUI.getState().leaseStudio(null));
    expect(frame("picks")!.dataset.mode).toBe(before);
    expect(titleBarSlot("picks")).not.toBeNull();
  });
});
