import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ Looks: vi.fn() }));
vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, GlamService: { Looks: api.Looks } };
});

import { looksIn } from "@/glam/looks";
import { stepUI } from "./index";
import { DEFAULT_GLAM_STEP, parseGlamStep, type GlamStep } from "./glam";

const saved = { id: "mine-abc", name: "My Sparkle", lookJson: '{"v":1,"id":"mine-abc"}', createdMs: 1 };

beforeEach(() => api.Looks.mockResolvedValue([saved]));

describe("glam step options", () => {
  it("parses over the defaults and clamps", () => {
    expect(parseGlamStep("")).toEqual(DEFAULT_GLAM_STEP);
    expect(parseGlamStep(JSON.stringify({ amount: 3, seed: -1, faces: "none", format: "gif", moveSeconds: 99 }))).toEqual(DEFAULT_GLAM_STEP);
  });

  it("keeps fields it doesn't know", () => {
    expect((parseGlamStep(JSON.stringify({ extra: 1 })) as GlamStep & { extra: number }).extra).toBe(1);
  });

  it("hides the look from the parameters", () => {
    expect(stepUI("glam")?.params?.["/lookJson"]).toEqual({ hidden: true });
  });
});

describe("glam step editor", () => {
  function setup(initial: GlamStep = { ...DEFAULT_GLAM_STEP }) {
    const ui = stepUI("glam");
    if (!ui) throw new Error("no glam step editor");
    const Editor = ui.Editor as unknown as (p: { value: GlamStep; onChange: (v: GlamStep) => void; check: undefined; vars: [] }) => React.ReactElement;
    const onChange = vi.fn();
    render(<Editor value={initial} onChange={onChange} check={undefined} vars={[]} />);
    return onChange;
  }

  it("Mix disables the look picker", () => {
    setup();
    expect((screen.getByRole("combobox", { name: "Look" }) as HTMLSelectElement).disabled).toBe(true);
    expect((screen.getByRole("combobox", { name: "Collection" }) as HTMLSelectElement).disabled).toBe(true);
    expect(screen.getByText(/\{collections\}/)).toBeTruthy();
  });

  it("picking a built-in look fills look and lookJson", async () => {
    const user = userEvent.setup();
    const onChange = setup({ ...DEFAULT_GLAM_STEP, mix: false });
    const first = looksIn("natural")[0];
    if (!first) throw new Error("no natural looks");
    await user.selectOptions(screen.getByRole("combobox", { name: "Look" }), first.id);
    const next = onChange.mock.calls.at(-1)?.[0] as GlamStep;
    expect(next.look).toBe(first.id);
    expect((JSON.parse(next.lookJson) as { id: string }).id).toBe(first.id);
  });

  it("offers saved looks under Mine and stores their JSON", async () => {
    const user = userEvent.setup();
    const onChange = setup({ ...DEFAULT_GLAM_STEP, mix: false });
    await user.selectOptions(screen.getByRole("combobox", { name: "Collection" }), "mine");
    await waitFor(() => expect(screen.getByRole("option", { name: "My Sparkle" })).toBeTruthy());
    await user.selectOptions(screen.getByRole("combobox", { name: "Look" }), "mine-abc");
    expect(onChange.mock.calls.at(-1)?.[0]).toMatchObject({ look: "mine-abc", lookJson: saved.lookJson });
  });

  it("toggles mix collections", async () => {
    const user = userEvent.setup();
    const onChange = setup();
    await user.click(screen.getByRole("switch", { name: "Kawaii" }));
    expect((onChange.mock.calls.at(-1)?.[0] as GlamStep).mixCollections).toEqual(["moods", "y2k"]);
  });
});
