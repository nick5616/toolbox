/**
 * The desktop surface (Phase 28 §8.1, §23): the wallpaper, the Shortcuts group
 * and one group of tool tiles per category (`ToolGroup`).
 *
 * §23: the groups flow in columns beside the widget column and the surface
 * scrolls when they don't fit. Collapsed groups are remembered in the prefs.
 *
 * - Shortcuts (tools and pipelines) sit on 88 × 84 cells flowing down columns
 *   inside their group.
 *   Double-click or Enter opens; files dropped on one open the tool with them
 *   or run the pipeline; a drag rearranges (snapping to cells, saved); the
 *   right-click menu opens, runs, renames and removes (only the shortcut).
 * - Selection: click, Ctrl/Shift, a rubber band on the empty desktop, arrow
 *   keys; Delete removes the selected shortcuts and nothing else.
 * - A tool dragged from Start adds a shortcut where it is dropped.
 * - Files dropped on the empty desktop open the "Where should these go?" chooser
 *   (the surface is the `desktop-drop` target, `shell/dropRouting.ts`).
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { cx, ToolGlyph } from "@/components";
import { openLibrary } from "@/lib/openLibrary";
import { useNavGroups } from "@/shell/nav";
import { hasTool, readTool } from "@/lib/fileDrag";
import { openTool } from "@/lib/openTool";
import { useModules } from "@/state/modules";
import { usePipelines } from "@/state/pipelines";
import { useUI } from "@/state/ui";
import { DESKTOP_DROP_ID, openPipelineRunSheet } from "@/shell/dropRouting";
import { usePrefs } from "../prefs";
import { useDesktop } from "../store";
import { anyWidgetOn, setAllWidgets } from "../widgets/model";
import { GroupPanel, ToolGroup } from "./ToolGroup";
import { DesktopMenu, type DesktopMenuItem } from "./DesktopMenu";
import {
  CELL_H,
  CELL_W,
  cellRect,
  columnOrder,
  hitsInRect,
  moveShortcuts,
  neighbour,
  placeShortcuts,
  rangeBetween,
  type Direction,
  type Rect,
} from "./grid";
import { addShortcut, arrangeShortcutsByName, removeShortcuts, renameShortcut, resolveShortcuts, savePositions, shortcutGridSize, SURFACE_PAD, widgetReserve, type ShortcutView } from "./shortcutModel";
import { chooseWallpaper, useWallpaperUrl } from "./wallpaper";
import styles from "./Surface.module.css";

const DRAG_THRESHOLD = 4;
const ARROWS: Record<string, Direction> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

/** Opens a shortcut's tool, or Pipelines on its pipeline. */
export function openShortcut(v: Pick<ShortcutView, "kind" | "id">): void {
  if (v.kind === "tool") {
    void openTool(v.id);
    return;
  }
  const p = usePipelines.getState();
  p.selectPipeline(v.id);
  p.setTab("pipelines");
  useUI.getState().navigate("pipelines");
}

/** `target` is a shortcut key; `tool` a tile's tool id (a tile menu). */
type MenuState = { x: number; y: number; target: string | null; tool?: string } | null;

const SHORTCUTS_GROUP = "shortcuts";

