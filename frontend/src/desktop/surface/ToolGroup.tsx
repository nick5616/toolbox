/**
 * One labelled group panel on the desktop (§23): its name lettered
 * on the wall, a count and a collapse chevron. `ToolGroup` fills it with tool tiles.
 *
 * A tile is a launcher: one click opens the tool, files dropped on it open the
 * tool with them (`tool-drop:<id>`), and dragging it is a tool drag (the
 * taskbar pins it, the Shortcuts group adds it). Each group is one tab stop
 * (roving focus); arrows move inside it.
 */
import { useState, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Icon, paintOf, ToolGlyph, cx } from "@/components";
import { startToolDrag } from "@/lib/fileDrag";
import { openTool } from "@/lib/openTool";
import type { NavGroup, NavItem } from "@/shell/nav";
import { TOOL_DROP_PREFIX } from "@/shell/dropRouting";
import { windowIdOf } from "../apps";
import { useDesktop } from "../store";
import styles from "./ToolGroup.module.css";

export interface GroupPanelProps {
  id: string;
  label: string;
  count: number;
  collapsed: boolean;
  onToggle: () => void;
  /** The panel spans every column (the Shortcuts group). */
  wide?: boolean;
  /** Which paint its name is in. */
  family?: string;
  children?: ReactNode;
}

export function GroupPanel({ id, label, count, collapsed, onToggle, wide, family = id, children }: GroupPanelProps) {
  const bodyId = `desktop-group-${id}`;
  return (
    <section className={cx(styles.panel, wide && styles.wide)} style={paintOf(family)} data-group={id} aria-label={label}>
      <button type="button" className={styles.head} aria-expanded={!collapsed} aria-controls={bodyId} onClick={onToggle} data-tip={collapsed ? `Show ${label}` : `Hide ${label}`}>
        <span className={styles.title}>{label}</span>
        <span className={styles.count}>{count}</span>
        <Icon name={collapsed ? "chevron-right" : "chevron-down"} size={14} className={styles.fold} />
      </button>
      {collapsed ? null : (
        <div id={bodyId} className={styles.body}>
          {children}
        </div>
      )}
    </section>
  );
}

export interface ToolGroupProps {
  group: NavGroup;
  collapsed: boolean;
  onToggle: () => void;
  /** Opens the tile's menu at a point. */
  onMenu: (x: number, y: number, toolId: string) => void;
}

export function ToolGroup({ group, collapsed, onToggle, onMenu }: ToolGroupProps) {
  const [active, setActive] = useState<string | null>(null);
  const ids = group.items.map((i) => i.id);
  const stop = active && ids.includes(active) ? active : ids[0];

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const tiles = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-tool-tile]"));
    const i = tiles.findIndex((t) => t === document.activeElement || t.contains(document.activeElement));
    if (i < 0) return;
    const here = tiles[i]!;
    if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
      e.preventDefault();
      const r = here.getBoundingClientRect();
      onMenu(r.left + r.width / 2, r.top + r.height / 2, here.dataset.toolTile ?? "");
      return;
    }
    // Tiles per row: those sharing the first tile's top (all of them when there is no layout).
    const top0 = tiles[0]!.offsetTop;
    const perRow = Math.max(1, tiles.filter((t) => t.offsetTop === top0).length);
    let next = i;
    if (e.key === "ArrowRight") next = i + 1;
    else if (e.key === "ArrowLeft") next = i - 1;
    else if (e.key === "ArrowDown") next = i + perRow;
    else if (e.key === "ArrowUp") next = i - perRow;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = tiles.length - 1;
    else return;
    e.preventDefault();
    tiles[Math.max(0, Math.min(tiles.length - 1, next))]?.focus();
  };

  return (
    <GroupPanel id={group.id} label={group.label} count={group.items.length} collapsed={collapsed} onToggle={onToggle}>
      <div className={styles.tiles} role="group" aria-label={`${group.label} tools`} onKeyDown={onKeyDown}>
        {group.items.map((it) => (
          <Tile key={it.id} item={it} tabStop={it.id === stop} onFocus={() => setActive(it.id)} onMenu={onMenu} />
        ))}
      </div>
    </GroupPanel>
  );
}

function Tile({ item, tabStop, onFocus, onMenu }: { item: NavItem; tabStop: boolean; onFocus: () => void; onMenu: ToolGroupProps["onMenu"] }) {
  // open somewhere: what hangs here is its shadow
  const out = useDesktop((s) => !!s.windows[windowIdOf(item.id)] && s.windows[windowIdOf(item.id)]!.app === item.id);
  return (
    <button
      type="button"
      id={`${TOOL_DROP_PREFIX}${item.id}`}
      className={cx(styles.tile, item.variantOf && styles.variant)}
      tabIndex={tabStop ? 0 : -1}
      draggable
      data-tool-tile={item.id}
      data-file-drop-target
      data-out={out || undefined}
      data-tip={out ? `${item.label} is out. Click to go to it` : item.tip ? `${item.label}. ${item.tip}` : item.label}
      aria-label={item.label}
      onFocus={onFocus}
      onClick={() => void openTool(item.id)}
      onDragStart={(e: ReactDragEvent<HTMLButtonElement>) => startToolDrag(e, item.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onMenu(e.clientX, e.clientY, item.id);
      }}
    >
      <span className={styles.well}>
        <ToolGlyph id={item.id} icon={item.icon} size={50} shadow={out} />
      </span>
      <span className={styles.name}>{item.label}</span>
    </button>
  );
}
