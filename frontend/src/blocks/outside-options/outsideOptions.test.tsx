import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, FilesService: { PickFolder: vi.fn(async () => "/picked"), PickWith: vi.fn(async () => ["/picked.txt"]) } };
});

import { SAMPLE_OPTIONS } from "./fixture";
import { OutsideOptionsForm, defaultsOf, optionsSummary, sanitizeValues, type OptionValues } from "./index";
import type { OutsideOption } from "@/lib/api";

describe("option values", () => {
  it("defaults come from the typed default fields", () => {
    expect(defaultsOf(SAMPLE_OPTIONS)).toEqual({ workers: 1, subtitles: "off", moments: true, note: "", quality: "b" });
  });

  it("sanitises over the defaults: wrong types, out-of-range numbers and unknown choices", () => {
    expect(sanitizeValues({ workers: 99, subtitles: "burn", moments: "yes", note: 5, quality: "zzz", extra: 1 }, SAMPLE_OPTIONS)).toEqual({
      workers: 8,
      subtitles: "burn",
      moments: true,
      note: "",
      quality: "b",
    });
    expect(sanitizeValues("junk", SAMPLE_OPTIONS)).toEqual(defaultsOf(SAMPLE_OPTIONS));
    expect(sanitizeValues({ workers: "3" }, SAMPLE_OPTIONS).workers).toBe(1);
  });

  it("summarises what differs from the defaults", () => {
    const d = defaultsOf(SAMPLE_OPTIONS);
    expect(optionsSummary(SAMPLE_OPTIONS, d)).toBe("Defaults");
    expect(optionsSummary(SAMPLE_OPTIONS, { ...d, subtitles: "burn", moments: false })).toBe("Subtitles: Burned in · Funny moments: Off");
  });
});

describe("OutsideOptionsForm", () => {
  const values = defaultsOf(SAMPLE_OPTIONS);

  it("renders each type: stepper, segmented (<= 4), select (> 4), switch, text", () => {
    render(<OutsideOptionsForm options={SAMPLE_OPTIONS} values={values} onChange={() => undefined} />);
    expect(screen.getByLabelText("Videos at once")).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Burned in" })).toBeTruthy();
    expect(screen.getByLabelText("Quality").tagName).toBe("SELECT");
    expect(screen.getByRole("switch", { name: "Funny moments" })).toBeTruthy();
    expect(screen.getByLabelText("Note")).toBeTruthy();
  });

  it("shows only the primary or only the other options", () => {
    const { unmount } = render(<OutsideOptionsForm options={SAMPLE_OPTIONS} values={values} onChange={() => undefined} show="primary" />);
    expect(screen.getByLabelText("Videos at once")).toBeTruthy();
    expect(screen.queryByLabelText("Note")).toBeNull();
    unmount();
    render(<OutsideOptionsForm options={SAMPLE_OPTIONS} values={values} onChange={() => undefined} show="rest" />);
    expect(screen.queryByLabelText("Videos at once")).toBeNull();
    expect(screen.getByLabelText("Note")).toBeTruthy();
  });

  it("reports an edit with every other value kept", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<OutsideOptionsForm options={SAMPLE_OPTIONS} values={values} onChange={onChange} />);
    await user.click(screen.getByRole("radio", { name: "Burned in" }));
    expect(onChange).toHaveBeenCalledWith({ ...values, subtitles: "burn" });
    await user.click(screen.getByRole("switch", { name: "Funny moments" }));
    expect(onChange).toHaveBeenLastCalledWith({ ...values, moments: false });
  });

  it("picks a file or folder for path options", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const opts: OutsideOption[] = [{ ...SAMPLE_OPTIONS[3]!, id: "dir", label: "Data folder", type: "folder" }];
    const v: OptionValues = { dir: "" };
    render(<OutsideOptionsForm options={opts} values={v} onChange={onChange} />);
    await user.click(screen.getByRole("button", { name: "Choose…" }));
    expect(onChange).toHaveBeenCalledWith({ dir: "/picked" });
  });
});
