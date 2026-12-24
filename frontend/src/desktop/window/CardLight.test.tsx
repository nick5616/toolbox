import { act, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { useDeps } from "@/state/deps";
import { CardLight } from "./CardLight";

it("shows only while the card is working", () => {
  render(<CardLight />);
  expect(screen.queryByTestId("card-light")).toBeNull();
  act(() => useDeps.setState({ card: { busy: true, name: "NVIDIA GeForce RTX 4070" } }));
  expect(screen.getByRole("status").getAttribute("aria-label")).toBe("Your NVIDIA GeForce RTX 4070 is doing this work");
  act(() => useDeps.setState({ card: { busy: false, name: "NVIDIA GeForce RTX 4070" } }));
  expect(screen.queryByTestId("card-light")).toBeNull();
});
