/**
 * MediaPipe tasks-vision, loaded lazily (SPEC §4.1). Nothing here runs at start-up: the package is imported on
 * first use, the WebAssembly is fetched from Vite assets, and the two models arrive as bytes (models.ts fetches
 * them in the page; a worker is handed them). No Wails bindings here, so a worker can import this file.
 */
import classicLoader from "@mediapipe/tasks-vision/vision_wasm_internal.js?url";
import classicBinary from "@mediapipe/tasks-vision/vision_wasm_internal.wasm?url";
import moduleLoader from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import moduleBinary from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";
import { MAX_FACES } from "../types";
import type { FaceModel, ClassMap, ImageLike, PartsModel, RawFace } from "./finder";
import { orderShapes } from "./shapes";

export interface WasmPaths {
  loader: string;
  binary: string;
}

export interface ModelBytes {
  face: Uint8Array;
  parts: Uint8Array;
}

export type Delegate = "GPU" | "CPU";

const abs = (u: string) => new URL(u, typeof location !== "undefined" ? location.href : "http://localhost/").href;

/** Classic loader for a page (script tag), the module build for a module worker (no importScripts there). */
export function wasmPaths(inWorker: boolean): WasmPaths {
  return inWorker ? { loader: abs(moduleLoader), binary: abs(moduleBinary) } : { loader: abs(classicLoader), binary: abs(classicBinary) };
}

export interface Models {
  faces: FaceModel;
  parts: PartsModel;
  /** The delegate the face model ended up with (the segmenter follows it). */
  delegate: () => Delegate;
}

let warned = false;
function warnOnce(why: unknown): void {
  if (warned) return;
  warned = true;
  console.warn("Glam: the GPU delegate isn't available, using the CPU (slower).", why);
}

/** Loads both models (GPU first, CPU when that fails or later breaks). One set per JS context. */
export async function createModels(bytes: ModelBytes, wasm: WasmPaths): Promise<Models> {
  const mp = await import("@mediapipe/tasks-vision");
  const fileset = { wasmLoaderPath: wasm.loader, wasmBinaryPath: wasm.binary };
  let delegate: Delegate = "GPU";

  const makeLandmarker = (d: Delegate) =>
    mp.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: bytes.face, delegate: d },
      runningMode: "IMAGE",
      numFaces: MAX_FACES,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
  const makeSegmenter = (d: Delegate) =>
    mp.ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetBuffer: bytes.parts, delegate: d },
      runningMode: "IMAGE",
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });

  let landmarker: Awaited<ReturnType<typeof makeLandmarker>>;
  let segmenter: Awaited<ReturnType<typeof makeSegmenter>>;
  try {
    [landmarker, segmenter] = await Promise.all([makeLandmarker("GPU"), makeSegmenter("GPU")]);
  } catch (e) {
    warnOnce(e);
    delegate = "CPU";
    [landmarker, segmenter] = await Promise.all([makeLandmarker("CPU"), makeSegmenter("CPU")]);
  }

  // A GPU delegate can also fail at the first run (no WebGL2 in this context): rebuild on the CPU and retry once.
  const rebuild = async (e: unknown) => {
    if (delegate === "CPU") throw e;
    warnOnce(e);
    delegate = "CPU";
    landmarker.close();
    segmenter.close();
    [landmarker, segmenter] = await Promise.all([makeLandmarker("CPU"), makeSegmenter("CPU")]);
  };

  const detectOnce = (image: ImageLike): RawFace[] => {
    const r = landmarker.detect(image as TexImageSource);
    const out: RawFace[] = [];
    for (const [i, lm] of r.faceLandmarks.entries()) {
      const pts = new Float32Array(lm.length * 3);
      for (const [j, p] of lm.entries()) {
        pts[j * 3] = p.x;
        pts[j * 3 + 1] = p.y;
        pts[j * 3 + 2] = p.z;
      }
      const shapes = orderShapes(r.faceBlendshapes[i]?.categories ?? []);
      out.push({ pts, shapes, pose: Array.from(r.facialTransformationMatrixes[i]?.data ?? []), score: 1 });
    }
    return out;
  };
  const segmentOnce = (image: ImageLike): ClassMap => {
    const r = segmenter.segment(image as TexImageSource);
    try {
      const m = r.categoryMask;
      if (!m) throw new Error("The segmenter returned no mask");
      return { w: m.width, h: m.height, classes: m.getAsUint8Array().slice() };
    } finally {
      r.close();
    }
  };

  // The finder's interface is synchronous; a failed GPU run is retried on the CPU through a rebuild that has to
  // be awaited, so the first failing call throws a retryable marker and `retryable` runs it again.
  return {
    faces: { detect: (image) => guard(() => detectOnce(image), rebuild) as RawFace[] },
    parts: { segment: (image) => guard(() => segmentOnce(image), rebuild) as ClassMap },
    delegate: () => delegate,
  };
}

/**
 * Runs `fn`; when it throws on the GPU delegate, schedules the CPU rebuild and throws `Retry` so the caller's
 * wrapper (`withRetry`) awaits it and runs again.
 */
export class Retry extends Error {
  constructor(readonly ready: Promise<void>) {
    super("retry on the CPU");
  }
}
function guard<T>(fn: () => T, rebuild: (e: unknown) => Promise<void>): T {
  try {
    return fn();
  } catch (e) {
    throw new Retry(rebuild(e));
  }
}

/** Awaits Retry's rebuild and runs `fn` again (once). */
export async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof Retry)) throw e;
    await e.ready;
    return fn();
  }
}
