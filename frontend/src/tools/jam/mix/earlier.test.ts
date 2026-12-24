import { beforeEach, expect, it } from "vitest";
import { forget, remember, useEarlier } from "./earlier";

beforeEach(() => useEarlier.setState({ list: [] }));

it("keeps every song once, the latest first, with all its stems", () => {
  remember([{ name: "A", paths: ["a1", "a2"] }, { name: "B", paths: ["b1"] }]);
  remember([{ name: "A", paths: ["a2", "a3"] }]);
  expect(useEarlier.getState().list).toEqual([
    { name: "A", paths: ["a2", "a3", "a1"] },
    { name: "B", paths: ["b1"] },
  ]);
  expect(JSON.parse(localStorage.getItem("jam.earlier")!)).toHaveLength(2);
  forget(useEarlier.getState().list[0]!);
  expect(useEarlier.getState().list.map((x) => x.name)).toEqual(["B"]);
});
