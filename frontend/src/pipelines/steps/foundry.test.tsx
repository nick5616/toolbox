import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const projects = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FoundryService: { Projects: () => projects() } };
});

import type { FoundryProject } from "@/lib/api";
import { deriveParams } from "../params";
import { BUILTIN_VARS } from "../vars";
import { DEFAULT_FOUNDRY_STEP, parseFoundryDeployStep, parseFoundryStep, projectOptions } from "./foundry";
import { stepUI, type StepUI } from "./index";

afterEach(() => cleanup());

const proj = (id: string, name: string, armed = true) => ({ id, name, armed }) as unknown as FoundryProject;

function mount<T>(type: string, json: string) {
  const ui = stepUI(type) as StepUI<T>;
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

describe("foundry step options", () => {
  it("never throws on junk and falls back to the defaults", () => {
    for (const j of ["", "null", "[]", "42", "{not json", '"x"']) {
      expect(parseFoundryStep(j)).toEqual(DEFAULT_FOUNDRY_STEP);
      expect(parseFoundryDeployStep(j)).toEqual({ project: "" });
    }
  });

  it("sanitises every field and keeps unknown ones", () => {
    expect(parseFoundryStep(JSON.stringify({ project: 4, split: "x", quick: "y", waitUntil: "later", text: 1, items: [1, "F-1"] }))).toEqual({
      ...DEFAULT_FOUNDRY_STEP,
      items: ["F-1"],
    });
    const o = parseFoundryStep(JSON.stringify({ project: "p1", split: "list", quick: true, waitUntil: "done", text: "Add {name}", future: 7 }));
    expect(o).toMatchObject({ project: "p1", split: "list", quick: true, waitUntil: "done", text: "Add {name}" });
    expect((o as unknown as Record<string, unknown>).future).toBe(7);
    expect(parseFoundryStep('{"waitUntil":"ready"}').waitUntil).toBe("ready");
  });

  it("every visible option is a parameter with a deliberate label (items stays hidden)", () => {
    const params = deriveParams(JSON.stringify(DEFAULT_FOUNDRY_STEP), stepUI("foundry")?.params ?? {});
    expect(params.map((p) => p.pointer).sort()).toEqual(["/project", "/quick", "/split", "/text", "/waitUntil"]);
    expect(params.filter((p) => p.primary).length).toBeLessThanOrEqual(4);
    const deploy = deriveParams('{"project":""}', stepUI("foundry-deploy")?.params ?? {});
    expect(deploy.map((p) => p.pointer)).toEqual(["/project"]);
  });
});

describe("project choices", () => {
  it("lists armed projects and a stale choice", () => {
    expect(projectOptions([proj("a", "Wizard Wars"), proj("b", "Idle", false)], false, "").map((o) => o.label)).toEqual(["Choose a project", "Wizard Wars"]);
    expect(projectOptions([proj("a", "Wizard Wars")], false, "zzz").map((o) => o.label)).toEqual(["Choose a project", "(this project is gone)", "Wizard Wars"]);
    expect(projectOptions([proj("b", "Idle", false)], false, "b").map((o) => o.label)).toEqual(["Choose a project", "Idle (not armed)"]);
    expect(projectOptions([], true, "")[0]?.label).toBe("Loading…");
  });
});

describe("foundry step editors", () => {
  it("queue editor: project by name, split, quick, wait and text", async () => {
    projects.mockReset().mockResolvedValue([proj("p1", "Wizard Wars")]);
    const last = mount<typeof DEFAULT_FOUNDRY_STEP>("foundry", "{}");
    await waitFor(() => expect(screen.getByRole("option", { name: "Wizard Wars" })).toBeTruthy());
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "p1" } });
    expect(last.value.project).toBe("p1");
    fireEvent.click(screen.getByRole("radio", { name: /One per list item/ }));
    expect(last.value.split).toBe("list");
    fireEvent.click(screen.getByRole("switch", { name: /Quick items/ }));
    expect(last.value.quick).toBe(true);
    fireEvent.change(screen.getByLabelText("Wait until"), { target: { value: "ready" } });
    expect(last.value.waitUntil).toBe("ready");
    expect(screen.getByText(/nothing is approved for you/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Request text"), { target: { value: "Add {name}" } });
    expect(last.value.text).toBe("Add {name}");
  });

  it("deploy editor picks the project", async () => {
    projects.mockReset().mockResolvedValue([proj("p1", "Wizard Wars"), proj("p2", "Idle", false)]);
    const last = mount<{ project: string }>("foundry-deploy", "{}");
    await waitFor(() => expect(screen.getByRole("option", { name: "Wizard Wars" })).toBeTruthy());
    expect(screen.queryByRole("option", { name: "Idle" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: "p1" } });
    expect(last.value.project).toBe("p1");
  });
});
