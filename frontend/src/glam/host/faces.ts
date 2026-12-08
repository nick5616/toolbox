/**
 * The RenderHost's "glam-faces" answer (SPEC §8.3): find the faces in a staged photo for a job or a pipeline
 * step and reply {faces: faces.json, partsPng: base64}. Wave 0 stub; W1 implements it with the finder.
 */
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

export async function answerGlamFaces(_req: GlamFacesRequest, _signal: AbortSignal): Promise<GlamFacesAnswer> {
  throw new Error("Finding faces isn't built yet");
}
