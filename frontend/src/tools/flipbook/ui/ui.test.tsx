import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Badge, Button, Popover, Slider, Swatch, Tray, TraySeparator } from "./index";

describe("Flipbook kit", () => {
  it("a button carries its tooltip and, icon-only, its name", () => {
    render(<Button icon="camera" tip="Shoot stop-motion" kbd="C" />);
    const b = screen.getByRole("button", { name: "Shoot stop-motion" });
    expect(b.getAttribute("data-tip")).toBe("Shoot stop-motion");
    expect(b.getAttribute("data-tip-kbd")).toBe("C");
  });

  it("a disabled button stays reachable, says why and doesn't fire", async () => {
    const onClick = vi.fn();
    render(
      <Button tip="New frame" disabled reason="999 frames is the limit" onClick={onClick}>
        New frame
      </Button>,
    );
    const b = screen.getByRole("button", { name: "New frame" });
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(b.getAttribute("data-tip")).toContain("999 frames is the limit");
    await userEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("a toggle reports its state", () => {
    render(<Button icon="layers" tip="Onion skin" pressed />);
    expect(screen.getByRole("button", { name: "Onion skin" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("a tray is a labelled toolbar", () => {
    render(
      <Tray label="Tools" vertical>
        <Button icon="pencil" tip="Pen" />
        <TraySeparator />
        <Button icon="eraser" tip="Eraser" />
      </Tray>,
    );
    expect(screen.getByRole("toolbar", { name: "Tools" }).getAttribute("aria-orientation")).toBe("vertical");
  });

  it("the live badge is a status; a plain one isn't", () => {
    render(
      <>
        <Badge kind="live" tip="The camera is on">
          Camera on
        </Badge>
        <Badge tip="Frames">12 / 48</Badge>
      </>,
    );
    expect(screen.getByRole("status").textContent).toContain("Camera on");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("a slider reports its value text and changes", async () => {
    const onChange = vi.fn();
    render(<Slider label="Ghost" value={40} min={0} max={100} format={(v) => `${v}%`} onChange={onChange} />);
    const s = screen.getByLabelText("Ghost");
    expect(s.getAttribute("aria-valuetext")).toBe("40%");
    fireEvent.change(s, { target: { value: "55" } });
    expect(onChange).toHaveBeenCalledWith(55);
  });

  it("a swatch has a name, a state and an inline colour (document data)", async () => {
    const onEdit = vi.fn();
    render(<Swatch color="#e5533d" tip="Tomato, ink 2" selected onEdit={onEdit} />);
    const s = screen.getByRole("button", { name: "Tomato, ink 2" });
    expect(s.getAttribute("aria-pressed")).toBe("true");
    expect(s.style.background).toContain("rgb(229, 83, 61)");
    await userEvent.dblClick(s);
    expect(onEdit).toHaveBeenCalled();
  });

  it("a popover opens as a dialog and closes on Escape", async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Popover open={false} title="Inks" anchor={null} onClose={onClose}>
        body
      </Popover>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(
      <Popover open title="Inks" anchor={null} onClose={onClose}>
        body
      </Popover>,
    );
    expect(screen.getByRole("dialog", { name: "Inks" })).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
});
