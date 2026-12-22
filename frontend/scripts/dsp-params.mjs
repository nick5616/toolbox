// Writes core/arrange/render/params.json: every DSP device's knobs and ranges,
// read from frontend/src/blocks/dsp/<id>/dsp.ts, so Go can turn 0..1 knob
// values into real ones. Run from frontend/: node scripts/dsp-params.mjs
// (--check prints instead of writing).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
// --dsp <dir> reads devices from elsewhere (another checkout).
const at = process.argv.indexOf("--dsp");
const dsp = at > 0 ? resolve(process.argv[at + 1]) : resolve(here, "../src/blocks/dsp");
const out = resolve(here, "../../core/arrange/render/params.json");

const ids = readdirSync(dsp, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(dsp, d.name, "dsp.ts")))
  .map((d) => d.name)
  .sort();

// The same hash core/arrange/render's test computes.
const hash = createHash("sha256");
for (const id of ids) hash.update(`${id}\n`).update(readFileSync(join(dsp, id, "dsp.ts"), "utf8").replace(/\r\n/g, "\n"));

const devices = {};
const vite = await createServer({ configFile: false, root: resolve(dsp, "../../.."), logLevel: "error", server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true } });
try {
  for (const id of ids) {
    const def = (await vite.ssrLoadModule(join(dsp, id, "dsp.ts"))).default;
    devices[def.id] = {
      params: def.params.map((p) => ({ id: p.id, min: p.min, max: p.max, def: p.def, scale: p.scale ?? "lin", ...(p.choices ? { choices: p.choices } : {}) })),
    };
  }
} finally {
  await vite.close();
}

const json = `${JSON.stringify({ source: hash.digest("hex"), devices }, null, 1)}\n`;
if (process.argv.includes("--check")) process.stdout.write(json);
else writeFileSync(out, json);
