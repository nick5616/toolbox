import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

const list = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api", async (orig) => {
  const actual = await orig<typeof import("@/lib/api")>();
  return { ...actual, BoardsService: { List: () => list() } };
});

import { ProjectKind, type ProjectInfo } from "@/lib/api";
import { deriveParams } from "../params";
import { BUILTIN_VARS } from "../vars";
import { boardOptions, DEFAULT_BOARDS_STEP, parseBoardsStep, type BoardsStepOptions } from "./boards";
import { stepUI, type StepUI } from "./index";

afterEach(() => cleanup());

const board = (id: string, name: string): ProjectInfo => ({ id, name, kind: ProjectKind.ProjectBoard, thumb: "", items: 3, missing: 0, updatedAt: 1, flags: [] });

function mount(json: string) {
  const ui = stepUI("boards") as StepUI<BoardsStepOptions>;
  const last = { value: ui.parse(json) };
  function Harness(): ReactElement {
    const [value, setValue] = useState(last.value);
    return (
      <ui.Editor
        value={value}
        vars={BUILTIN_VARS.map((v) => ({ ...v }))}
        check={undefined}
        onChange={(next) => {
          last.value = next;
          setValue(next);
        }}
      />
    );
  }
  render(<Harness />);
  return last;
}

describe("Add to board step", () => {
  it("parses over the defaults and keeps what it doesn't know", () => {
    expect(parseBoardsStep("{}")).toEqual(DEFAULT_BOARDS_STEP);
    expect(parseBoardsStep("not json")).toEqual(DEFAULT_BOARDS_STEP);
    expect(parseBoardsStep('{"boardId":"b1","palette":true,"extra":1}')).toEqual({ boardId: "b1", boardName: "", palette: true, extra: 1 });
    expect(parseBoardsStep('{"boardId":5,"palette":"yes"}')).toEqual(DEFAULT_BOARDS_STEP);
  });

  it("matches the Go defaults (a Go test pins the same JSON)", () => {
    expect(JSON.stringify(DEFAULT_BOARDS_STEP)).toBe('{"boardId":"","boardName":"","palette":false}');
  });

  it("has a registered editor with deliberate parameter labels", () => {
    const ui = stepUI("boards");
    expect(ui).toBeDefined();
    const params = deriveParams(JSON.stringify(DEFAULT_BOARDS_STEP), ui?.params ?? {});
    expect(params.map((p) => p.pointer).sort()).toEqual(["/boardName", "/palette"]);
    expect(params.every((p) => ui?.params?.[p.pointer]?.label)).toBe(true);
  });

  it("offers a name field until a board is picked", async () => {
    list.mockResolvedValue([board("b1", "Mood"), board("b2", "Gear")]);
    const last = mount("{}");
    expect(screen.getByText("Board name")).toBeTruthy();
    const select = await screen.findByRole("combobox").catch(() => null);
    expect(select).toBeTruthy();
    expect(last.value.boardId).toBe("");
  });

  it("toggles colours", async () => {
    list.mockResolvedValue([]);
    const last = mount("{}");
    fireEvent.click(await screen.findByRole("switch", { name: /add colours/i }));
    await waitFor(() => expect(last.value.palette).toBe(true));
  });

  it("lists the boards and flags a vanished one", () => {
    const items = [board("b1", "Mood")];
    expect(boardOptions(items, false, "b1").map((o) => o.label)).toEqual(["A board with the name below", "Mood"]);
    expect(boardOptions(items, false, "gone").map((o) => o.label)).toContain("(this board is gone)");
    expect(boardOptions(items, true, "")[0]?.label).toBe("Loading…");
  });
});
