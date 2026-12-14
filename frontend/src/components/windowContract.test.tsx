import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AppWindowContext, MutableWindowHandle, setDesktopMounted, setKeyTarget, type AppWindowInfo } from "@/desktop/window/context";
import { ClickIn, ClickInHost } from "./ClickIn";
import { readFileSync } from "node:fs";

import { placeMenu } from "./MenuButton";

function handle(id: string): MutableWindowHandle {
  return new MutableWindowHandle({ id, app: "t", focused: true, visible: true, resizing: false, mode: "normal", minimized: false, size: { w: 900, h: 540 }, root: null } as AppWindowInfo);
}

afterEach(() => {
  setDesktopMounted(false);
});

describe("window-aware components", () => {
  it("Esc closes a click-in only while its window is focused", () => {
    setDesktopMounted(true);
    setKeyTarget("w1");
    render(
      <AppWindowContext.Provider value={handle("w1")}>
        <ClickInHost>
          <ClickIn icon="gauge" title="Speed">
            <p>speed content</p>
          </ClickIn>
        </ClickInHost>
      </AppWindowContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Speed/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    act(() => setKeyTarget("w2"));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeNull();

    act(() => setKeyTarget("w1"));
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Modal and ConfirmDialog cover their window, not the screen", () => {
    for (const f of ["Modal.module.css", "ConfirmDialog.module.css"]) {
      const css = readFileSync(new URL(f, import.meta.url) as unknown as string, "utf8");
      const backdrop = /\.backdrop\s*{[^}]*}/.exec(css)?.[0] ?? "";
      expect(backdrop).toContain("inset: var(--win-inset, 0)");
      expect(css).not.toMatch(/\d(vw|vh)\b/);
    }
  });

  it("a menu stays inside the window's box", () => {
    const trigger = { top: 100, bottom: 130, right: 900 };
    expect(placeMenu(trigger, 1200, 800).maxHeight).toBe(658);
    const inWindow = placeMenu(trigger, 1200, 800, { top: 60, bottom: 200 });
    expect(inWindow.top).toBe(134);
    expect(inWindow.maxHeight).toBe(80);
  });
});
