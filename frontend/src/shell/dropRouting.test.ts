import { beforeEach, describe, expect, it } from "vitest";
import { ModuleStatus, type Descriptor, type FilesDropped } from "@/lib/api";
import { useModules } from "@/state/modules";
import { useUI } from "@/state/ui";
import { useDesktop } from "@/desktop/store";
import { DESKTOP_DROP_ID, forgetDragTarget, ownsDrop, routeFilesDropped, targetIdOf, WINDOW_DROP_PREFIX } from "./dropRouting";
import { parseWindow, setCurrentWindowForTest } from "@/lib/windows";

function mod(id: string, status = ModuleStatus.StatusReady): Descriptor {
  return { id, name: id, tagline: "", description: "", icon: "box", status, accepts: { extensions: [".mp3"], urls: false }, requires: null, recommends: null } as Descriptor;
}

function drop(targetId: string, paths: string[]): FilesDropped {
  return { paths, targetId, result: { matches: null, unmatched: null } } as FilesDropped;
}

describe("routeFilesDropped", () => {
  beforeEach(() => {
    useModules.getState().setAll([mod("stems"), mod("soon", ModuleStatus.StatusComingSoon)]);
    useUI.setState({ drop: null, handoff: null, view: "library" });
  });

  it("hands accepted paths straight to a tool-drop target", () => {
    routeFilesDropped(drop("tool-drop:stems", ["/a.mp3", "/b.txt"]));
    expect(useUI.getState().drop).toBeNull();
    expect(useUI.getState().handoff).toEqual({ moduleId: "stems", inputs: ["/a.mp3"] });
    expect(useUI.getState().view).toBe("stems");
  });

  it("opens the chooser for other targets", () => {
    const d = drop("", ["/a.mp3"]);
    routeFilesDropped(d);
    expect(useUI.getState().drop).toBe(d);
    expect(useUI.getState().handoff).toBeNull();
  });

  it("hands files dropped anywhere on a tool's page to that tool when it accepts them", () => {
    useUI.setState({ view: "stems" });
    routeFilesDropped(drop("", ["/a.mp3", "/b.txt"]));
    expect(useUI.getState().drop).toBeNull();
    expect(useUI.getState().handoff).toEqual({ moduleId: "stems", inputs: ["/a.mp3"] });
  });

  it("opens the chooser on a tool's page when the tool can't use the files", () => {
    useUI.setState({ view: "stems" });
    const d = drop("", ["/a.txt"]);
    routeFilesDropped(d);
    expect(useUI.getState().drop).toBe(d);
    expect(useUI.getState().handoff).toBeNull();
  });

  it("never hands files to a page whose tool takes no files", () => {
    useModules.getState().setAll([{ ...mod("pipelines"), accepts: { extensions: [], urls: false, any: false } } as Descriptor]);
    useUI.setState({ view: "pipelines" });
    const d = drop("", ["/a.mp3"]);
    routeFilesDropped(d);
    expect(useUI.getState().drop).toBe(d);
  });

  it("opens the chooser when nothing is accepted or the module is not ready", () => {
    routeFilesDropped(drop("tool-drop:stems", ["/a.txt"]));
    expect(useUI.getState().drop).not.toBeNull();
    useUI.setState({ drop: null });
    routeFilesDropped(drop("tool-drop:soon", ["/a.mp3"]));
    expect(useUI.getState().drop).not.toBeNull();
    expect(useUI.getState().handoff).toBeNull();
  });
});

describe("drops in pop-out windows", () => {
  it("ownsDrop matches the window key (main = empty)", () => {
    expect(ownsDrop({ window: "" }, "main")).toBe(true);
    expect(ownsDrop({ window: "tool:stems" }, "main")).toBe(false);
    expect(ownsDrop({ window: "tool:stems" }, "tool:stems")).toBe(true);
    expect(ownsDrop({ window: "" }, "tool:stems")).toBe(false);
  });

  it("a tool window routes only its own drops, to its tool", () => {
    useModules.getState().setAll([mod("stems")]);
    useUI.setState({ drop: null, handoff: null, view: "stems" });
    setCurrentWindowForTest(parseWindow("?window=tool&view=stems&key=tool:stems"));
    try {
      const other = { ...drop("", ["/a.mp3"]), window: "" } as FilesDropped;
      routeFilesDropped(other);
      expect(useUI.getState().handoff).toBeNull();
      expect(useUI.getState().drop).toBeNull();
      routeFilesDropped({ ...drop("", ["/a.mp3"]), window: "tool:stems" } as FilesDropped);
      expect(useUI.getState().handoff).toEqual({ moduleId: "stems", inputs: ["/a.mp3"] });
    } finally {
      setCurrentWindowForTest(null);
    }
  });
});

