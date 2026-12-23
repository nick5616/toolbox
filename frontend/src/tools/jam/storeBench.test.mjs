// Plain JS: it needs Node modules, and the app has no Node types.
/** How much of real time Jam's board takes: 8 stems, then Geode, then the Bend devices. */
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { build } from "vite";
import { describe, expect, it } from "vitest";

describe("the board's cost", () => {
  it("8 stems, Geode and Bend", async () => {
    const dir = await mkdtemp(join(tmpdir(), "jambench-"));
    try {
      await build({
        configFile: false,
        logLevel: "silent",
        publicDir: false,
        resolve: { alias: { "@": join(process.cwd(), "src") } },
        build: { outDir: dir, emptyOutDir: true, minify: false, lib: { entry: join(process.cwd(), "src/tools/jam/storeBench.entry.ts"), formats: ["es"], fileName: () => "bench.mjs" } },
      });
      const script = `import(${JSON.stringify(join(dir, "bench.mjs"))}).then((m) => console.log(JSON.stringify(m.run())))`;
      const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script]);
      const r = JSON.parse(stdout);
      const pc = (v) => `${(v * 100).toFixed(1)}%`;
      console.log(`share of real time: 8 stems ${pc(r.board)}, +Geode ${pc(r.geode)}, +Geode+trade+tension+memory ${pc(r.bend3)}, everything ${pc(r.all)}, Bend without Geode ${pc(r.bendOnly)}`);
      expect(r.all).toBeLessThan(0.9);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 180000);
});
