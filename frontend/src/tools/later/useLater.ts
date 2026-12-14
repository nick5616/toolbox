import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@/components";
import { LaterService, type LaterItem } from "@/lib/api";
import { toAppError } from "@/lib/errors";

export async function attempt<T>(p: PromiseLike<T>): Promise<T | undefined> {
  try {
    return await p;
  } catch (e) {
    const err = toAppError(e);
    toast({ title: err.message, description: err.hint || undefined, tone: "danger" });
    return undefined;
  }
}

/** Replaces items by id (unknown ones are ignored). */
export function mergeItems(cur: readonly LaterItem[], next: readonly LaterItem[]): LaterItem[] {
  const byId = new Map(next.map((n) => [n.id, n]));
  return cur.map((c) => byId.get(c.id) ?? c);
}

export interface LaterList {
  items: LaterItem[];
  loading: boolean;
  reload: () => Promise<void>;
  /** Puts changed items into the list. */
  patch: (next: readonly LaterItem[]) => void;
  /** Adds new items at the top (those already listed are replaced). */
  add: (next: readonly LaterItem[]) => void;
  drop: (ids: readonly string[]) => void;
}

/** The queue, kept in memory; every change goes through the service and lands here. */
export function useLater(): LaterList {
  const [items, setItems] = useState<LaterItem[]>([]);
  const [loading, setLoading] = useState(true);
  const live = useRef(true);
  const reload = useCallback(async () => {
    const list = await attempt(LaterService.Items());
    if (live.current) {
      if (list) setItems(list ?? []);
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    live.current = true;
    void reload();
    return () => {
      live.current = false;
    };
  }, [reload]);
  const patch = useCallback((next: readonly LaterItem[]) => setItems((cur) => mergeItems(cur, next)), []);
  const add = useCallback(
    (next: readonly LaterItem[]) =>
      setItems((cur) => {
        const ids = new Set(next.map((n) => n.id));
        return [...next, ...cur.filter((c) => !ids.has(c.id))];
      }),
    [],
  );
  const drop = useCallback((ids: readonly string[]) => setItems((cur) => cur.filter((c) => !ids.includes(c.id))), []);
  return { items, loading, reload, patch, add, drop };
}
