// Bundles entry.ts (the GL check harness) with Vite's JS API into <repo>/.dev/glam-glcheck/dist/bundle.js. Used by glcheck.test.ts.
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
const here = path.dirname(fileURLToPath(import.meta.url));
const FE = path.resolve(here, "../../../..");
const out = path.resolve(FE, "../.dev/glam-glcheck");
const { build } = await import(pathToFileURL(path.join(FE, "node_modules/vite/dist/node/index.js")).href);
await build({
  root: FE,
  configFile: false,
  logLevel: "warn",
  resolve: { alias: { "@": path.join(FE, "src") } },
  build: {
    outDir: path.join(out, "dist"),
    emptyOutDir: true,
    minify: false,
    lib: { entry: path.join(here, "entry.ts"), formats: ["iife"], name: "GlamCheck", fileName: () => "bundle.js" },
  },
});
console.log("built");
