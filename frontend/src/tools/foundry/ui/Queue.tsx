/**
 * The queue (SPEC §8.2): Needs you first (gold edge), then running, then queued by priority (drag to reorder,
 * Alt+Up/Down from the keyboard), paused, and finished items folded into "Done today (n)". Rows have fixed heights
 * and are positioned absolutely, so past `VIRTUALIZE_ABOVE` rows only the visible ones are mounted.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from "react";
import { IconButton, TextField } from "@/components";
import { FoundryService } from "@/lib/api";
import { STAGE_LABEL, useFoundry } from "@/foundry/state";
import { FAMILIES, priorityForMove } from "@/foundry/selectors";
import { useFoundryView } from "@/foundry/viewState";
import { act } from "./act";
import { CELL_HEIGHT, ItemCell } from "./ItemCell";
import { Chip, Empty } from "./kit";
import { HEAD_HEIGHT, ITEM_HEIGHT, useQueueModel, type QueueRow } from "./useQueueModel";
import styles from "./queue.module.css";

export const VIRTUALIZE_ABOVE = 200;
const DRAG_TYPE = "application/x-foundry-item";

/** Row offsets (top of each row) and the total height. */
export function layoutRows(rows: readonly QueueRow[]): { tops: number[]; height: number } {
  const tops: number[] = [];
  let y = 4;
  for (const r of rows) {
    tops.push(y);
    y += r.kind === "head" ? HEAD_HEIGHT : ITEM_HEIGHT;
  }
  return { tops, height: y + 8 };
}

/** The rows to mount: all of them, or only those in view (plus a margin) when there are many. */
export function visibleRange(tops: readonly number[], rows: readonly QueueRow[], scrollTop: number, viewport: number): [number, number] {
  if (rows.length <= VIRTUALIZE_ABOVE) return [0, rows.length];
  const lo = scrollTop - 6 * ITEM_HEIGHT;
  const hi = scrollTop + viewport + 6 * ITEM_HEIGHT;
  let a = 0;
  while (a < rows.length && (tops[a] ?? 0) + ITEM_HEIGHT < lo) a++;
  let b = a;
  while (b < rows.length && (tops[b] ?? 0) < hi) b++;
  return [a, b];
}

