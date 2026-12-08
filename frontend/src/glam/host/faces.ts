/**
 * The RenderHost's "glam-faces" answer (SPEC §8.3): find the faces in a staged photo for a job or a pipeline
 * step and reply {faces: faces.json, partsPng: base64}.
 */
import { fetchAll } from "@/viz/analysis";
import { findFaces } from "../track";
import type { StoredFaceData } from "../types";

/** core/viz.GlamFacesPlan as the host receives it (the image is a URL). */
export interface GlamFacesRequest {
  image: string;
  maxFaces: number;
}

export interface GlamFacesAnswer {
  faces: StoredFaceData;
  /** base64 of parts.png (RGB masks). */
  partsPng: string;
}

function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

export async function answerGlamFaces(req: GlamFacesRequest, signal: AbortSignal): Promise<GlamFacesAnswer> {
  const bytes = await fetchAll(req.image);
  if (signal.aborted) throw Object.assign(new Error("Cancelled"), { name: "AbortError" });
  const photo = await createImageBitmap(new Blob([bytes as BlobPart]));
  try {
    const found = await findFaces(photo, { maxFaces: req.maxFaces > 0 ? req.maxFaces : undefined, signal });
    return { faces: found.stored, partsPng: toBase64(found.partsPng) };
  } finally {
    photo.close();
  }
}