describe("custom drop targets (Phase 13)", () => {
  it("hands a drop on a claimed target to its handler and nothing else", async () => {
    const { registerDropTarget } = await import("@/lib/dropTargets");
    const got: Array<[string, string[]]> = [];
    const off = registerDropTarget("lan-device:", (fp, paths) => got.push([fp, paths]));
    routeFilesDropped({ paths: ["/a.jpg"], targetId: "lan-device:abc", window: "", result: { matches: null, unmatched: null } });
    off();
    routeFilesDropped({ paths: ["/b.jpg"], targetId: "lan-device:abc", window: "", result: { matches: null, unmatched: null } });
    expect(got).toEqual([["abc", ["/a.jpg"]]]);
  });
});

describe("drops on the desktop (Phase 28 §11.7)", () => {
  beforeEach(() => {
    useModules.getState().setAll([mod("stems"), mod("trim"), { ...mod("pipelines"), accepts: { extensions: [], urls: false, any: false } } as Descriptor]);
    useUI.setState({ drop: null, handoff: null, view: "trim" });
    useDesktop.setState({ windows: {}, order: [], focused: null, seq: 0 });
    forgetDragTarget();
  });

  it("a window's content hands the files to that window's app, not the focused one", () => {
    useDesktop.getState().open("stems");
    useDesktop.getState().open("trim");
    routeFilesDropped(drop(`${WINDOW_DROP_PREFIX}stems`, ["/a.mp3"]));
    expect(useUI.getState().handoff).toEqual({ moduleId: "stems", inputs: ["/a.mp3"] });
    expect(useUI.getState().drop).toBeNull();
  });

  it("a window of a family goes to the app it is showing", () => {
    // The window id is the family's root; the app is the member it shows.
    useDesktop.getState().open("stems");
    useDesktop.setState((s) => ({ windows: { ...s.windows, stems: { ...s.windows["stems"]!, app: "trim" } } }));
    routeFilesDropped(drop(`${WINDOW_DROP_PREFIX}stems`, ["/a.mp3"]));
    expect(useUI.getState().handoff).toEqual({ moduleId: "trim", inputs: ["/a.mp3"] });
  });

  it("a window whose app can't use the files opens the chooser", () => {
    useDesktop.getState().open("pipelines");
    const d = drop(`${WINDOW_DROP_PREFIX}pipelines`, ["/a.mp3"]);
    routeFilesDropped(d);
    expect(useUI.getState().drop).toBe(d);
    expect(useUI.getState().handoff).toBeNull();
  });

  it("a taskbar button (a tool-drop target) hands to its app", () => {
    routeFilesDropped(drop("tool-drop:stems", ["/a.mp3"]));
    expect(useUI.getState().handoff).toEqual({ moduleId: "stems", inputs: ["/a.mp3"] });
  });

  it("the empty desktop opens the chooser even when the focused tool would take the files", () => {
    useUI.setState({ view: "stems" });
    const d = drop(DESKTOP_DROP_ID, ["/a.mp3"]);
    routeFilesDropped(d);
    expect(useUI.getState().drop).toBe(d);
    expect(useUI.getState().handoff).toBeNull();
    useUI.setState({ drop: null });
    const w = drop(`${DESKTOP_DROP_ID}:widgets`, ["/a.mp3"]);
    routeFilesDropped(w);
    expect(useUI.getState().drop).toBe(w);
  });

  it("targetIdOf reads the taskbar, then the window, after an explicit id", () => {
    document.body.innerHTML = `
      <div id="w" data-window="stems"><div data-file-drop-target=""><span id="in1"></span></div><div id="zone" data-file-drop-target=""><b id="in2"></b></div></div>
      <button data-taskbar-app="trim"><i id="in3"></i></button>
      <div id="free"></div>`;
    document.getElementById("zone")!.id = "tool-drop:stems";
    const q = (id: string) => document.getElementById(id);
    expect(targetIdOf(q("in1"))).toBe("window-drop:stems");
    expect(targetIdOf(q("in2"))).toBe("tool-drop:stems");
    expect(targetIdOf(q("in3"))).toBe("tool-drop:trim");
    expect(targetIdOf(q("free"))).toBe("");
    document.body.innerHTML = "";
  });
});
