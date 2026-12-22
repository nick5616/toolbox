/**
 * How much of real time the mixer takes, measured on the bundled code (vitest's
 * own transform makes every cross-module call several times slower). Prints the
 * numbers docs/specs/phase-29-live-audio.md records.
 */
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { build } from "vite";
import { describe, expect, it } from "vitest";

describe("bench", () => {
  it("8 lanes, EQ and filter on each, several heavy devices", async () => {
    const dir = await mkdtemp(join(tmpdir(), "boardbench-"));
    try {
      await build({
        configFile: false,
        logLevel: "silent",
        publicDir: false,
        build: { outDir: dir, emptyOutDir: true, minify: false, lib: { entry: join(process.cwd(), "src/blocks/live-audio/bench.entry.ts"), formats: ["es"], fileName: () => "bench.mjs" } },
      });
      const script = `import(${JSON.stringify(join(dir, "bench.mjs"))}).then((m) => console.log(JSON.stringify(m.run())))`;
      const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script]);
      const r = JSON.parse(stdout) as { plain: number; strips: number; heavy: number; varispeed: number };
      const pc = (v: number) => `${(v * 100).toFixed(1)}%`;
      console.log(`share of real time: 8 lanes plain ${pc(r.plain)}, +eq+filter ${pc(r.strips)}, +8 heavy devices ${pc(r.heavy)}, varispeed +eq+filter ${pc(r.varispeed)}`);
      expect(r.heavy).toBeLessThan(0.8);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180000);
});
