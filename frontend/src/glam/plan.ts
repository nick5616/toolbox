/**
 * Applying a render plan's `glam` (core/viz.GlamPlan) to an edit project (SPEC §5.1): the host loads the photo's
 * face data, compiles the look with the same `compileGlam` as the preview and puts the effects on the project's
 * first picture clip; the parts map joins the files as EditFiles image `g:<clip id>`. Used by the still path
 * (viz/edit/still.ts) and the video path (viz/edit/worker.ts, "Make it move").
 */
import type { EditProject } from "@/lib/api";
import type { EditFiles, EditPost } from "@/viz/edit/types";
import { compileGlam } from "./compile";
import { parseFaceData } from "./track/format";
import type { FaceData, FacePick, GlamLook } from "./types";

/** core/viz.GlamPlan as the worker receives it (paths are URLs). */
export interface GlamPlanJson {
  lookJson: string;
  amount: number;
  seed: number;
  /** "all" | "largest" | "picked:0,2" */
  faces: string;
  /** faces.json URL ("" = no face found). */
  faceData: string;
  /** parts.png URL ("" = none). */
  parts: string;
  date: string;
}

export interface AppliedGlam {
  project: EditProject;
  files: Pick<EditFiles, "streams" | "images">;
  posts: EditPost[];
  dropped: string[];
}

/** "all" | "largest" | "picked:0,2" → a pick (anything else = all). */
export function parseFacePick(s: string): FacePick {
  if (s === "largest") return { mode: "largest", ids: [] };
  const m = /^picked:([0-9,]+)$/.exec(s);
  if (m) {
    const ids = (m[1] as string).split(",").filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < 6);
    if (ids.length) return { mode: "picked", ids };
  }
  return { mode: "all", ids: [] };
}

/** Loads the plan's face data (null when there is none). Throws a readable Error when it can't be read. */
export async function loadPlanFaces(plan: GlamPlanJson, fetchText: (url: string) => Promise<string> = defaultFetch): Promise<FaceData | null> {
  if (!plan.faceData) return null;
  return parseFaceData(await fetchText(plan.faceData));
}

async function defaultFetch(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The face data couldn't be loaded (HTTP ${res.status})`);
  return res.text();
}

/** Returns a copy of the project whose first image/video clip has the compiled look added to its effects. */
export function applyGlamPlan(project: EditProject, plan: GlamPlanJson, faces: FaceData | null, files: Pick<EditFiles, "streams" | "images">): AppliedGlam {
  let look: GlamLook;
  try {
    look = JSON.parse(plan.lookJson) as GlamLook;
  } catch {
    throw new Error("The look can't be read");
  }
  const tracks = (project.tracks ?? []).map((t) => ({ ...t, clips: (t.clips ?? []).map((c) => ({ ...c })) }));
  for (const t of tracks) {
    for (const c of t.clips) {
      if (c.kind !== "video" && c.kind !== "image") continue;
      const images = { ...files.images };
      if (plan.parts) images[`g:${c.id}`] = plan.parts;
      const { posts, dropped } = compileGlam(look, plan.amount, faces, { seed: plan.seed, pick: parseFacePick(plan.faces), date: plan.date, hasParts: Boolean(plan.parts) });
      let prev: EditPost[] = [];
      try {
        const v = c.effects ? (JSON.parse(c.effects) as unknown) : [];
        prev = Array.isArray(v) ? (v as EditPost[]) : [];
      } catch {
        prev = [];
      }
      c.effects = JSON.stringify([...prev, ...posts]);
      return { project: { ...project, tracks }, files: { streams: files.streams, images }, posts, dropped };
    }
  }
  throw new Error("The edit has no picture to give a look");
}
