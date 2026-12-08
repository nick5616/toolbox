import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sources = import.meta.glob("./**/*.{ts,tsx}", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;
/** vitest runs with cwd = frontend/ */
const css: Record<string, string> = { "ui/glam.module.css": readFileSync("src/tools/glam/ui/glam.module.css", "utf8") };

const notTests = Object.entries(sources).filter(([f]) => !/\.test\.tsx?$/.test(f));

describe("Glam's sources", () => {
  it("has files to check", () => {
    expect(notTests.length).toBeGreaterThan(10);
  });

  it("never touches the camera or the microphone (SPEC §1: no camera in this phase)", () => {
    for (const [file, text] of notTests) {
      expect(text, file).not.toMatch(/getUserMedia|MediaRecorder|enumerateDevices|ImageCapture/);
    }
  });

  it("takes every UI colour from the --gl-* tokens (no colour literals in the component CSS)", () => {
    expect(Object.keys(css).length).toBeGreaterThan(0);
    for (const [file, text] of Object.entries(css)) {
      const stripped = text.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(stripped, file).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(stripped, file).not.toMatch(/\brgba?\(/);
    }
  });

  it("imports no other tool (only the kit, components, blocks, lib, glam and grade's engine)", () => {
    for (const [file, text] of notTests) {
      for (const m of text.matchAll(/from\s+["']([^"']+)["']/g)) {
        const spec = m[1] as string;
        if (/^@\/tools\//.test(spec)) expect(spec, file).toMatch(/^@\/tools\/_kit/);
        if (/^\.\.\/\.\.\//.test(spec)) expect(spec, file).toMatch(/^\.\.\/\.\.\/_kit/);
      }
    }
  });
});
