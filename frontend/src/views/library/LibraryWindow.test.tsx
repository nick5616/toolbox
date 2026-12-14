import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const { libraryApiMock } = await import("./testSvc");
  return libraryApiMock(orig as never);
});
vi.mock("@/lib/wholeImage", () => ({ wholeImageUrl: () => Promise.resolve("blob:x"), releaseImageUrl: () => undefined }));

import { ModuleStatus, type Descriptor, type LibraryProject } from "@/lib/api";
import { ToolHeader } from "@/components";
import { AppWindowContext, MutableWindowHandle, type AppWindowInfo } from "@/desktop/window/context";
import { setCurrentWindowForTest } from "@/lib/windows";
import { useLibrary } from "@/state/library";
import { useModules } from "@/state/modules";
import { useUI } from "@/state/ui";
import { openProject } from "./Places";
import { project, resetMocks } from "./testFixtures";

function mod(id: string, name = id): Descriptor {
  return { id, name, icon: "box", status: ModuleStatus.StatusReady, accepts: { extensions: [], urls: false } } as unknown as Descriptor;
}

function handle(app: string, id = "w1"): MutableWindowHandle {
  const info = { id, app, focused: true, visible: true, resizing: false, mode: "normal", minimized: false, size: { w: 900, h: 540 }, root: null } as AppWindowInfo;
  return new MutableWindowHandle(info);
}

describe("the Library inside the desktop", () => {
  beforeEach(() => {
    resetMocks();
    useModules.getState().setAll([mod("paint", "Paint+"), mod("downloader", "Downloader")]);
    useUI.setState({ view: "paint", handoff: null });
  });

  it("opening a project hands the project id to its tool", () => {
    openProject({ ...project } as unknown as LibraryProject);
    expect(useUI.getState().handoff).toMatchObject({ moduleId: "paint", inputs: [], project: { id: "p1" } });
  });

  it("Show in Library in a desktop window uses the window's app, even in a tool window", () => {
    setCurrentWindowForTest({ kind: "tool", key: "k", view: "paint" } as never);
    render(
      <AppWindowContext.Provider value={handle("downloader")}>
        <ToolHeader>x</ToolHeader>
      </AppWindowContext.Provider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Show in Library" }));
    expect(useLibrary.getState().filters.moduleId).toBe("downloader");
    setCurrentWindowForTest(null);
  });

  it("an OS tool window (id empty) still has no Show in Library", () => {
    setCurrentWindowForTest({ kind: "tool", key: "k", view: "paint" } as never);
    render(
      <AppWindowContext.Provider value={handle("paint", "")}>
        <ToolHeader>x</ToolHeader>
      </AppWindowContext.Provider>,
    );
    expect(screen.queryByRole("button", { name: "Show in Library" })).toBeNull();
    setCurrentWindowForTest(null);
  });
});
