import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ASK_TITLE, LiveSetChoice } from "./LiveSetChoice";

const api = vi.hoisted(() => ({
  AbletonTemplate: vi.fn(),
  ChooseAbletonTemplate: vi.fn(),
  PickWith: vi.fn(),
}));
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  HorizonService: { AbletonTemplate: api.AbletonTemplate, ChooseAbletonTemplate: api.ChooseAbletonTemplate },
  FilesService: { PickWith: api.PickWith },
}));

function Sheet() {
  const [on, setOn] = useState<boolean | null>(null);
  return <LiveSetChoice on={on} onChange={setOn} />;
}
const box = () => screen.getByRole<HTMLInputElement>("checkbox");

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("LiveSetChoice", () => {
  it("is ticked by itself once there is a set to fill", async () => {
    api.AbletonTemplate.mockResolvedValue({ creator: "Ableton Live 12.1", problem: "" });
    render(<Sheet />);
    await waitFor(() => expect(box().checked).toBe(true));
    expect(api.PickWith).not.toHaveBeenCalled();
  });

  it("asks for a set right there, then carries on ticked", async () => {
    api.AbletonTemplate.mockResolvedValue({ creator: "", problem: "" });
    api.PickWith.mockResolvedValue(["/sets/mine.als"]);
    api.ChooseAbletonTemplate.mockResolvedValue({ creator: "Ableton Live 12.1", problem: "" });
    render(<Sheet />);
    await waitFor(() => expect(box().disabled).toBe(false));
    expect(box().checked).toBe(false);
    fireEvent.click(box());
    await waitFor(() => expect(box().checked).toBe(true));
    expect(api.PickWith).toHaveBeenCalledWith(ASK_TITLE, [".als"], false);
  });

  it("says in words why a set won't do", async () => {
    api.AbletonTemplate.mockResolvedValue({ creator: "", problem: "" });
    api.PickWith.mockResolvedValue(["/sets/empty.als"]);
    api.ChooseAbletonTemplate.mockRejectedValue(new Error("That set has no sound on an audio track to copy"));
    render(<Sheet />);
    await waitFor(() => expect(box().disabled).toBe(false));
    fireEvent.click(box());
    await screen.findByRole("alert");
    expect(box().checked).toBe(false);
  });
});
