import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const seen = vi.hoisted(() => ({ props: [] as Array<Record<string, unknown>> }));

vi.mock("@/components/ToolClickIn", () => ({
  ToolClickIn: (p: Record<string, unknown>) => {
    seen.props.push(p);
    return <div data-testid="tool-click-in" data-reason={String(p.disabledReason ?? "")} />;
  },
}));

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, PicksService: { ...actual.PicksService, DefaultExport: vi.fn(async () => ({ projectId: "", list: true, sheet: true, copies: false, folder: "" })) } };
});

import { ClickInHost } from "@/components";
import { flatDoc } from "./fixtures";
import { PICKED } from "./logic";
import { ExportPanel } from "./panels";
import { usePicks } from "./store";
import { UpscalePicks, pathsOf, upscaleChoices } from "./Upscale";

function openDoc() {
  const base = flatDoc(8);
  // Picks 5, 2, 7; favorites 1, 2; a label "Album" on 7 and 0.
  const items = base.items.map((it, i) => ({
    ...it,
    state: [5, 2, 7].includes(i) ? PICKED : it.state,
    labels: [...(i === 1 || i === 2 ? ["fav"] : []), ...(i === 7 || i === 0 ? ["album"] : [])],
  }));
  const doc = { ...base, items, labels: [{ id: "album", name: "Album", color: "blue" }], order: [7, 2, 5, 1, 0, 3, 4, 6] };
  act(() => usePicks.getState().openDoc("p1", doc));
  return doc;
}

beforeEach(() => {
  seen.props = [];
  usePicks.getState().closeSession();
});

describe("UpscalePicks", () => {
  it("passes the paths to the Upscaler in the order given", () => {
    const doc = openDoc();
    render(<UpscalePicks items={[7, 2, 5]} />);
    const p = seen.props.at(-1);
    expect(p?.host).toBe("picks");
    expect(p?.module).toBe("upscaler");
    expect(p?.inputs).toEqual([7, 2, 5].map((i) => doc.items[i]?.path));
    expect(p?.width).toBe(560);
    expect(p?.title).toBe("Upscale 3 pictures");
    expect(p?.disabledReason).toBeUndefined();
    expect(p?.onUse).toBeUndefined();
  });

  it("names one picture in the singular and takes a title", () => {
    openDoc();
    render(<UpscalePicks items={[1]} />);
    expect(seen.props.at(-1)?.title).toBe("Upscale 1 picture");
    render(<UpscalePicks items={[1]} title="Enlarge" variant="icon" />);
    expect(seen.props.at(-1)?.title).toBe("Enlarge");
    expect(seen.props.at(-1)?.variant).toBe("icon");
  });

  it("is disabled with a reason when there is nothing to upscale", () => {
    openDoc();
    render(<UpscalePicks items={[]} />);
    expect(screen.getByTestId("tool-click-in").getAttribute("data-reason")).toBe("Nothing to upscale here");
    expect(pathsOf(null, [1])).toEqual([]);
  });

  it("choices: picks, Favorites and own labels, each in your order", () => {
    const doc = openDoc();
    expect(upscaleChoices(doc).map((c) => [c.value, c.label, c.items])).toEqual([
      ["picks", "Picks", [7, 2, 5]],
      ["label:fav", "Favorites", [2, 1]],
      ["label:album", "Album", [7, 0]],
    ]);
  });
});

describe("Export panel: Upscale section", () => {
  const mount = () =>
    render(
      <ClickInHost>
        <ExportPanel />
      </ClickInHost>,
    );

  it("counts picks, favorites and each label, and hands the choice on", async () => {
    const doc = openDoc();
    mount();
    expect(screen.getByRole("radio", { name: "Picks 3" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Favorites 2" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Album 2" })).toBeTruthy();
    expect(seen.props.at(-1)?.inputs).toEqual([7, 2, 5].map((i) => doc.items[i]?.path));
    await userEvent.click(screen.getByRole("radio", { name: "Favorites 2" }));
    expect(seen.props.at(-1)?.inputs).toEqual([2, 1].map((i) => doc.items[i]?.path));
    expect(screen.getByText("Upscaled copies go to Upscaled in your Library; the originals are never changed.")).toBeTruthy();
  });
});
