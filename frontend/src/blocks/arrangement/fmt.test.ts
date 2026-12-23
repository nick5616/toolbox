import { describe, expect, it } from "vitest";
import { barToSec, formatDb, formatLength, formatPosition, formatTime, normaliseKey, parseLength, parseNumber, parsePosition, secToBar, spokenLength, KEYS } from "./fmt";

describe("bars and beats", () => {
  it("writes positions from 1 and lengths from 0", () => {
    expect(formatPosition(0)).toBe("1");
    expect(formatPosition(8.25)).toBe("9.2");
    expect(formatPosition(8.3125)).toBe("9.2.2");
    expect(formatPosition(0, true)).toBe("1.1.1");
    expect(formatLength(4)).toBe("4");
    expect(formatLength(1.5)).toBe("1.2");
    expect(spokenLength(1.25)).toBe("1 bar 1 beat");
  });
  it("reads back exactly what it wrote", () => {
    for (const v of [0, 0.25, 1.0625, 7.999, 128.515625, 3.0001]) {
      expect(parsePosition(formatPosition(v))).toBeCloseTo(v, 3);
      expect(parseLength(formatLength(v))).toBeCloseTo(v, 3);
    }
  });
  it("takes other ways of saying it, and refuses nonsense", () => {
    expect(parseLength("1/2")).toBe(0.5);
    expect(parseLength("3 beats")).toBe(0.75);
    expect(parseLength("-2 bars")).toBe(-2);
    expect(parsePosition("0")).toBeNull();
    expect(parsePosition("soon")).toBeNull();
    expect(parseNumber("−3,5 dB")).toBe(-3.5);
    expect(parseNumber("+2 st")).toBe(2);
    expect(parseNumber("x")).toBeNull();
  });
  it("turns bars into time and back", () => {
    expect(barToSec(4, 120)).toBe(8);
    expect(secToBar(8, 120)).toBe(4);
    expect(formatTime(83.4)).toBe("1:23.4");
    expect(formatDb(1.5)).toBe("+1.5 dB");
  });
  it("knows its keys", () => {
    expect(KEYS).toHaveLength(24);
    expect(normaliseKey("Db minor")).toBe("C# minor");
    expect(normaliseKey("a#m")).toBe("Bb minor");
    expect(normaliseKey("?")).toBe("");
  });
});
