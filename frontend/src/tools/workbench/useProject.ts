import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components";
import {
  WorkbenchService,
  type WorkbenchAction,
  type WorkbenchCard,
  type WorkbenchDoc,
  type WorkbenchFileRef,
  type WorkbenchMetric,
  type WorkbenchPicture,
  type WorkbenchPoint,
  type WorkbenchProject,
  type WorkbenchSession,
} from "@/lib/api";
import { toAppError } from "@/lib/errors";

/** Runs a Workbench call and shows its error as a toast. Resolves to the result, or undefined on failure. */
export async function attempt<T>(p: PromiseLike<T>, title = "That didn't work"): Promise<T | undefined> {
  try {
    return await p;
  } catch (e) {
    const err = toAppError(e);
    toast({ title: err.message || title, description: err.hint || undefined, tone: "danger" });
    return undefined;
  }
}

export type Metric = Omit<WorkbenchMetric, "points"> & { points: WorkbenchPoint[] };
export type Doc = Omit<WorkbenchDoc, "actions" | "files" | "sessions" | "metrics" | "wall"> & {
  actions: WorkbenchAction[];
  files: WorkbenchFileRef[];
  sessions: WorkbenchSession[];
  metrics: Metric[];
  wall: WorkbenchPicture[];
};
/** A project with the generated `T[] | null` lists made plain arrays. */
export type Project = Omit<WorkbenchProject, "doc" | "missing"> & { doc: Doc; missing: string[] };

/** Normalises the generated `T[] | null` lists a Project carries (the state layer, per CLAUDE.md). */
export function normalizeProject(p: WorkbenchProject): Project {
  return {
    ...p,
    missing: p.missing ?? [],
    doc: {
      ...p.doc,
      actions: p.doc.actions ?? [],
      files: p.doc.files ?? [],
      sessions: p.doc.sessions ?? [],
      metrics: (p.doc.metrics ?? []).map((m) => ({ ...m, points: m.points ?? [] })),
      wall: p.doc.wall ?? [],
    },
  };
}

export interface Cards {
  cards: WorkbenchCard[];
  loading: boolean;
  reload: () => Promise<void>;
}

/** The wall of project cards. */
export function useCards(): Cards {
  const [cards, setCards] = useState<WorkbenchCard[]>([]);
  const [loading, setLoading] = useState(true);
  const live = useRef(true);
  const reload = useCallback(async () => {
    const list = await attempt(WorkbenchService.Projects(), "Couldn't load your projects");
    if (live.current && list) setCards((list ?? []).map((c) => ({ ...c, spark: c.spark ?? [] })));
    if (live.current) setLoading(false);
  }, []);
  useEffect(() => {
    live.current = true;
    void reload();
    return () => {
      live.current = false;
    };
  }, [reload]);
  return { cards, loading, reload };
}

export interface OpenProject {
  project: Project | null;
  loading: boolean;
  /** Runs a change that returns the project as it now stands. */
  act: (call: (id: string) => Promise<WorkbenchProject>) => Promise<boolean>;
  set: (p: WorkbenchProject) => void;
}

/** One open project and the one way to change it. */
export function useProject(id: string): OpenProject {
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let live = true;
    setLoading(true);
    WorkbenchService.Open(id).then(
      (p) => {
        if (live) {
          setProject(normalizeProject(p));
          setLoading(false);
        }
      },
      (e: unknown) => {
        if (!live) return;
        setLoading(false);
        toast({ title: toAppError(e).message, tone: "danger" });
      },
    );
    return () => {
      live = false;
    };
  }, [id]);
  const act = useCallback(
    async (call: (id: string) => Promise<WorkbenchProject>) => {
      const next = await attempt(call(id));
      if (!next) return false;
      setProject(normalizeProject(next));
      return true;
    },
    [id],
  );
  return { project, loading, act, set: (p) => setProject(normalizeProject(p)) };
}
