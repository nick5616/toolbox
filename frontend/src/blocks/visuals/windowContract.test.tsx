/**
 * Phase 28 W4a: the editor/visuals blocks follow the window contract.
 * Keys reach only the focused window; a window nobody can see doesn't draw.
 */
import { act, cleanup, fireEvent, render, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppWindowContext, MutableWindowHandle, setDesktopMounted, setKeyTarget } from "@/desktop/window/context";
import { ContextMenu } from "@/editor/timeline/ContextMenu";
import { useUndoKeys } from "./designer/useShowHistory";
import { useDrawTime } from "./useDrawTime";

function handle(id: string, over: Partial<ConstructorParameters<typeof MutableWindowHandle>[0]> = {}): MutableWindowHandle {
  return new MutableWindowHandle({
    id,
    app: "visualizer",
    focused: true,
    visible: true,
    resizing: false,
    mode: "normal",
    minimized: false,
    size: { w: 900, h: 540 },
    root: null,
    ...over,
  });
}

const inWindow = (h: MutableWindowHandle) => ({ children }: { children: ReactNode }) => <AppWindowContext.Provider value={h}>{children}</AppWindowContext.Provider>;

beforeEach(() => setDesktopMounted(true));
afterEach(() => {
  cleanup();
  setDesktopMounted(false);
  setKeyTarget(null);
});

describe("keys reach only the focused window", () => {
  it("undo keys fire for the focused window and not for another", () => {
    const undo = vi.fn();
    const redo = vi.fn();
    renderHook(() => useUndoKeys({ undo, redo }), { wrapper: inWindow(handle("w1")) });
    setKeyTarget("w2");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(undo).not.toHaveBeenCalled();
    setKeyTarget("w1");
    fireEvent.keyDown(window, { key: "z", ctrlKey: true });
    expect(undo).toHaveBeenCalledTimes(1);
  });

  it("the timeline context menu closes on Escape only in its focused window", () => {
    const onClose = vi.fn();
    render(<ContextMenu x={10} y={10} items={[]} onClose={onClose} />, { wrapper: inWindow(handle("w1")) });
    setKeyTarget("w2");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    setKeyTarget("w1");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("a window nobody can see doesn't draw", () => {
  it("useDrawTime holds the last drawn time while hidden and follows again when shown", () => {
    const h = handle("w1");
    const { result, rerender } = renderHook(({ t }) => useDrawTime(t), { wrapper: inWindow(h), initialProps: { t: 100 } });
    expect(result.current).toBe(100);
    act(() => h.update({ visible: false }));
    rerender({ t: 500 });
    expect(result.current).toBe(100);
    rerender({ t: 900 });
    expect(result.current).toBe(100);
    act(() => h.update({ visible: true }));
    expect(result.current).toBe(900);
  });

  it("outside any window it always follows the time", () => {
    const { result, rerender } = renderHook(({ t }) => useDrawTime(t), { initialProps: { t: 1 } });
    rerender({ t: 2 });
    expect(result.current).toBe(2);
  });
});
