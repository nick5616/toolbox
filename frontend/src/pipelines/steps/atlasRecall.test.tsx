import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return {
    ...actual,
    RecallService: { Projects: async () => [{ id: "p1", name: "Synth build" }] },
    FilesService: { PickFolder: async () => "C:\\lib\\Talks" },
  };
});

import { deriveParams, resolvePointer } from "../params";
import { stepUI } from "./index";
import { DEFAULT_ATLAS_STEP, DEFAULT_RECALL_STEP, parseAtlasStep, parseRecallStep } from "./atlasRecall";

// What modules/atlas and modules/recall StepDefaults() marshal to.
const GO_ATLAS = '{"limit":10,"similar":true}';
const GO_RECALL = '{"question":"What did I work on this week?","scope":{"kind":"week","ref":""},"limit":8}';

describe("Find related step", () => {
  const ui = stepUI("atlas")!;
  it("is registered and mirrors the Go defaults", () => {
    expect(ui).toBeDefined();
    expect(JSON.stringify(DEFAULT_ATLAS_STEP)).toBe(GO_ATLAS);
    expect(parseAtlasStep(GO_ATLAS)).toEqual(DEFAULT_ATLAS_STEP);
  });
  it("fills what is missing or out of range and keeps unknown fields", () => {
    expect(parseAtlasStep("{}")).toEqual(DEFAULT_ATLAS_STEP);
    expect(parseAtlasStep("not json")).toEqual(DEFAULT_ATLAS_STEP);
    expect(parseAtlasStep('{"limit":99,"similar":false,"extra":1}')).toEqual({ limit: 10, similar: false, extra: 1 });
    expect(parseAtlasStep('{"limit":2.6}').limit).toBe(3);
  });
  it("has labelled parameters that resolve in the defaults", () => {
    const params = deriveParams(GO_ATLAS, ui.params);
    expect(params.map((p) => p.label)).toEqual(["Most related to keep", "Include look-alikes"]);
    for (const ptr of Object.keys(ui.params ?? {})) expect(resolvePointer(JSON.parse(GO_ATLAS), ptr)).not.toBeUndefined();
  });
  it("edits its options", async () => {
    const onChange = vi.fn();
    const Editor = ui.Editor as React.ComponentType<{ value: unknown; onChange: (v: unknown) => void; check: undefined; vars: [] }>;
    render(<Editor value={DEFAULT_ATLAS_STEP} onChange={onChange} check={undefined} vars={[]} />);
    await userEvent.click(screen.getByRole("switch", { name: /look or read alike/i }));
    expect(onChange).toHaveBeenCalledWith({ limit: 10, similar: false });
  });
});

describe("Ask your notes step", () => {
  const ui = stepUI("recall")!;
  it("is registered and mirrors the Go defaults", () => {
    expect(ui).toBeDefined();
    expect(JSON.stringify(DEFAULT_RECALL_STEP)).toBe(GO_RECALL);
    expect(parseRecallStep(GO_RECALL)).toEqual(DEFAULT_RECALL_STEP);
  });
  it("sanitises", () => {
    expect(parseRecallStep("{}")).toEqual(DEFAULT_RECALL_STEP);
    const p = parseRecallStep('{"question":"Hi {x}","scope":{"kind":"bogus","ref":3},"limit":40}');
    expect(p).toEqual({ question: "Hi {x}", scope: { kind: "week", ref: "" }, limit: 8 });
    expect(parseRecallStep('{"scope":"x"}').scope.kind).toBe("week");
  });
  it("has labelled parameters (at most 4 primaries) that resolve in the defaults", () => {
    const params = deriveParams(GO_RECALL, ui.params);
    expect(params.filter((p) => p.primary).length).toBeLessThanOrEqual(4);
    for (const p of params) expect(ui.params?.[p.pointer]?.label, p.pointer).toBeTruthy();
    for (const ptr of Object.keys(ui.params ?? {})) expect(resolvePointer(JSON.parse(GO_RECALL), ptr)).not.toBeUndefined();
    const choice = params.find((p) => p.pointer === "/scope/kind")!;
    expect(choice.type).toBe("choice");
    expect(choice.choices?.length).toBe(5);
  });
  it("picks a project or a folder for the scope", async () => {
    const onChange = vi.fn();
    const Editor = ui.Editor as React.ComponentType<{ value: unknown; onChange: (v: unknown) => void; check: undefined; vars: { name: string; label: string }[] }>;
    const { rerender } = render(<Editor value={DEFAULT_RECALL_STEP} onChange={onChange} check={undefined} vars={[{ name: "name", label: "File name" }]} />);
    await userEvent.click(screen.getByRole("radio", { name: "A project" }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith({ ...DEFAULT_RECALL_STEP, scope: { kind: "project", ref: "p1" } }));
    rerender(<Editor value={{ ...DEFAULT_RECALL_STEP, scope: { kind: "folder", ref: "" } }} onChange={onChange} check={undefined} vars={[]} />);
    await userEvent.click(screen.getByRole("button", { name: "Choose…" }));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ ...DEFAULT_RECALL_STEP, scope: { kind: "folder", ref: "C:\\lib\\Talks" } }));
  });
});
