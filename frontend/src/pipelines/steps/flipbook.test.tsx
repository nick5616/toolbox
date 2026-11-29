import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const projects = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FlipbookService: { Projects: () => projects() } };
});

import { ProjectKind, type ProjectInfo } from "@/lib/api";
import { STEP_DEFAULTS } from "../catalogFixture";
import { deriveParams } from "../params";
import { BUILTIN_VARS } from "../vars";
import { DEFAULT_FLIPBOOK_STEP, overlayOptions, parseFlipbookStep, type FlipbookStepOptions } from "./flipbook";
import { stepUI, type StepUI } from "./index";

afterEach(() => cleanup());

const proj = (id: string, name: string): ProjectInfo => ({ id, name, kind: ProjectKind.ProjectFlipbook, thumb: "", items: 3, missing: 0, updatedAt: 1, flags: [] });

function mount(json: string) {
  const ui = stepUI("flipbook") as StepUI<FlipbookStepOptions>;
  const last = { value: ui.parse(json) };
  function Harness(): ReactElement {
    const [value, setValue] = useState(last.value);
    return (
      <ui.Editor
        value={value}
        vars={BUILTIN_VARS.map((v) => ({ ...v }))}
        check={undefined}
        onChange={(next) => {
          last.value = next;
          setValue(next);
        }}
      />
    );
  }
  render(<Harness />);
  return last;
}

describe("flipbook step options", () => {
  it("defaults match the catalogue's JSON", () => {
    const d: unknown = JSON.parse(STEP_DEFAULTS["flipbook"] ?? "{}");
    expect(d).toEqual(DEFAULT_FLIPBOOK_STEP);
    expect(parseFlipbookStep("{}")).toEqual(DEFAULT_FLIPBOOK_STEP);
  });

  it("never throws on junk and falls back to the defaults", () => {
    for (const j of ["", "null", "[]", "42", "{not json", '"x"']) expect(parseFlipbookStep(j)).toEqual(DEFAULT_FLIPBOOK_STEP);
  });

  it("sanitises every field", () => {
    const o = parseFlipbookStep(JSON.stringify({ size: "huge", fit: "stretch", fps: 7, hold: 0, format: "avi", scale: 9, pad: "4:3", loops: 99, pingPong: "yes", sort: "random", overlay: 5, paper: "red", name: "   " }));
    expect(o).toEqual(DEFAULT_FLIPBOOK_STEP);
  });

  it("keeps valid values and unknown fields", () => {
    const o = parseFlipbookStep(JSON.stringify({ size: "square", fit: "contain", fps: 24, hold: 2, format: "gif", scale: 3, pad: "1:1", loops: 3, pingPong: true, sort: "taken", overlay: "abc12345", paper: "#00ff00", name: "Walk {date}", future: 1 }));
    expect(o).toMatchObject({ size: "square", fit: "contain", fps: 24, hold: 2, format: "gif", scale: 3, pad: "1:1", loops: 3, pingPong: true, sort: "taken", overlay: "abc12345", paper: "#00ff00", name: "Walk {date}" });
    expect((o as unknown as Record<string, unknown>).future).toBe(1);
  });

  it("every option is a parameter with a deliberate label", () => {
    const params = deriveParams(STEP_DEFAULTS["flipbook"] ?? "{}", stepUI("flipbook")?.params ?? {});
    expect(params.map((p) => p.pointer).sort()).toEqual(Object.keys(DEFAULT_FLIPBOOK_STEP).map((k) => `/${k}`).sort());
    expect(params.filter((p) => p.primary).length).toBeLessThanOrEqual(4);
  });
});

describe("overlay choices", () => {
  it("lists none, the flipbooks and a stale choice", () => {
    expect(overlayOptions([proj("a", "Walk"), proj("b", "")], false, "")).toEqual([
      { value: "", label: "None" },
      { value: "a", label: "Walk" },
      { value: "b", label: "Untitled" },
    ]);
    expect(overlayOptions([proj("a", "Walk")], false, "zzz").map((o) => o.label)).toEqual(["None", "(this flipbook is gone)", "Walk"]);
    expect(overlayOptions([], true, "")[0]?.label).toBe("Loading…");
  });
});

describe("flipbook step editor", () => {
  it("edits format, size, speed and the overlay by name", async () => {
    projects.mockReset().mockResolvedValue([proj("walk0001", "Walk cycle")]);
    const last = mount("{}");
    fireEvent.click(screen.getByRole("radio", { name: /Looping GIF/ }));
    expect(last.value.format).toBe("gif");
    fireEvent.change(screen.getByLabelText("Size"), { target: { value: "square" } });
    expect(last.value.size).toBe("square");
    fireEvent.change(screen.getByLabelText("Speed"), { target: { value: "24" } });
    expect(last.value.fps).toBe(24);
    await waitFor(() => expect(screen.getByRole("option", { name: "Walk cycle" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Drawn overlay"), { target: { value: "walk0001" } });
    expect(last.value.overlay).toBe("walk0001");
  });

  it("hides MP4-only options for a GIF", () => {
    projects.mockReset().mockResolvedValue([]);
    mount(JSON.stringify({ format: "gif" }));
    expect(screen.queryByLabelText("Loops")).toBeNull();
    expect(screen.queryByLabelText("Pad to")).toBeNull();
    cleanup();
    mount(JSON.stringify({ format: "mp4" }));
    expect(screen.getByLabelText("Loops")).toBeTruthy();
    expect(screen.getByLabelText("Pad to")).toBeTruthy();
  });
});
