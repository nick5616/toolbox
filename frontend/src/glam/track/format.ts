/**
 * faces.json (SPEC §4.3), FROZEN since Wave 0: reading, checking and writing. Go mirrors the checks in
 * modules/glam/facedata.go; both run core/testdata/glam-faces.json.
 */
import { decodeF32, encodeF32 } from "../payload";
import {
  BLENDSHAPES, FACE_DATA_VERSION, FACE_POINTS, MAX_FACE_DATA_BYTES, MAX_FACES, MOODS,
  type Face, type FaceData, type Mood, type StoredFace, type StoredFaceData,
} from "../types";

export class FaceDataError extends Error {}

const SHA12 = /^[0-9a-f]{12}$/;
const MOOD_SET: ReadonlySet<string> = new Set(MOODS);
const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** Why stored face data is bad, or null when it's fine (the same rules as Go's Check). */
export function storedProblem(d: unknown): string | null {
  if (!d || typeof d !== "object") return "not an object";
  const s = d as Partial<StoredFaceData>;
  if (s.v !== FACE_DATA_VERSION) return `version ${String(s.v)}`;
  if (!isNum(s.w) || !isNum(s.h) || s.w < 1 || s.h < 1 || s.w > 65535 || s.h > 65535) return "size";
  if (!s.models || !SHA12.test(String(s.models.face)) || !SHA12.test(String(s.models.parts))) return "models";
  if (!Array.isArray(s.faces) || s.faces.length > MAX_FACES) return "faces";
  if (s.parts !== "parts.png") return "parts";
  for (const [i, f] of s.faces.entries()) {
    const p = faceProblem(f);
    if (p) return `face ${i}: ${p}`;
  }
  return null;
}

function faceProblem(f: unknown): string | null {
  if (!f || typeof f !== "object") return "not an object";
  const x = f as Partial<StoredFace>;
  const b = x.box;
  if (!Array.isArray(b) || b.length !== 4 || !b.every(isNum)) return "box";
  const [bx, by, bw, bh] = b as [number, number, number, number];
  if (bx < -0.5 || by < -0.5 || bw <= 0 || bh <= 0 || bx + bw > 1.5 || by + bh > 1.5) return "box";
  if (!isNum(x.score) || x.score < 0 || x.score > 1) return "score";
  if (!Array.isArray(x.pose) || x.pose.length !== 16 || !x.pose.every(isNum)) return "pose";
  try {
    if (!decodeF32(String(x.pts), FACE_POINTS * 3).every(Number.isFinite)) return "points";
    if (!decodeF32(String(x.shapes), BLENDSHAPES).every(Number.isFinite)) return "shapes";
  } catch {
    return "points or shapes";
  }
  if (x.moods !== undefined) {
    if (!x.moods || typeof x.moods !== "object") return "moods";
    for (const [k, v] of Object.entries(x.moods)) if (!MOOD_SET.has(k) || typeof v !== "boolean") return `mood ${k}`;
  }
  return null;
}

/** Parses faces.json (text or an already-parsed object). Throws FaceDataError. */
export function parseStored(raw: string | unknown): StoredFaceData {
  let v: unknown = raw;
  if (typeof raw === "string") {
    if (raw.length > MAX_FACE_DATA_BYTES) throw new FaceDataError("The face data is too big");
    try {
      v = JSON.parse(raw);
    } catch {
      throw new FaceDataError("The face data can't be read");
    }
  }
  const p = storedProblem(v);
  if (p) throw new FaceDataError(`Bad face data: ${p}`);
  return v as StoredFaceData;
}

/** Decodes checked stored data for use. */
export function decodeStored(s: StoredFaceData): FaceData {
  return {
    w: s.w,
    h: s.h,
    faces: s.faces.map(
      (f): Face => ({
        box: [...f.box] as Face["box"],
        score: f.score,
        pts: decodeF32(f.pts, FACE_POINTS * 3),
        shapes: decodeF32(f.shapes, BLENDSHAPES),
        pose: Float32Array.from(f.pose),
        moods: { ...(f.moods ?? {}) },
      }),
    ),
  };
}

/** parseStored + decodeStored. */
export function parseFaceData(raw: string | unknown): FaceData {
  return decodeStored(parseStored(raw));
}

/** Writes face data for SaveFaces. `models` are the 12-hex-char sha prefixes. */
export function encodeFaceData(d: FaceData, models: { face: string; parts: string }, createdMs: number): StoredFaceData {
  return {
    v: 1,
    w: d.w,
    h: d.h,
    models,
    faces: d.faces.map((f): StoredFace => {
      const out: StoredFace = { box: [...f.box] as StoredFace["box"], score: f.score, pts: encodeF32(f.pts), shapes: encodeF32(f.shapes), pose: Array.from(f.pose) };
      const moods = Object.fromEntries(Object.entries(f.moods).filter(([, v]) => typeof v === "boolean")) as Partial<Record<Mood, boolean>>;
      if (Object.keys(moods).length) out.moods = moods;
      return out;
    }),
    parts: "parts.png",
    createdMs,
  };
}
