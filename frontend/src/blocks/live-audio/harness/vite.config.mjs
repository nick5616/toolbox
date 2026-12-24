// The live-audio browser harness (docs/specs/phase-29-live-audio.md). Not part of the app.
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here("."),
  resolve: { alias: { "@": here("../../.."), "@bindings": here("../../../../bindings/toolbox") } },
  server: { host: "127.0.0.1", port: 9461, strictPort: true },
  preview: { host: "127.0.0.1", port: 9462, strictPort: true },
  build: { outDir: join(tmpdir(), "toolbox-live-audio-harness"), emptyOutDir: true },
});
