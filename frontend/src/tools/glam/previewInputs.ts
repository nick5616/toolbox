/**
 * Glam's preview is a one-clip edit (SPEC §5.1), exactly like the Color Grader's: the staged photo as one still
 * clip whose effects are the compiled passes. The parts map joins the files as the image `g:<clip id>`, only when
 * the photo has one. The Stage, the thumbnails and the exports draw the same effects.
 */
import { useMemo } from "react";
import { newClip } from "@/editor/doc";
import { compileGlam } from "@/glam/compile";
import type { FaceData, FacePick, GlamLook } from "@/glam/types";
import type { EditProject } from "@/lib/api";
import { emptyEditProject } from "@/viz/edit/defaults";
import { emptyAnalysis } from "@/viz/edit/emptyAnalysis";
import { serializeEffects } from "@/viz/edit/schema";
import type { EditFiles, EditInputs, EditPost } from "@/viz/edit/types";
import { effectiveOf } from "./doc";
import { useGlam, type PhotoMedia } from "./store";

export interface FrameSize {
  width: number;
  height: number;
}

/** The clip's id; its parts map is the EditFiles image `g:glam`. */
export const CLIP_ID = "glam";
const STILL_MS = 1000;

const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2);

/** `size` fitted inside `box`, even sides, never above `maxLong` on the long side. */
export function fitSize(size: FrameSize, box: FrameSize, maxLong = 1600): FrameSize {
  const k = Math.min(box.width / size.width, box.height / size.height, maxLong / Math.max(size.width, size.height));
  if (!(k > 0)) return { width: 2, height: 2 };
  return { width: even(size.width * k), height: even(size.height * k) };
}

/** The photo's size (16:9 until it is known). */
export function photoSize(m: Pick<PhotoMedia, "w" | "h"> | undefined): FrameSize {
  return m && m.w > 0 && m.h > 0 ? { width: m.w, height: m.h } : { width: 16, height: 9 };
}

export interface BuildArgs {
  path: string;
  /** The picture's URL (preview or thumbnail copy). */
  url: string;
  /** parts.png's URL, "" when none. */
  partsUrl: string;
  posts: readonly EditPost[];
  size: FrameSize;
}

/** The EditInputs of a one-clip edit, or null while the picture has no URL. */
export function buildInputs(a: BuildArgs): EditInputs | null {
  if (!a.path || !a.url) return null;
  const files: EditFiles = { streams: {}, images: { [`p:${a.path}`]: a.url } };
  if (a.partsUrl) files.images[`g:${CLIP_ID}`] = a.partsUrl;
  const project: EditProject = {
    ...emptyEditProject(`${a.size.width}:${a.size.height}`, 30, 1),
    size: { w: a.size.width, h: a.size.height },
  };
  const clip = newClip({
    id: CLIP_ID,
    kind: "image",
    path: a.path,
    startMs: 0,
    endMs: STILL_MS,
    fit: "fill",
    effects: serializeEffects([...a.posts]),
  });
  project.tracks = [{ id: "t1", kind: "video", name: "Video 1", muted: false, locked: false, matte: "", clips: [clip] }];
  return { project, analysis: emptyAnalysis(), markers: [], files };
}

export interface Compiled {
  posts: EditPost[];
  dropped: string[];
}

const NONE: Compiled = { posts: [], dropped: [] };

/** Compiles a look for a photo's faces (the same call the exports make on the host). */
export function compileFor(look: GlamLook | null, amount: number, faces: FaceData | null, opts: { seed: number; pick: FacePick; date: string; hasParts: boolean }): Compiled {
  if (!look) return NONE;
  try {
    return compileGlam(look, amount, faces, opts);
  } catch {
    return NONE;
  }
}

/** The selected photo's compiled look (posts and the layers it had to leave out). */
export function useCompiled(path: string): Compiled {
  const doc = useGlam((s) => s.docs[path]);
  const faces = useGlam((s) => s.media[path]?.faces ?? null);
  const date = useGlam((s) => s.media[path]?.date ?? "");
  const hasParts = useGlam((s) => !!s.media[path]?.partsUrl);
  return useMemo(() => {
    if (!doc) return NONE;
    const e = effectiveOf(doc);
    return compileFor(e?.look ?? null, doc.amount, faces, { seed: doc.seed, pick: doc.pick, date, hasParts: hasParts && !!faces });
  }, [doc, faces, date, hasParts]);
}

/** The Stage's inputs: the look on the photo (`graded`) or the plain photo. */
export function useGlamInputs(path: string, size: FrameSize, graded: boolean): EditInputs | null {
  const url = useGlam((s) => s.media[path]?.previewUrl ?? "");
  const partsUrl = useGlam((s) => (s.media[path]?.faces ? (s.media[path]?.partsUrl ?? "") : ""));
  const compiled = useCompiled(path);
  return useMemo(
    () => buildInputs({ path, url, partsUrl: graded ? partsUrl : "", posts: graded ? compiled.posts : [], size }),
    [path, url, partsUrl, compiled, size, graded],
  );
}
