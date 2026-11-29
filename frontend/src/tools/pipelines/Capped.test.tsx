import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Capped } from "./Capped";

describe("Capped", () => {
  it("lists the first items and the rest on demand", () => {
    const items = Array.from({ length: 1300 }, (_, i) => `f${i}`);
    render(
      <div>
        <Capped items={items} noun="files">
          {(f) => <span key={f}>{f}</span>}
        </Capped>
      </div>,
    );
    expect(screen.getAllByText(/^f\d+$/)).toHaveLength(100);
    fireEvent.click(screen.getByRole("button", { name: "Show all 1,300 files" }));
    expect(screen.getAllByText(/^f\d+$/)).toHaveLength(1300);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows short lists whole", () => {
    render(
      <ul>
        <Capped items={["a", "b"]} noun="jobs" inList>
          {(f) => <li key={f}>{f}</li>}
        </Capped>
      </ul>,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});
