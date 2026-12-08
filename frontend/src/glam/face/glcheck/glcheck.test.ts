// @ts-nocheck -- uses node:child_process/fs/path (the project has no node typings); dev-only, gated by TOOLBOX_GL_CHECK
/**
 * The GL check of the glam face passes (W2): every pass and style rendered in a real WebGL2 context (headless Edge on
 * SwiftShader) on a mannequin drawn from the canonical mesh. Checks: no GL errors; "{}" and amount 0 are BIT-EXACT
 * identities; every styled case changes the picture; and the GLSL colour functions equal glam/math/*.ts on random
 * inputs. Needs Edge, so it runs only with TOOLBOX_GL_CHECK=1 (TOOLBOX_EDGE = the msedge.exe path if it isn't in the
 * default place):
 *   TOOLBOX_GL_CHECK=1 npx vitest run src/glam/face/glcheck
 * Pictures of every case: `node src/glam/face/glcheck/build.mjs && node src/glam/face/glcheck/run.mjs --png <dir>`.
 */
import { execFileSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("glam face passes in a real WebGL2 context", () => {
  it.skipIf(!process.env.TOOLBOX_GL_CHECK)("compile, run, keep identities exact and match the reference maths", () => {
    const dir = __dirname;
    execFileSync(process.execPath, [path.join(dir, "build.mjs")], { encoding: "utf8", timeout: 120000 });
    const out = execFileSync(process.execPath, [path.join(dir, "run.mjs")], { encoding: "utf8", timeout: 280000, maxBuffer: 64 * 1024 * 1024 });
    const res = JSON.parse(out.trim().split("\n").pop());
    const cases = res.cases;
    expect(Object.keys(cases).length).toBeGreaterThan(40);
    for (const [name, c] of Object.entries(cases)) {
      expect(c.glError, `${name}: GL error`).toBe(0);
      if (name.startsWith("id-")) expect(c.diffFromInput, `${name} is an exact identity`).toBe(0);
      else if (name !== "eyes-closed") expect(c.diffFromInput, `${name} changes the picture`).toBeGreaterThan(0.001);
    }
    for (const [name, p] of Object.entries(res.parity)) expect(p.maxDiff, `${name}: GLSL vs reference`).toBeLessThanOrEqual(p.tol);
  }, 420000);
});
