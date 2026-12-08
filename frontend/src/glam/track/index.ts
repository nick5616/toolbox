/**
 * Finding faces (SPEC §4.1): the one entry point the Glam view and the RenderHost use. FROZEN signature since
 * Wave 0; W1 implements it (worker when possible, else the calling thread).
 */
import type { FaceData, StoredFaceData } from "../types";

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
export async function findFaces(_photo: ImageBitmap, _opts: FindOptions = {}): Promise<FoundFaces> {
  throw new Error("Finding faces isn't built yet");
}