export function Queue({ footer }: { footer?: ReactNode }) {
  const model = useQueueModel();
  const projects = useFoundry((s) => s.projects);
  const lastRun = useFoundry((s) => s.lastRun);
  const selected = useFoundry((s) => s.selected);
  const select = useFoundry((s) => s.select);
  const search = useFoundry((s) => s.search);
  const setSearch = useFoundry((s) => s.setSearch);
  const projectFilter = useFoundry((s) => s.projectFilter);
  const setProjectFilter = useFoundry((s) => s.setProjectFilter);
  const stageFilter = useFoundry((s) => s.stageFilter);
  const setStageFilter = useFoundry((s) => s.setStageFilter);
  const maxFix = useFoundry((s) => s.settings?.maxFixLoops ?? 3);
  const familyFilter = useFoundryView((s) => s.familyFilter);
  const setFamilyFilter = useFoundryView((s) => s.setFamilyFilter);
  const setChamberOpen = useFoundryView((s) => s.setChamberOpen);
  const total = useFoundry((s) => Object.keys(s.items).length);

  const scroller = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(600);
  const [drag, setDrag] = useState<{ id: string; over: string; edge: "before" | "after" } | null>(null);
  const dragId = useRef("");

  const { tops, height } = useMemo(() => layoutRows(model.rows), [model.rows]);
  const [from, to] = visibleRange(tops, model.rows, scrollTop, viewport);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const read = () => setViewport(el.clientHeight || 600);
    read();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Keep the selected row in view (J/K, a new selection from elsewhere).
  useEffect(() => {
    const el = scroller.current;
    if (!el || !selected) return;
    const i = model.rows.findIndex((r) => r.kind === "item" && r.item.id === selected);
    if (i < 0) return;
    const top = tops[i] ?? 0;
    if (top < el.scrollTop) el.scrollTop = Math.max(0, top - HEAD_HEIGHT);
    else if (top + ITEM_HEIGHT > el.scrollTop + el.clientHeight && el.clientHeight > 0) el.scrollTop = top + ITEM_HEIGHT - el.clientHeight + 8;
  }, [selected, model.rows, tops]);

  const open = useCallback(
    (id: string) => {
      select(id);
      setChamberOpen(true);
    },
    [select, setChamberOpen],
  );

  const queued = model.groups.queued;
  const onDragStart = useCallback((e: DragEvent<HTMLDivElement>, id: string) => {
    dragId.current = id;
    e.dataTransfer.setData(DRAG_TYPE, id);
    e.dataTransfer.effectAllowed = "move";
  }, []);
  const onDragOver = useCallback(
    (e: DragEvent<HTMLDivElement>, id: string) => {
      if (!dragId.current || id === dragId.current || !queued.some((q) => q.id === id)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      const r = e.currentTarget.getBoundingClientRect();
      const edge = e.clientY < r.top + r.height / 2 ? "before" : "after";
      setDrag((d) => (d && d.over === id && d.edge === edge ? d : { id: dragId.current, over: id, edge }));
    },
    [queued],
  );
  const onDrop = useCallback(
    (e: DragEvent<HTMLDivElement>, id: string) => {
      const moving = dragId.current || e.dataTransfer.getData(DRAG_TYPE);
      const edge = drag?.over === id ? drag.edge : "before";
      dragId.current = "";
      setDrag(null);
      if (!moving || moving === id) return;
      e.preventDefault();
      const rest = queued.filter((q) => q.id !== moving);
      const at = rest.findIndex((q) => q.id === id);
      if (at < 0) return;
      const p = priorityForMove(queued, moving, edge === "after" ? at + 1 : at);
      if (p !== null) void act("Couldn't move the item", () => FoundryService.SetPriority(moving, p));
    },
    [queued, drag],
  );
  const onDragEnd = useCallback(() => {
    dragId.current = "";
    setDrag(null);
  }, []);

  const filtering = projectFilter || stageFilter || familyFilter || search.trim();
  const clearAll = () => {
    setProjectFilter("");
    setStageFilter("");
    setFamilyFilter("");
    setSearch("");
  };

  return (
    <section className={styles.queue} aria-label="Queue">
      <div className={styles.bar}>
        <TextField
          size="sm"
          icon="search"
          wrapperClassName={styles.search}
          placeholder="Search items"
          aria-label="Search items"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <span className={styles.filters}>
          {projectFilter && (
            <Chip tone="aether" title="Showing one project">
              {projects[projectFilter]?.name ?? projectFilter}
            </Chip>
          )}
          {stageFilter && <Chip tone="ichor">{STAGE_LABEL[stageFilter]}</Chip>}
          {familyFilter && <Chip tone="ichor">{FAMILIES.find((f) => f.id === familyFilter)?.label}</Chip>}
          {filtering ? <IconButton size="sm" icon="x" label="Show everything" data-tip="Clear the project, stage and search filters" onClick={clearAll} /> : null}
        </span>
      </div>
      <div
        ref={scroller}
        className={styles.scroll}
        role="listbox"
        aria-label="Items"
        aria-activedescendant={selected ? `fd-item-${selected}` : undefined}
        tabIndex={selected ? -1 : 0}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      >
        {model.rows.length === 0 ? (
          total === 0 ? (
            <Empty title="Nothing in the forge. Inscribe a feature." />
          ) : (
            <Empty title="No items match">{filtering ? "Clear the filters to see everything." : null}</Empty>
          )
        ) : (
          <div className={styles.canvas} style={{ height }}>
            {model.rows.slice(from, to).map((r, k) => {
              const top = tops[from + k] ?? 0;
              if (r.kind === "head") {
                return (
                  <div key={r.key} className={styles.heading} data-tone={r.tone} style={{ top, height: HEAD_HEIGHT }} role="presentation">
                    {r.fold ? (
                      <button type="button" className={styles.fold} aria-expanded={r.fold.open} onClick={r.fold.toggle} data-tip={r.fold.open ? "Hide these" : "Show these"}>
                        {r.fold.open ? "▾" : "▸"} {r.label} ({r.count})
                      </button>
                    ) : (
                      <span>
                        {r.label} ({r.count})
                      </span>
                    )}
                  </div>
                );
              }
              const it = r.item;
              const run = lastRun[it.id];
              return (
                <ItemCell
                  key={r.key}
                  item={it}
                  projectName={projects[it.projectId]?.name ?? it.projectId}
                  selected={selected === it.id}
                  activity={run && run.endedAt === 0 ? run.activity : ""}
                  runKind={run && run.endedAt === 0 ? run.kind : ""}
                  maxFixLoops={maxFix}
                  draggable={r.queuedIndex >= 0}
                  dropEdge={drag && drag.over === it.id ? drag.edge : ""}
                  style={{ top, height: CELL_HEIGHT - 4 }}
                  onSelect={open}
                  onOpen={open}
                  onDragStart={onDragStart}
                  onDragOver={onDragOver}
                  onDrop={onDrop}
                  onDragEnd={onDragEnd}
                />
              );
            })}
          </div>
        )}
      </div>
      {footer}
    </section>
  );
}
