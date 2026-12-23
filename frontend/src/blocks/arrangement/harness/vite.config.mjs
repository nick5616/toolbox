// The LanePlayer browser harness. Not part of the app. FIX = a folder of
// generated sounds outside the repo, holding kit-120/*.wav.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here("."),
  publicDir: process.env.FIX,
  resolve: { alias: { "@": here("../../.."), "@bindings": here("../../../../bindings/toolbox") } },
  preview: { host: "127.0.0.1", port: 9471, strictPort: true },
  build: { outDir: join(tmpdir(), "toolbox-lane-player-harness"), emptyOutDir: true, copyPublicDir: true },
});
