/** The queue as the UI shows it: filtered items, their groups, the rows (headings and items) and the J/K order. */
import { useMemo } from "react";
import type { FoundryItem } from "@/lib/api";
import { useFoundry } from "@/foundry/state";
import { filterItems, flatOrder, groupQueue, type QueueGroups } from "@/foundry/selectors";
import { useFoundryView } from "@/foundry/viewState";

export type QueueRow =
  | { kind: "head"; key: string; label: string; count: number; tone?: "sunstone"; fold?: { open: boolean; toggle: () => void } }
  | { kind: "item"; key: string; item: FoundryItem; queuedIndex: number };

export const HEAD_HEIGHT = 30;
export const ITEM_HEIGHT = 48;

export interface QueueModel {
  groups: QueueGroups;
  /** The rows top to bottom. */
  rows: QueueRow[];
  /** The items the keyboard walks (J/K), in row order. */
  flat: FoundryItem[];
  /** Matches before folding (for "nothing matches"). */
  matches: number;
}

export function buildRows(g: QueueGroups, todayOpen: boolean, earlierOpen: boolean, setToday: (v: boolean) => void, setEarlier: (v: boolean) => void): QueueRow[] {
  const rows: QueueRow[] = [];
  const add = (key: string, label: string, list: FoundryItem[], tone?: "sunstone") => {
    if (list.length === 0) return;
    rows.push({ kind: "head", key: `h:${key}`, label, count: list.length, tone });
    list.forEach((item, i) => rows.push({ kind: "item", key: item.id, item, queuedIndex: key === "queued" ? i : -1 }));
  };
  add("needs", "Needs you", g.needs, "sunstone");
  add("running", "Running", g.running);
  add("queued", "Queued", g.queued);
  add("paused", "Paused", g.paused);
  const fold = (key: string, label: string, list: FoundryItem[], open: boolean, set: (v: boolean) => void) => {
    if (list.length === 0) return;
    rows.push({ kind: "head", key: `h:${key}`, label, count: list.length, fold: { open, toggle: () => set(!open) } });
    if (open) for (const item of list) rows.push({ kind: "item", key: item.id, item, queuedIndex: -1 });
  };
  fold("today", "Done today", g.today, todayOpen, setToday);
  fold("earlier", "Earlier", g.earlier, earlierOpen, setEarlier);
  return rows;
}

export function useQueueModel(): QueueModel {
  const items = useFoundry((s) => s.items);
  const projects = useFoundry((s) => s.projects);
  const projectFilter = useFoundry((s) => s.projectFilter);
  const stageFilter = useFoundry((s) => s.stageFilter);
  const search = useFoundry((s) => s.search);
  const familyFilter = useFoundryView((s) => s.familyFilter);
  const todayOpen = useFoundryView((s) => s.todayOpen);
  const earlierOpen = useFoundryView((s) => s.earlierOpen);
  const setToday = useFoundryView((s) => s.setTodayOpen);
  const setEarlier = useFoundryView((s) => s.setEarlierOpen);
  const searching = search.trim() !== "";
  // A finished-items filter or a search shows them without a click.
  const forceOpen = searching || stageFilter === "done" || familyFilter === "done";

  return useMemo(() => {
    const list = filterItems(Object.values(items), { projectId: projectFilter, stage: stageFilter, family: familyFilter, search }, (id) => projects[id]?.name ?? "");
    const groups = groupQueue(list, Date.now());
    const t = todayOpen || forceOpen;
    const e = earlierOpen || forceOpen;
    return { groups, rows: buildRows(groups, t, e, setToday, setEarlier), flat: flatOrder(groups, t, e), matches: list.length };
  }, [items, projects, projectFilter, stageFilter, familyFilter, search, todayOpen, earlierOpen, forceOpen, setToday, setEarlier]);
}
