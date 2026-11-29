import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    UnwatermarkService: {
      ...actual.UnwatermarkService,
      Watermarks: async () => [{ id: "aaaa", name: "Studio proofs", logo: "" }],
    },
  };
});

import { sheetSplitSteps } from "./proofsSplit";
import { unwatermarkSteps } from "./proofsUnwatermark";
import { registerSteps, stepUI } from "./registry";

function mount<T>(steps: typeof sheetSplitSteps, type: string, json: string, onChange: (v: T) => void = () => {}) {
  registerSteps(steps);
  const ui = stepUI(type);
  if (!ui) throw new Error(`no editor for ${type}`);
  const value = ui.parse(json) as T;
  const Editor = ui.Editor as unknown as (p: { value: T; onChange: (v: T) => void; check: undefined; vars: never[] }) => React.JSX.Element;
  render(<Editor value={value} onChange={onChange} check={undefined} vars={[]} />);
  return value;
}

describe("sheet-split step editor", () => {
  it("edits mode and names; grid fields only for Grid", async () => {
    const onChange = vi.fn();
    mount(sheetSplitSteps, "sheet-split", "{}", onChange);
    expect(screen.queryByLabelText("Rows")).toBeNull();
    await userEvent.click(screen.getByRole("radio", { name: "Pattern" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ name: "pattern" }));
    await userEvent.click(screen.getByRole("radio", { name: "Grid" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ mode: "grid" }));
  });

  it("shows the grid fields when the mode is Grid", () => {
    mount(sheetSplitSteps, "sheet-split", '{"mode":"grid","grid":{"rows":3,"cols":5}}');
    expect((screen.getByLabelText("Rows") as HTMLInputElement).value).toBe("3");
    expect((screen.getByLabelText("Columns") as HTMLInputElement).value).toBe("5");
  });
});

describe("unwatermark step editor", () => {
  it("offers learning and the saved logos, and edits the method", async () => {
    const onChange = vi.fn();
    mount(unwatermarkSteps, "unwatermark", "{}", onChange);
    const select = screen.getByLabelText("Logo") as HTMLSelectElement;
    expect(select.value).toBe("learn");
    await waitFor(() => expect([...select.options].map((o) => o.text)).toEqual(["Learn from these pictures", "Studio proofs"]));
    await userEvent.selectOptions(select, "aaaa");
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ watermark: "aaaa" }));
    await userEvent.click(screen.getByRole("radio", { name: "Fill only" }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ method: "fill" }));
  });

  it("keeps a logo id that is no longer saved visible instead of hiding it", async () => {
    mount(unwatermarkSteps, "unwatermark", '{"watermark":"gone"}');
    const select = screen.getByLabelText("Logo") as HTMLSelectElement;
    expect(select.value).toBe("gone");
    expect([...select.options].some((o) => o.value === "gone")).toBe(true);
  });
});
