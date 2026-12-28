import { describe, expect, it } from "vitest";
import { checksumError, fileResultNotes, normalizeChecksum, parseFileResult, suggestsFileMode } from "./fileMode";

const HEX = "ab".repeat(32);

describe("suggestsFileMode", () => {
  it.each([
    ["https://x.com/a/setup.exe", true],
    ["https://x.com/a/pack.ZIP?dl=1", true],
    ["https://x.com/a/doc.pdf#page=2", true],
    ["https://x.com/a/disk.iso", true],
    ["https://x.com/a/my%20file.7z", true],
    ["https://x.com/a/clip.mp4", false],
    ["https://x.com/watch?v=abc.zip", false],
    ["https://x.com/a/noext", false],
    ["https://x.com/a.zip/", false],
    ["not a url", false],
  ])("%s -> %s", (u, want) => expect(suggestsFileMode(u)).toBe(want));
});

describe("checksum", () => {
  it("normalises", () => {
    expect(normalizeChecksum("")).toBe("");
    expect(normalizeChecksum(`  ${HEX.toUpperCase()} `)).toBe(HEX);
    expect(normalizeChecksum(`SHA256:${HEX}`)).toBe(HEX);
    expect(normalizeChecksum("abc")).toBeNull();
    expect(normalizeChecksum("g".repeat(64))).toBeNull();
    expect(normalizeChecksum(`md5:${HEX}`)).toBeNull();
  });
  it("errors only when something invalid is typed", () => {
    expect(checksumError("")).toBeUndefined();
    expect(checksumError(HEX)).toBeUndefined();
    expect(checksumError("12")).toMatch(/64 hex/);
  });
});

describe("file result", () => {
  const base = { url: "https://x.com/a.pdf", file: "C:\\Lib\\Downloads\\a.pdf", bytes: 3, sha256: HEX, kind: "program", program: true, extMismatch: true };
  it("parses and rejects", () => {
    expect(parseFileResult(JSON.stringify(base))).toMatchObject({ sha256: HEX, program: true });
    expect(parseFileResult("")).toBeNull();
    expect(parseFileResult("{}")).toBeNull();
    expect(parseFileResult("nope")).toBeNull();
  });
  it("writes the program and mismatch lines", () => {
    const notes = fileResultNotes(base);
    expect(notes[0]).toBe("This is a program. Scan it (right-click → Scan with Microsoft Defender on Windows) before you run it.");
    expect(notes[1]).toBe("Named .pdf but it is a program");
    expect(fileResultNotes({ ...base, program: false, extMismatch: false, kind: "archive" })).toEqual([]);
  });
});
