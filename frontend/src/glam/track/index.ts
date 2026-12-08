/**
 * Finding faces (SPEC §4.1): the one entry point the Glam view and the RenderHost use. FROZEN signature since
 * Wave 0; W1 implements it (worker when possible, else the calling thread).
 */
import type { FaceData, StoredFaceData } from "../types";
import { createClient, type FaceClient, type WorkerLike } from "./client";
import { createFinder, type Finder } from "./finder";
import { encodeFaceData } from "./format";
import { encodeRgbPng, photoSource } from "./imaging";
import { createModels, wasmPaths, withRetry } from "./mediapipe";
import { loadModelBytes } from "./models";

export interface FindOptions {
  /** 1..6 (default 6). */
  maxFaces?: number;
  signal?: AbortSignal;
  /** 0..1 progress (model load, faces, parts). */
  onProgress?: (fraction: number, what: string) => void;
}

export interface FoundFaces {
  /** Decoded, for compileGlam. */
  data: FaceData;
  /** faces.json as SaveFaces stores it (createdMs filled, models = the pinned sha prefixes). */
  stored: StoredFaceData;
  /** parts.png bytes (RGB masks, ≤ 1024 px on the long side, the photo's aspect). */
  partsPng: Uint8Array;
}

/** The models' sha256 prefixes recorded in faces.json (modules/glam/models.go). */
export const MODEL_SHA12 = { face: "64184e229b26", parts: "c6748b1253a9" } as const;

/** Finds the faces and the parts map of a photo (already oriented). Throws a readable Error. */
export async function findFaces(photo: ImageBitmap, opts: FindOptions = {}): Promise<FoundFaces> {
  const { data, partsPng } = await getClient().find(photo, opts);
  data.w = photo.width;
  data.h = photo.height;
  return { data, stored: encodeFaceData(data, MODEL_SHA12, Date.now()), partsPng };
}

let client: FaceClient | null = null;
let mainFinder: Promise<Finder> | null = null;

function getClient(): FaceClient {
  client ??= createClient({
    makeWorker: () =>
      typeof Worker === "undefined"
        ? null
        : (new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike),
    models: loadModelBytes,
    wasm: wasmPaths,
    cloneBitmap: (b) => createImageBitmap(b),
    async runOnMain(photo, run) {
      run.onProgress?.(0, "Loading the face models");
      if (!mainFinder) {
        mainFinder = (async () => {
          const m = await createModels(await loadModelBytes(), wasmPaths(false));
          const inner = createFinder({ faces: m.faces, parts: m.parts, encodePng: encodeRgbPng });
          return { find: (p, r) => withRetry(() => inner.find(p, r)) };
        })();
        mainFinder.catch(() => {
          mainFinder = null;
        });
      }
      return (await mainFinder).find(photoSource(photo), run);
    },
  });
  return client;
}
