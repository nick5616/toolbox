import { act, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { Blueprint, type BlueprintProps } from "./Blueprint";
import { TransportBar } from "./TransportBar";
import { LanePlayer } from "./player";
import { normal } from "./scores";
import type { Block } from "./model";

vi.mock("@/lib/api", () => ({ MediaService: { URLFor: async (p: string) => p } }));

const changes = vi.fn();
function Harness(props: Partial<BlueprintProps> & { start?: string[] }) {
  const demo = React.useMemo(normal, []);
  const [score, setScore] = React.useState(demo.score);
  const [selection, setSelection] = React.useState(props.start ?? []);
  return (
    <Blueprint score={score} bodies={demo.bodies} selection={selection} onSelect={setSelection} playheadBar={10} onSeek={() => {}} locked={demo.locked}
      view={{ from: 0, to: 40 }} onView={() => {}} breaks={demo.breaks}
      onChange={(blocks: Block[], phase) => {
        changes(blocks, phase);
        setScore((s) => ({ ...s, blocks }));
      }}
      {...props} />
  );
}

const grid = () => screen.getByRole("listbox");
const last = () => changes.mock.calls.at(-1)![0] as Block[];
const block = (id: string) => last().find((b) => b.id === id)!;

describe("Blueprint", () => {
  it("edits from the keyboard, with start and end for undo", () => {
    changes.mockClear();
    render(<Harness start={["d1"]} />);
    fireEvent.keyDown(grid(), { key: "ArrowRight", ctrlKey: true });
    expect(changes.mock.calls.map((c) => c[1])).toEqual(["start", "end"]);
    expect(block("d1").bar).toBe(4.25);
    fireEvent.keyDown(grid(), { key: "m" });
    expect(block("d1").muted).toBe(true);
    fireEvent.keyDown(grid(), { key: "d" });
    expect(last()).toHaveLength(22);
  });

  it("walks the blocks and says what they are", () => {
    render(<Harness />);
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
    const id = grid().getAttribute("aria-activedescendant")!;
    expect(document.getElementById(id)!.textContent).toBe("Lead vocal, topline take 3, bar 9, 8 bars, looping");
    fireEvent.keyDown(grid(), { key: "ArrowRight" });
    expect(document.getElementById(grid().getAttribute("aria-activedescendant")!)!.textContent).toContain("bar 25");
  });

  it("splits at the playhead", () => {
    changes.mockClear();
    render(<Harness start={["v1"]} />);
    fireEvent.keyDown(grid(), { key: "s" });
    expect(block("v1")).toMatchObject({ bar: 8, bars: 2 });
    expect(last()).toHaveLength(23);
  });

  it("takes typed numbers", () => {
    render(<Harness start={["b1"]} />);
    const start = screen.getByLabelText("Start") as HTMLInputElement;
    expect(start.value).toBe("9");
    fireEvent.change(start, { target: { value: "11.3" } });
    fireEvent.keyDown(start, { key: "Enter" });
    expect(block("b1").bar).toBe(10.5);
  });

  it("changes nothing that is locked or read only", () => {
    changes.mockClear();
    const { unmount } = render(<Harness start={["p1"]} />);
    fireEvent.keyDown(grid(), { key: "Delete" });
    fireEvent.keyDown(grid(), { key: "m" });
    expect(changes).not.toHaveBeenCalled();
    unmount();
    render(<Harness start={["b1"]} readOnly />);
    fireEvent.keyDown(grid(), { key: "Delete" });
    expect(changes).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Split" })).toBeNull();
  });

  it("lists the broken promises", () => {
    const seek = vi.fn();
    render(<Harness onSeek={seek} />);
    fireEvent.click(screen.getByRole("button", { name: /cut in the middle of a word/ }));
    expect(seek).toHaveBeenCalledWith(16);
  });

  it("draws over the timeline with the same scale", () => {
    render(<Harness overlay={(xOf) => <span data-testid="o">{xOf(20)}</span>} />);
    expect(Number(screen.getByTestId("o").textContent)).toBeCloseTo(400);
  });
});

describe("TransportBar", () => {
  it("shows the position without re-rendering and takes a typed one", () => {
    const player = new LanePlayer();
    render(<TransportBar player={player} tempoBpm={120} bars={8} musicalKey="D minor" />);
    const pos = screen.getByLabelText(/Position/) as HTMLInputElement;
    act(() => player.seek(2.25));
    expect(pos.value).toBe("3.2.1");
    fireEvent.change(pos, { target: { value: "5" } });
    fireEvent.keyDown(pos, { key: "Enter" });
    expect(player.bar()).toBe(4);
    expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("D minor");
    player.release();
  });
});
