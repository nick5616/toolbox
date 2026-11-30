import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FilesService: { PickFolder: vi.fn(), PickWith: vi.fn() } };
});

import { SAMPLE_OPTIONS, sampleModule } from "@/blocks/outside-options/fixture";
import { defaultsOf } from "@/blocks/outside-options";
import { useModules } from "@/state/modules";
import { deriveParams, paramsOf } from "../params";
import { stepUI } from "./index";
import { outsideParams, outsideStepUI } from "./outside";

const VARS = [{ name: "name", label: "File name" }];
const defaultsJson = JSON.stringify(defaultsOf(SAMPLE_OPTIONS));

describe("outside step editor", () => {
  it("is the registry's fallback for ext-* types only", () => {
    useModules.getState().setAll([sampleModule()]);
    expect(stepUI("ext-sample")).toBeDefined();
    expect(stepUI("ext-sample")?.type).toBe("ext-sample");
    expect(stepUI("not-a-tool")).toBeUndefined();
  });

  it("is memoised per type until the descriptor's options change", () => {
    useModules.getState().setAll([sampleModule()]);
    const a = outsideStepUI("ext-sample");
    expect(outsideStepUI("ext-sample")).toBe(a);
    useModules.getState().setAll([sampleModule({ options: SAMPLE_OPTIONS.slice(0, 2) })]);
    expect(outsideStepUI("ext-sample")).not.toBe(a);
  });

  it("parses over the defaults: wrong types become the default, unknown fields go", () => {
    useModules.getState().setAll([sampleModule()]);
    const ui = outsideStepUI("ext-sample");
    expect(ui.parse("")).toEqual(defaultsOf(SAMPLE_OPTIONS));
    expect(ui.parse("[1]")).toEqual(defaultsOf(SAMPLE_OPTIONS));
    expect(ui.parse(JSON.stringify({ workers: "many", subtitles: "burn", moments: false, junk: 1, quality: "zzz", note: "hi {name}" }))).toEqual({
      workers: 1,
      subtitles: "burn",
      moments: false,
      note: "hi {name}",
      quality: "b",
    });
  });

  it("edits an option and keeps the others", async () => {
    useModules.getState().setAll([sampleModule()]);
    const ui = outsideStepUI("ext-sample");
    const onChange = vi.fn();
    const user = userEvent.setup();
    const value = ui.parse("{}");
    render(<ui.Editor value={value} onChange={onChange} check={undefined} vars={VARS} />);
    await user.click(screen.getByRole("radio", { name: "Subtitle file" }));
    expect(onChange).toHaveBeenCalledWith({ ...value, subtitles: "srt" });
  });

  it("text options are template fields that take {vars}", () => {
    useModules.getState().setAll([sampleModule()]);
    const ui = outsideStepUI("ext-sample");
    render(<ui.Editor value={{ ...ui.parse("{}"), note: "for {name}" }} onChange={() => undefined} check={undefined} vars={VARS} />);
    expect(screen.getByDisplayValue("for {name}")).toBeTruthy();
  });

  it("derives its parameters from the manifest: labels, types, choices, primaries", () => {
    useModules.getState().setAll([sampleModule()]);
    const ui = outsideStepUI("ext-sample");
    const params = deriveParams(defaultsJson, ui.params);
    expect(params.map((p) => [p.pointer, p.label, p.type])).toEqual([
      ["/workers", "Videos at once", "number"],
      ["/subtitles", "Subtitles", "choice"],
      ["/moments", "Funny moments", "toggle"],
      ["/note", "Note", "text"],
      ["/quality", "Quality", "choice"],
    ]);
    expect(params[0]).toMatchObject({ primary: true, min: 1, max: 8 });
    expect(params.filter((p) => p.primary)).toHaveLength(1);
    expect(params[1]?.choices?.map((c) => c.value)).toEqual(["off", "srt", "burn"]);
    // Every visible parameter has an explicit label (what steps/params.test.ts demands of built-in steps).
    for (const p of params) expect(ui.params?.[p.pointer]?.label).toBe(p.label);
    // The pipeline code reaches the same metadata through the registry.
    expect(paramsOf("ext-sample", defaultsJson).map((p) => p.label)).toEqual(params.map((p) => p.label));
  });

  it("shows at most four primaries", () => {
    const many = SAMPLE_OPTIONS.map((o) => ({ ...o, primary: true }));
    const ov = outsideParams(many);
    expect(Object.values(ov).filter((o) => o.primary)).toHaveLength(4);
  });

  it("an unknown tool gets an editor with a hint, and parses to {}", () => {
    useModules.getState().setAll([]);
    const ui = outsideStepUI("ext-gone");
    expect(ui.parse('{"a":1}')).toEqual({});
    render(<ui.Editor value={{}} onChange={() => undefined} check={undefined} vars={[]} />);
    expect(screen.getByText("This tool isn't available.")).toBeTruthy();
  });
});
