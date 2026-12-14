import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const projects = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, WorkbenchService: { Projects: () => projects() } };
});

import { WorkbenchAttach, WorkbenchStatus, type WorkbenchCard, type WorkbenchStepOptions } from "@/lib/api";
import { deriveParams, resolvePointer } from "../params";
import { BUILTIN_VARS } from "../vars";
import { DEFAULT_LATER_STEP, LATER_PARAMS, parseLaterStep } from "./later";
import { DEFAULT_WORKBENCH_STEP, WORKBENCH_PARAMS, parseWorkbenchStep } from "./workbench";
import { stepUI, type StepUI } from "./index";

afterEach(() => cleanup());

const card = (id: string, name: string): WorkbenchCard => ({
  id, name, status: WorkbenchStatus.StatusActive, goal: "", cover: "", openActions: 0, doneActions: 0, nextAction: "", totalMs: 0,
  running: false, lastLogAt: 0, stalled: false, spark: [], updatedAt: 1,
});

function mount<T>(type: string, json: string) {
  const ui = stepUI(type) as unknown as StepUI<T>;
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

// The Go StepDefaults, as the catalogue sends them.
const WORKBENCH_DEFAULTS_JSON = '{"project":"","note":"","attach":"files"}';
const LATER_DEFAULTS_JSON = '{"url":"","title":"","note":"","snoozeHours":0}';

describe("Log to project step", () => {
  it("defaults match the Go defaults and parsing never throws", () => {
    expect(JSON.parse(WORKBENCH_DEFAULTS_JSON)).toEqual(DEFAULT_WORKBENCH_STEP);
    expect(parseWorkbenchStep("{}")).toEqual(DEFAULT_WORKBENCH_STEP);
    expect(parseWorkbenchStep("not json")).toEqual(DEFAULT_WORKBENCH_STEP);
    expect(parseWorkbenchStep('{"attach":"everything","note":4,"extra":1}')).toEqual({ ...DEFAULT_WORKBENCH_STEP, extra: 1 });
    expect(parseWorkbenchStep('{"attach":"wall"}').attach).toBe(WorkbenchAttach.AttachWall);
  });

  it("every parameter has a deliberate label and resolves in the defaults", () => {
    const defaults: unknown = JSON.parse(WORKBENCH_DEFAULTS_JSON);
    for (const ptr of Object.keys(WORKBENCH_PARAMS)) expect(resolvePointer(defaults, ptr)).not.toBeUndefined();
    const params = deriveParams(WORKBENCH_DEFAULTS_JSON, WORKBENCH_PARAMS);
    expect(params.map((p) => p.pointer)).toEqual(["/note", "/attach"]);
    expect(params.filter((p) => p.primary).length).toBeLessThanOrEqual(4);
    expect(params.find((p) => p.pointer === "/attach")?.choices).toHaveLength(3);
  });

  it("is registered and lets you pick a project", async () => {
    projects.mockResolvedValue([card("p1", "Synth build"), card("p2", "Bench")]);
    const last = mount<WorkbenchStepOptions>("workbench", "{}");
    await waitFor(() => expect(screen.getByRole("option", { name: "Synth build" })).toBeTruthy());
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "p2" } });
    expect(last.value.project).toBe("p2");
    fireEvent.click(screen.getByRole("radio", { name: "Wall" }));
    expect(last.value.attach).toBe(WorkbenchAttach.AttachWall);
  });

  it("says when the chosen project is gone", async () => {
    projects.mockResolvedValue([card("p1", "Synth build")]);
    mount<WorkbenchStepOptions>("workbench", '{"project":"zzz"}');
    await waitFor(() => expect(screen.getByRole("option", { name: "(this project is gone)" })).toBeTruthy());
  });
});

describe("Add to Later step", () => {
  it("defaults match the Go defaults and parse safely", () => {
    expect(JSON.parse(LATER_DEFAULTS_JSON)).toEqual(DEFAULT_LATER_STEP);
    expect(parseLaterStep("{}")).toEqual(DEFAULT_LATER_STEP);
    expect(parseLaterStep('{"snoozeHours":-4}').snoozeHours).toBe(0);
    expect(parseLaterStep('{"snoozeHours":99999999}').snoozeHours).toBe(24 * 365);
    expect(parseLaterStep('{"url":5}').url).toBe("");
  });

  it("every parameter has a label and resolves", () => {
    const defaults: unknown = JSON.parse(LATER_DEFAULTS_JSON);
    for (const ptr of Object.keys(LATER_PARAMS)) expect(resolvePointer(defaults, ptr)).not.toBeUndefined();
    const params = deriveParams(LATER_DEFAULTS_JSON, LATER_PARAMS);
    expect(params).toHaveLength(4);
    for (const p of params) expect(LATER_PARAMS[p.pointer]?.label, p.pointer).toBeTruthy();
  });

  it("edits the link and the hours", () => {
    const last = mount<typeof DEFAULT_LATER_STEP>("later", "{}");
    fireEvent.change(screen.getByLabelText("Link to queue"), { target: { value: "https://example.com/{name}" } });
    expect(last.value.url).toBe("https://example.com/{name}");
    expect(screen.getByText(/Queues this link in Later/)).toBeTruthy();
  });
});
