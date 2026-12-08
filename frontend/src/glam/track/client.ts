/**
 * The page's side of the finder: runs it in a module worker when it can, else on the calling thread. Dependencies
 * are injected so the protocol, the fallback and aborting are tested with fakes.
 */
import type { FaceData } from "../types";
import { abortError, type FindRun } from "./finder";
import type { ModelBytes, WasmPaths } from "./mediapipe";
import type { FromWorker, ToWorker } from "./protocol";

export interface WorkerLike {
  postMessage(msg: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((e: { data: FromWorker }) => void) | null;
  onerror: ((e: unknown) => void) | null;
}

export interface ClientDeps {
  /** null/throws when workers aren't available. */
  makeWorker(): WorkerLike | null;
  models(): Promise<ModelBytes>;
  wasm(inWorker: boolean): WasmPaths;
  cloneBitmap(b: ImageBitmap): Promise<ImageBitmap>;
  runOnMain(photo: ImageBitmap, run: FindRun): Promise<{ data: FaceData; partsPng: Uint8Array }>;
}

export interface FaceClient {
  find(photo: ImageBitmap, run?: FindRun): Promise<{ data: FaceData; partsPng: Uint8Array }>;
}

export function createClient(deps: ClientDeps): FaceClient {
  let worker: WorkerLike | null = null;
  let workerHasModels = false;
  let broken = false;
  let nextId = 1;

  const drop = () => {
    worker?.terminate();
    worker = null;
    workerHasModels = false;
  };

  async function viaWorker(photo: ImageBitmap, run: FindRun): Promise<{ data: FaceData; partsPng: Uint8Array } | "fallback"> {
    let w = worker;
    if (!w) {
      try {
        w = worker = deps.makeWorker();
      } catch {
        w = null;
      }
    }
    if (!w) {
      broken = true;
      return "fallback";
    }
    let models: ModelBytes | undefined;
    if (!workerHasModels) {
      run.onProgress?.(0, "Loading the face models");
      const bytes = await deps.models();
      // Copies: the page keeps its bytes for a main-thread fallback.
      models = { face: bytes.face.slice(), parts: bytes.parts.slice() };
    }
    if (run.signal?.aborted) throw abortError();
    if (worker !== w) return "fallback";
    const clone = await deps.cloneBitmap(photo);
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const finish = (fn: () => void) => {
        run.signal?.removeEventListener("abort", onAbort);
        w.onmessage = null;
        w.onerror = null;
        fn();
      };
      const onAbort = () => {
        // A running model call can't be interrupted: end the worker (the next find starts a fresh one).
        finish(() => {
          drop();
          reject(abortError());
        });
      };
      run.signal?.addEventListener("abort", onAbort);
      w.onmessage = (e) => {
        const m = e.data;
        if (m.id !== id) return;
        if (m.type === "progress") run.onProgress?.(m.fraction, m.what);
        else if (m.type === "result") {
          workerHasModels = true;
          finish(() => resolve({ data: m.data, partsPng: m.partsPng }));
        } else {
          finish(() => {
            if (m.phase === "init") {
              broken = true;
              drop();
              resolve("fallback");
            } else {
              const err = new Error(m.message);
              err.name = m.name;
              reject(err);
            }
          });
        }
      };
      w.onerror = () =>
        finish(() => {
          broken = true;
          drop();
          resolve("fallback");
        });
      const msg: ToWorker = { type: "find", id, photo: clone, maxFaces: run.maxFaces ?? 6, wasm: deps.wasm(true), models };
      const transfer: Transferable[] = [clone];
      if (models) transfer.push(models.face.buffer, models.parts.buffer);
      w.postMessage(msg, transfer);
    });
  }

  return {
    async find(photo, run = {}) {
      if (run.signal?.aborted) throw abortError();
      if (!broken) {
        const r = await viaWorker(photo, run);
        if (r !== "fallback") return r;
      }
      if (run.signal?.aborted) throw abortError();
      return deps.runOnMain(photo, run);
    },
  };
}
