import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ValueType } from "@/lib/api";
import { deriveParams, resolvePointer } from "../params";
import { DEFAULT_INBOX_STEP, parseInboxStep } from "./inbox";
import { registeredStepTypes, stepUI } from "./index";

describe("Add to Inbox step", () => {
  it("is registered with an editor and parses defensively", () => {
    expect(registeredStepTypes()).toContain("inbox");
    expect(parseInboxStep("")).toEqual(DEFAULT_INBOX_STEP);
    expect(parseInboxStep("not json")).toEqual(DEFAULT_INBOX_STEP);
    expect(parseInboxStep(JSON.stringify({ text: 5, project: "Amp" }))).toEqual({ text: "", project: "Amp" });
  });

  it("every parameter has a deliberate label and points into the defaults", () => {
    const ui = stepUI("inbox");
    const overrides = ui?.params ?? {};
    const defaults = JSON.parse(JSON.stringify(DEFAULT_INBOX_STEP)) as unknown;
    for (const ptr of Object.keys(overrides)) expect(resolvePointer(defaults, ptr)).not.toBeUndefined();
    const params = deriveParams(JSON.stringify(DEFAULT_INBOX_STEP), overrides);
    expect(params.map((p) => p.pointer).sort()).toEqual(["/project", "/text"]);
    for (const p of params) expect(overrides[p.pointer]?.label).toBeTruthy();
  });

  it("the editor edits the text and project", async () => {
    const ui = stepUI("inbox");
    if (!ui) throw new Error("no editor");
    const onChange = vi.fn();
    render(<ui.Editor value={DEFAULT_INBOX_STEP} onChange={onChange} check={undefined} vars={[{ name: "name", label: "File name", type: ValueType.ValueText }]} />);
    const user = userEvent.setup();
    await user.type(screen.getByRole("textbox", { name: "For project" }), "A");
    expect(onChange).toHaveBeenLastCalledWith({ text: "", project: "A" });
    await user.type(screen.getByRole("textbox", { name: "Text to add" }), "x");
    expect(onChange).toHaveBeenLastCalledWith({ text: "x", project: "" });
  });
});