export function Surface() {
  const wallpaper = usePrefs((s) => s.wallpaper);
  const shortcuts = usePrefs((s) => s.shortcuts);
  const widgetsOn = usePrefs((s) => anyWidgetOn(s.widgets));
  const area = useDesktop((s) => s.area);
  const modules = useModules((s) => s.byId);
  const entries = usePipelines((s) => s.entries);
  const picture = useWallpaperUrl(wallpaper);
  const nav = useNavGroups();
  const collapsedGroups = usePrefs((s) => s.collapsedGroups);
  const pins = usePrefs((s) => s.pins);

  const rootRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [cursor, setCursor] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [band, setBand] = useState<Rect | null>(null);
  const [drag, setDrag] = useState<{ dx: number; dy: number; keys: ReadonlySet<string> } | null>(null);
  const anchor = useRef<string | null>(null);

  const areaW = area.w > 0 ? area.w : 1280;
  const reserve = widgetReserve(areaW, widgetsOn);
  const size = useMemo(() => shortcutGridSize(areaW, reserve, shortcuts.length), [areaW, reserve, shortcuts.length]);
  const views = useMemo(() => resolveShortcuts(shortcuts, modules, new Map(entries.map((e) => [e.pipeline.id, e.pipeline.name]))), [shortcuts, modules, entries]);
  const layout = useMemo(() => placeShortcuts(views.map((v) => ({ key: v.key, col: v.shortcut.col, row: v.shortcut.row })), size), [views, size]);
  const byKey = useMemo(() => new Map(views.map((v) => [v.key, v])), [views]);

  // Keep what the pointer handlers read current without re-binding them.
  const live = useRef({ layout, size, selected, byKey });
  live.current = { layout, size, selected, byKey };

  // Selection never points at shortcuts that are gone.
  useEffect(() => {
    setSelected((s) => {
      const next = new Set([...s].filter((k) => byKey.has(k)));
      return next.size === s.size ? s : next;
    });
    setCursor((c) => (c && byKey.has(c) ? c : null));
  }, [byKey]);

  const focusItem = (key: string) => {
    Array.from(rootRef.current?.querySelectorAll<HTMLElement>("[data-shortcut]") ?? [])
      .find((el) => el.dataset.shortcut === key)
      ?.focus();
  };

  const selectOnly = (key: string) => {
    setSelected(new Set([key]));
    setCursor(key);
    anchor.current = key;
  };

  // ---- pointer: items (select, drag to rearrange) ----
  const onItemPointerDown = (e: ReactPointerEvent<HTMLElement>, key: string) => {
    if (e.button !== 0 || renaming === key) return;
    e.stopPropagation();
    useDesktop.getState().focusDesktop();
    setMenu(null);
    const { layout: lay, size: sz } = live.current;
    const wasSelected = live.current.selected.has(key);
    let now: ReadonlySet<string>;
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(live.current.selected);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      now = next;
    } else if (e.shiftKey && anchor.current) {
      now = new Set(rangeBetween(lay, anchor.current, key));
    } else {
      now = wasSelected ? live.current.selected : new Set([key]);
    }
    setSelected(now);
    setCursor(key);
    if (!e.shiftKey) anchor.current = key;
    const plain = !e.ctrlKey && !e.metaKey && !e.shiftKey;
    const moving: ReadonlySet<string> = now.has(key) ? now : new Set([key]);
    const sx = e.clientX;
    const sy = e.clientY;
    let dragging = false;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (!dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      dragging = true;
      setDrag({ dx, dy, keys: moving });
    };
    const up = (ev: PointerEvent) => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      if (dragging) {
        setDrag(null);
        const dcol = Math.round((ev.clientX - sx) / CELL_W);
        const drow = Math.round((ev.clientY - sy) / CELL_H);
        if (dcol !== 0 || drow !== 0) savePositions(moveShortcuts(live.current.layout, moving, dcol, drow, sz));
      } else if (plain && wasSelected) {
        setSelected(new Set([key]));
      }
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
  };

  // ---- pointer: the empty desktop (rubber band) ----
  const onRootPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    useDesktop.getState().focusDesktop();
    setMenu(null);
    const t = e.target as Element;
    if (e.button !== 0 || t.closest("[data-shortcut], button") || (t.closest("[data-group]") && !t.closest("[data-shortcut-grid]"))) return;
    const root = rootRef.current;
    if (!root) return;
    const box = root.getBoundingClientRect();
    const ox = e.clientX - box.left;
    const oy = e.clientY - box.top;
    const base: ReadonlySet<string> = e.ctrlKey || e.metaKey ? live.current.selected : new Set();
    let moved = false;
    const move = (ev: PointerEvent) => {
      const x = ev.clientX - box.left;
      const y = ev.clientY - box.top;
      if (!moved && Math.hypot(x - ox, y - oy) < DRAG_THRESHOLD) return;
      moved = true;
      const r = { x: Math.min(ox, x), y: Math.min(oy, y), w: Math.abs(x - ox), h: Math.abs(y - oy) };
      setBand(r);
      // Cells are measured from the Shortcuts grid, which scrolls with the groups.
      const g = gridRef.current?.getBoundingClientRect();
      const local = g ? { ...r, x: r.x + box.left - g.left, y: r.y + box.top - g.top } : r;
      setSelected(new Set([...base, ...hitsInRect(live.current.layout, local)]));
    };
    const up = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      setBand(null);
      if (!moved && base.size === 0) {
        setSelected(new Set());
        setCursor(null);
      }
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
  };

  // ---- menus ----
  const onContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const tile = (e.target as Element).closest<HTMLElement>("[data-tool-tile]");
    if (tile) {
      setMenu({ x: e.clientX, y: e.clientY, target: null, tool: tile.dataset.toolTile ?? "" });
      return;
    }
    const hit = (e.target as Element).closest<HTMLElement>("[data-shortcut]");
    const key = hit?.dataset.shortcut ?? null;
    if (key && !live.current.selected.has(key)) selectOnly(key);
    setMenu({ x: e.clientX, y: e.clientY, target: key });
  };

  const allGroupIds = [SHORTCUTS_GROUP, ...nav.groups.map((g) => g.id)];

  const tileItems = (id: string): DesktopMenuItem[] => {
    const pinned = pins.includes(id);
    const has = usePrefs.getState().shortcuts.some((s) => s.kind === "tool" && s.id === id);
    return [
      { id: "open", label: "Open", icon: "external-link", onSelect: () => void openTool(id) },
      {
        id: "pin",
        label: pinned ? "Unpin from taskbar" : "Pin to taskbar",
        icon: pinned ? "pin-off" : "pin",
        separator: true,
        onSelect: () => usePrefs.getState().togglePin(id),
      },
      { id: "shortcut", label: "Add to Shortcuts", icon: "plus", disabled: has, tip: has ? "Already in Shortcuts" : "Put a shortcut to this tool in the Shortcuts group", onSelect: () => addShortcut("tool", id) },
      { id: "library", label: "Show its results in the Library", icon: "history", separator: true, onSelect: () => openLibrary({ moduleId: id }) },
    ];
  };

  const menuItems = (): DesktopMenuItem[] => {
    if (menu?.tool) return tileItems(menu.tool);
    const key = menu?.target;
    const v = key ? byKey.get(key) : undefined;
    if (v) {
      const keys = live.current.selected.has(v.key) ? [...live.current.selected] : [v.key];
      const items: DesktopMenuItem[] = [{ id: "open", label: "Open", icon: "external-link", onSelect: () => openShortcut(v) }];
      if (v.kind === "pipeline") {
        items.push({
          id: "run",
          label: "Run on files…",
          icon: "play",
          tip: "Choose files and start this pipeline",
          onSelect: () => openPipelineRunSheet(v.id, []),
        });
      }
      items.push(
        { id: "rename", label: "Rename label", icon: "pencil", separator: true, onSelect: () => setRenaming(v.key) },
        {
          id: "remove",
          label: keys.length > 1 ? `Remove ${keys.length} from desktop` : "Remove from desktop",
          icon: "trash-2",
          tip: "Removes the shortcut only; the tool, pipeline and your files stay",
          onSelect: () => removeShortcuts(keys),
        },
      );
      return items;
    }
    const widgets = usePrefs.getState().widgets;
    return [
      { id: "new", label: "New shortcut…", icon: "plus", tip: "Open Start and drag a tool onto the desktop", onSelect: () => useUI.getState().setPaletteOpen(true) },
      { id: "arrange", label: "Arrange by name", icon: "list-checks", onSelect: () => arrangeShortcutsByName() },
      {
        id: "widgets",
        label: anyWidgetOn(widgets) ? "Hide widgets" : "Show widgets",
        icon: "layout-grid",
        separator: true,
        onSelect: () => setAllWidgets(!anyWidgetOn(widgets)),
      },
      { id: "expand", label: "Expand all groups", icon: "chevron-down", separator: true, disabled: collapsedGroups.length === 0, onSelect: () => usePrefs.setState({ collapsedGroups: [] }) },
      { id: "collapse", label: "Collapse all groups", icon: "chevron-right", disabled: allGroupIds.every((g) => collapsedGroups.includes(g)), onSelect: () => usePrefs.setState({ collapsedGroups: allGroupIds }) },
      { id: "wallpaper", label: "Change wallpaper…", icon: "image", onSelect: () => void chooseWallpaper() },
      { id: "settings", label: "Desktop settings", icon: "settings", onSelect: () => useUI.getState().navigate("settings") },
    ];
  };

  // ---- keyboard (on the shortcut list) ----
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).tagName === "INPUT") return;
    const order = columnOrder(layout);
    const current = cursor && layout.has(cursor) ? cursor : (order[0] ?? null);
    const dir = ARROWS[e.key];
    if (dir) {
      e.preventDefault();
      if (!current) return;
      const next = neighbour(layout, current, dir);
      setCursor(next);
      setSelected(e.shiftKey ? new Set([...selected, current, next]) : new Set([next]));
      if (!e.shiftKey) anchor.current = next;
      focusItem(next);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const keys = selected.size > 0 ? [...selected] : current ? [current] : [];
      for (const k of keys) {
        const v = byKey.get(k);
        if (v) openShortcut(v);
      }
    } else if (e.key === "Delete") {
      e.preventDefault();
      if (selected.size > 0) removeShortcuts([...selected]);
    } else if (e.key === "F2" && current) {
      e.preventDefault();
      setRenaming(current);
    } else if (e.key === "Escape") {
      setSelected(new Set());
    } else if ((e.key === "a" || e.key === "A") && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      setSelected(new Set(order));
    } else if ((e.key === "F10" && e.shiftKey) || e.key === "ContextMenu") {
      e.preventDefault();
      if (!current) return;
      const r = (e.target as HTMLElement).getBoundingClientRect();
      if (!selected.has(current)) selectOnly(current);
      setMenu({ x: r.left + r.width / 2, y: r.top + r.height / 2, target: current });
    }
  };

  // ---- a tool dragged from Start becomes a shortcut ----
  const onDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasTool(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  };
  const onDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasTool(e)) return;
    e.preventDefault();
    const id = readTool(e);
    if (!id) return;
    const box = gridRef.current?.getBoundingClientRect();
    if (addShortcut("tool", id, { x: e.clientX - (box?.left ?? 0), y: e.clientY - (box?.top ?? 0) })) {
      const key = `tool:${id}`;
      setSelected(new Set([key]));
      setCursor(key);
    }
  };

  const tabKey = cursor && layout.has(cursor) ? cursor : (columnOrder(layout)[0] ?? null);

  return (
    <div
      ref={rootRef}
      id={DESKTOP_DROP_ID}
      className={cx(styles.surface, "on-shell")}
      data-region="desktop"
      data-file-drop-target
      onPointerDown={onRootPointerDown}
      onContextMenu={onContextMenu}
      onDragOver={onDragOver}
      onDrop={onDrop}
    >
      {picture.url ? <img className={styles.picture} src={picture.url} alt="" draggable={false} /> : null}
      {picture.url ? <div className={styles.dim} /> : null}
      <div className={styles.scroller} style={{ padding: SURFACE_PAD, paddingRight: SURFACE_PAD + reserve }} data-desktop-scroller>
        <div className={styles.columns}>
          <GroupPanel id={SHORTCUTS_GROUP} label="Shortcuts" family="document" count={views.length} collapsed={collapsedGroups.includes(SHORTCUTS_GROUP)} onToggle={() => usePrefs.getState().toggleGroup(SHORTCUTS_GROUP)} wide>
            <div ref={gridRef} data-shortcut-grid className={styles.gridArea} style={{ height: views.length ? size.rows * CELL_H + 16 : 34 }}>
      <div role="listbox" aria-label="Desktop shortcuts" aria-multiselectable="true" className={styles.list} onKeyDown={onKeyDown}>
        {views.map((v) => {
          const cell = layout.get(v.key);
          if (!cell) return null;
          const r = cellRect(cell);
          const dragged = drag?.keys.has(v.key) ?? false;
          const style: CSSProperties = { left: r.x, top: r.y, width: r.w, height: r.h, transform: dragged && drag ? `translate(${drag.dx}px, ${drag.dy}px)` : undefined };
          const isSelected = selected.has(v.key);
          return (
            <div
              key={v.key}
              id={`${v.kind === "tool" ? "tool-drop:" : "pipeline-drop:"}${v.id}`}
              role="option"
              aria-selected={isSelected}
              aria-label={v.name}
              tabIndex={v.key === tabKey ? 0 : -1}
              className={cx(styles.item, isSelected && styles.selected, dragged && styles.dragging, v.kind === "pipeline" && styles.pipeline)}
              style={style}
              data-shortcut={v.key}
              data-file-drop-target
              data-tip={v.kind === "pipeline" ? `${v.name} — drop files to run this pipeline` : `${v.name} — drop files to open them here`}
              onPointerDown={(e) => onItemPointerDown(e, v.key)}
              onFocus={() => setCursor(v.key)}
              onDoubleClick={() => openShortcut(v)}
            >
              <span className={styles.glyph}>
                {v.kind === "tool" ? <ToolGlyph id={v.id} icon={v.icon} size={48} /> : <ToolGlyph id="pipelines" size={48} />}
              </span>
              {renaming === v.key ? (
                <input
                  className={styles.rename}
                  aria-label={`Label for ${v.name}`}
                  defaultValue={v.shortcut.label || v.name}
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onPointerDown={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    const t = e.currentTarget.value.trim();
                    renameShortcut(v.key, t === v.baseName ? "" : t);
                    setRenaming(null);
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") e.currentTarget.blur();
                    else if (e.key === "Escape") {
                      e.currentTarget.value = v.shortcut.label || v.name;
                      e.currentTarget.blur();
                    }
                  }}
                />
              ) : (
                <span className={styles.label}>{v.name}</span>
              )}
            </div>
          );
        })}
      </div>
              {views.length === 0 ? <p className={styles.hint}>Drag a tool or a pipeline here to keep it close.</p> : null}
            </div>
          </GroupPanel>
          {nav.groups.map((g) => (
            <ToolGroup
              key={g.id}
              group={g}
              collapsed={collapsedGroups.includes(g.id)}
              onToggle={() => usePrefs.getState().toggleGroup(g.id)}
              onMenu={(x, y, tool) => setMenu({ x, y, target: null, tool })}
            />
          ))}
        </div>
      </div>
      {band ? <div className={styles.band} style={{ left: band.x, top: band.y, width: band.w, height: band.h }} aria-hidden="true" /> : null}
      {menu ? <DesktopMenu x={menu.x} y={menu.y} label={menu.tool ? "Tool" : menu.target ? "Shortcut" : "Desktop"} items={menuItems()} onClose={() => setMenu(null)} /> : null}
    </div>
  );
}
