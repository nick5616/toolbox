/// <reference lib="webworker" />
/** The finder in a module worker (SPEC §4.1). The page sends the photo and, once, the model bytes. */
import { createFinder } from "./finder";
import { encodeRgbPng, photoSource } from "./imaging";
import { createModels, withRetry } from "./mediapipe";
import { createWorkerHandler } from "./protocol";

const handle = createWorkerHandler({
  post: (m, t) => (self as DedicatedWorkerGlobalScope).postMessage(m, t ?? []),
  async makeFinder(models, wasm) {
    const m = await createModels(models, wasm);
    const inner = createFinder({ faces: m.faces, parts: m.parts, encodePng: encodeRgbPng });
    return { find: (photo, run) => withRetry(() => inner.find(photo, run)) };
  },
  makePhoto: photoSource,
});

self.onmessage = (e: MessageEvent) => void handle(e.data);
