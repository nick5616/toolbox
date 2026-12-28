import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { crateSteps, parseCrateStep } from "./crate";
import { registerSteps, stepUI } from "./registry";

function mount<T>(type: string, json: string, onChange: (v: T) => void = () => {}) {
  registerSteps(crateSteps);
  const ui = stepUI(type);
  if (!ui) throw new Error(`no editor for ${type}`);
  const value = ui.parse(json) as T;
  const Editor = ui.Editor as unknown as (p: { value: T; onChange: (v: T) => void; check: undefined; vars: never[] }) => React.JSX.Element;
  render(<Editor value={value} onChange={onChange} check={undefined} vars={[]} />);
  return value;
}

describe("crate step", () => {
  it("is registered, and parse never throws", () => {
    registerSteps(crateSteps);
    const ui = stepUI("crate");
    expect(ui).toBeDefined();
    expect(() => ui?.parse("not json")).not.toThrow();
    expect(ui?.parse("[]")).toEqual(ui?.parse("{}"));
  });

  it("sanitises over the defaults and keeps what it doesn't know", () => {
    expect(parseCrateStep("{}")).toMatchObject({ action: "extract", dest: "library", ownFolder: true, packFormat: "zip", entries: [], passwordRef: "" });
    expect(parseCrateStep('{"action":"nope","dest":"beside","packFormat":"7z","extra":1}')).toMatchObject({ action: "extract", dest: "beside", packFormat: "zip", extra: 1 });
  });

  it("hides the tool's own fields from the parameters", () => {
    const params = stepUI("crate")?.params ?? {};
    expect(params["/entries"]).toEqual({ hidden: true });
    expect(params["/passwordRef"]).toEqual({ hidden: true });
  });

  it("only shows what the action needs", async () => {
    const onChange = vi.fn();
    mount("crate", "{}", onChange);
    expect(screen.getByLabelText("Unpack")).toBeTruthy();
    expect(screen.queryByLabelText("Format")).toBeNull();
    expect(screen.getByText(/Later steps get the unpacked files/)).toBeTruthy();
  });

  it("shows the archive settings for Make an archive, and edits them", async () => {
    const onChange = vi.fn();
    mount("crate", '{"action":"pack"}', onChange);
    expect(screen.queryByLabelText("Unpack")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "tar.gz" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ action: "pack", packFormat: "tar.gz" }));
  });

  it("explains a test step", () => {
    mount("crate", '{"action":"test"}');
    expect(screen.getByText(/Nothing is written/)).toBeTruthy();
  });
});
