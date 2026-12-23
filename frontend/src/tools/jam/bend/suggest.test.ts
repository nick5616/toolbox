import { describe, expect, it } from "vitest";
import { control } from "../controls";
import { suggest, type SuggestInput } from "./suggest";

const channels = [
  { id: "c1", name: "drums", role: "drums", side: "a" },
  { id: "c2", name: "keys", role: "music", side: "a" },
  { id: "c3", name: "vocals", role: "lead-vocal", side: "b" },
];
const at = (bar: number, values: Record<string, number> = {}): SuggestInput => ({ channels, bar, value: (t, id) => values[`${t}/${id}`] ?? 0 });

describe("what next", () => {
  it("offers three different moves on controls that exist", () => {
    for (let bar = 0; bar < 32; bar++) {
      const three = suggest(at(bar));
      expect(three).toHaveLength(3);
      expect(new Set(three.map((s) => s.id)).size).toBe(3);
      for (const s of three) for (const st of s.steps) expect(control(st.id)).toBeDefined();
      expect(suggest(at(bar))).toEqual(three);
    }
  });
  it("builds at the end of a phrase and brings back what is muted", () => {
    expect(suggest(at(6)).map((s) => s.id)).toContain("tension");
    expect(suggest(at(2)).map((s) => s.id)).not.toContain("tension");
    expect(suggest(at(6, { "c2/mute": 1 }))[0]!.title).toBe("Bring keys back");
  });
});
