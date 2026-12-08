/**
 * The worker's message protocol and its pure handler (worker.ts only wires it to `self`), so tests drive it with a
 * fake finder.
 */
import type { FaceData } from "../types";
import { abortError, type Finder, type PhotoSource } from "./finder";
import type { ModelBytes, WasmPaths } from "./mediapipe";

export type ToWorker =
  | { type: "find"; id: number; photo: ImageBitmap; maxFaces: number; wasm: WasmPaths; models?: ModelBytes }
  | { type: "abort"; id: number };

export type FromWorker =
  | { type: "progress"; id: number; fraction: number; what: string }
  | { type: "result"; id: number; data: FaceData; partsPng: Uint8Array }
  /** `phase` "init": the models or the WebAssembly didn't start here (the page then runs it itself). */
  | { type: "error"; id: number; phase: "init" | "run"; name: string; message: string };

export interface HandlerDeps {
  post(msg: FromWorker, transfer?: Transferable[]): void;
  /** Builds the finder once (models arrive with the first find). */
  makeFinder(models: ModelBytes, wasm: WasmPaths): Promise<Finder>;
  makePhoto(bitmap: ImageBitmap): PhotoSource;
}

export function createWorkerHandler(deps: HandlerDeps): (msg: ToWorker) => Promise<void> {
  let finder: Promise<Finder> | null = null;
  const running = new Map<number, AbortController>();

  return async (msg) => {
    if (msg.type === "abort") {
      running.get(msg.id)?.abort();
      return;
    }
    const ctl = new AbortController();
    running.set(msg.id, ctl);
    let phase: "init" | "run" = "init";
    try {
      if (!finder) {
        if (!msg.models) throw new Error("The face models weren't sent");
        finder = deps.makeFinder(msg.models, msg.wasm);
        finder.catch(() => {
          finder = null;
        });
      }
      const f = await finder;
      phase = "run";
      const out = await f.find(deps.makePhoto(msg.photo), {
        maxFaces: msg.maxFaces,
        signal: ctl.signal,
        onProgress: (fraction, what) => deps.post({ type: "progress", id: msg.id, fraction, what }),
      });
      if (ctl.signal.aborted) throw abortError();
      deps.post({ type: "result", id: msg.id, data: out.data, partsPng: out.partsPng }, [out.partsPng.buffer]);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      deps.post({ type: "error", id: msg.id, phase, name: err.name, message: err.message });
    } finally {
      running.delete(msg.id);
      msg.photo?.close?.();
    }
  };
}
