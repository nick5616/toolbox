/**
 * compileGlam (SPEC §5.2): a look at an Amount, with a photo's faces, → editor effects (glam passes in compile
 * order plus the colour look's gradelook posts). Pure and deterministic.
 *
 * Wave 0: the frozen signature with an empty body. W4 implements it (and its tests).
 */
import type { EditPost } from "@/viz/edit/types";
import type { FaceData, FacePick, GlamLook } from "./types";

export interface CompileOptions {
  /** Seeds per-face randomness (the look's own seeds add to it). */
  seed: number;
  /** Which faces get the face layers. */
  pick: FacePick;
  /** A frame's {date} ("2026-12-07"); "" leaves it empty. */
  date: string;
  /** The clip carries a parts map (EditFiles image `g:<clip id>`). */
  hasParts: boolean;
}

export interface CompiledGlam {
  posts: EditPost[];
  /** Layers left out because the photo lacks what they need ("No face found — face layers are off"). */
  dropped: string[];
}

export function compileGlam(_look: GlamLook, _amount: number, _faces: FaceData | null, _opts: CompileOptions): CompiledGlam {
  return { posts: [], dropped: [] };
}
