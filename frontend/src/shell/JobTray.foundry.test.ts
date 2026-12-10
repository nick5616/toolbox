import { describe, expect, it } from "vitest";
import { foundryTrayLine } from "./JobTray";

describe("the job tray's Foundry line", () => {
  it("says what Foundry is doing, or nothing when idle", () => {
    expect(foundryTrayLine(0, 0)).toBe("");
    expect(foundryTrayLine(3, 0)).toBe("Foundry · 3 running");
    expect(foundryTrayLine(3, 1)).toBe("Foundry · 3 running · 1 needs you");
    expect(foundryTrayLine(0, 2)).toBe("Foundry · 2 need you");
  });
});
