import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { deriveParams } from "../params";
import { DEFAULT_APPEND_STEP, DEFAULT_MAKE_STEP, notesSteps, parseAppendStep, parseMakeStep } from "./notes";
import { registerSteps, stepUI } from "./registry";

function mount<T>(type: string, json: string, onChange: (v: T) => void = () => {}) {
  registerSteps(notesSteps);
  const ui = stepUI(type);
  if (!ui) throw new Error(`no editor for ${type}`);
  const value = ui.parse(json) as T;
  const Editor = ui.Editor as unknown as (p: { value: T; onChange: (v: T) => void; check: undefined; vars: never[] }) => React.JSX.Element;
  render(<Editor value={value} onChange={onChange} check={undefined} vars={[]} />);
  return value;
}

describe("Notebook steps", () => {
  it("registers both and never throws on bad options", () => {
    registerSteps(notesSteps);
    for (const type of ["notes", "notes-make"]) {
      const ui = stepUI(type);
      expect(ui, type).toBeDefined();
      expect(() => ui?.parse("not json")).not.toThrow();
      expect(ui?.parse("[]")).toEqual(ui?.parse("{}"));
    }
  });

  it("sanitises over the defaults and keeps unknown fields", () => {
    expect(parseAppendStep("{}")).toEqual(DEFAULT_APPEND_STEP);
    expect(parseAppendStep('{"note":7,"text":"x","extra":1}')).toMatchObject({ note: "today", text: "x", extra: 1 });
    expect(parseMakeStep("{}")).toEqual(DEFAULT_MAKE_STEP);
    expect(parseMakeStep('{"template":"nope","title":"T"}')).toMatchObject({ template: "blank", title: "T" });
    expect(parseMakeStep('{"template":"idea"}').template).toBe("idea");
  });

  it("edits the append step", async () => {
    const onChange = vi.fn();
    mount("notes", "{}", onChange);
    await userEvent.click(screen.getByRole("switch", { name: /link or embed/i }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ linkFiles: false }));
  });

  it("edits the make step's template", async () => {
    const onChange = vi.fn();
    mount("notes-make", "{}", onChange);
    await userEvent.selectOptions(screen.getByLabelText("Template"), "bug");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ template: "bug" }));
  });

  it("gives every visible option a deliberate label and at least one parameter", () => {
    for (const [type, defaults] of [["notes", DEFAULT_APPEND_STEP], ["notes-make", DEFAULT_MAKE_STEP]] as const) {
      registerSteps(notesSteps);
      const params = deriveParams(JSON.stringify(defaults), stepUI(type)?.params ?? {});
      expect(params.length, type).toBeGreaterThanOrEqual(3);
      expect(params.filter((p) => p.primary).length, type).toBeLessThanOrEqual(4);
      for (const p of params) expect(Object.keys(stepUI(type)?.params ?? {}), `${type} ${p.pointer} has no deliberate label`).toContain(p.pointer);
    }
  });
});
