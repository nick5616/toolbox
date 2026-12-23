import { describe, expect, it } from "vitest";
import { layoutFor } from "@/blocks/looks/press";
import { emptyBlock, type Print } from "../model";
import { familyOf, generations, origin } from "./inherit";
import { push, resting, step, still } from "./sway";

const print = (id: string, parents: string[] = []): Print =>
  ({ id, parents, bars: 8, blocks: [emptyBlock("x~a", "t", 0, 4, 0)], sections: [], shifts: [], locked: [] }) as unknown as Print;

describe("the wall", () => {
  it("keeps Go's port of the layout in step with the press", () => {
    // modules/overprint/layout_test.go holds these too
    expect([1, 2, 3, 7, 42, 1000].map((s) => layoutFor(s).layout)).toEqual(["nested", "nested", "rays", "bands", "round", "mirror"]);
  });

  it("reads who a block came from", () => {
    expect(origin("c1-3~a")).toEqual({ side: "a", wild: false });
    expect(origin("c1-dr3~bx")).toEqual({ side: "b", wild: true });
    expect(origin("p12-4")).toEqual({ side: "", wild: false });
  });

  it("puts generations in rows", () => {
    const all = [print("a"), print("b"), print("c", ["a", "b"]), print("d", ["c", "a"]), print("alone")];
    expect(generations(all).get("d")).toBe(2);
    const f = familyOf(all);
    expect(f.rows).toBe(3);
    expect(f.nodes.map((n) => n.print.id)).not.toContain("alone");
  });

  it("sways and settles", () => {
    let s = push(still(0.01), 0.9);
    for (let i = 0; i < 20; i++) s = step(s, 0.01, 1 / 60);
    expect(resting(s, 0.01)).toBe(false);
    for (let i = 0; i < 400; i++) s = step(s, 0.01, 1 / 60);
    expect(resting(s, 0.01)).toBe(true);
  });
});
