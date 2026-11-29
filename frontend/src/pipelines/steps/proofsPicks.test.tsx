import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PICKS_STEP, parsePicksStep, picksSteps } from "./proofsPicks";
import { registerSteps, stepUI } from "./registry";

function mount(json: string, onChange: (v: unknown) => void = () => {}) {
  registerSteps(picksSteps);
  const ui = stepUI("picks");
  if (!ui) throw new Error("no editor for picks");
  const value = ui.parse(json);
  const Editor = ui.Editor as unknown as (p: { value: unknown; onChange: (v: unknown) => void; check: undefined; vars: never[] }) => React.JSX.Element;
  render(<Editor value={value} onChange={onChange} check={undefined} vars={[]} />);
}

describe("picks step", () => {
  it("is registered and parse never throws", () => {
    registerSteps(picksSteps);
    expect(picksSteps.map((s) => s.type)).toEqual(["picks"]);
    const ui = stepUI("picks");
    expect(() => ui?.parse("not json")).not.toThrow();
    expect(ui?.parse("[]")).toEqual(ui?.parse("{}"));
    expect(parsePicksStep("{}")).toEqual(DEFAULT_PICKS_STEP);
  });

  it("sanitises over the defaults and keeps unknown fields", () => {
    expect(parsePicksStep('{"mode":"suggest","target":12,"name":"Shoot","sheet":false,"copies":true,"extra":1}')).toMatchObject({ mode: "suggest", target: 12, name: "Shoot", sheet: false, copies: true, extra: 1 });
    expect(parsePicksStep('{"mode":"nope","target":0,"name":"  ","sheet":"yes","copies":3}')).toEqual(DEFAULT_PICKS_STEP);
    expect(parsePicksStep('{"target":501}').target).toBe(20);
    expect(parsePicksStep('{"target":7.6}').target).toBe(8);
    expect(parsePicksStep('{"target":"9"}').target).toBe(20);
  });

  it("edits the mode and the switches, and explains the waiting", async () => {
    const onChange = vi.fn();
    mount("{}", onChange);
    expect(screen.getByText(/The run waits/)).toBeTruthy();
    await userEvent.click(screen.getByRole("radio", { name: "Suggest" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ mode: "suggest" }));
    await userEvent.click(screen.getByRole("switch", { name: /Copy the picked pictures/ }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ copies: true }));
    await userEvent.click(screen.getByRole("switch", { name: /Picks sheet/ }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ sheet: false }));
  });

  it("the session name takes {vars}", () => {
    mount('{"name":"{pipeline} {date}"}');
    expect((screen.getByLabelText("Session name") as HTMLInputElement).value).toBe("{pipeline} {date}");
  });
});
