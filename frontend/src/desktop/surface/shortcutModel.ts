/**
 * Desktop shortcuts as data (Phase 28 §8.1): what a shortcut is called and
 * shows, and the edits that save to `usePrefs().shortcuts`. Other parts of the
 * desktop (Start's "Pin to desktop") use `addShortcut`.
 */
import { appMeta } from "../apps";
import { usePrefs, type DesktopShortcut } from "../prefs";
import { useDesktop } from "../store";
import { usePipelines } from "@/state/pipelines";
import { useModules } from "@/state/modules";
import { WIDGET_COLUMN_MIN_AREA, WIDGET_COLUMN_WIDTH, anyWidgetOn } from "../widgets/model";
import { CELL_W, GRID_PAD, arrangeByName, cellAt, freeCellNear, placeShortcuts, type Cell, type GridSize } from "./grid";

/** Space between the desktop's edge and the groups (and between groups' columns). */
export const SURFACE_PAD = 12;

/** Width the widget column takes from the desktop (0 when it isn't showing). */
export function widgetReserve(areaW: number, widgetsOn: boolean): number {
  return areaW >= WIDGET_COLUMN_MIN_AREA && widgetsOn ? WIDGET_COLUMN_WIDTH + 16 : 0;
}

/**
 * The Shortcuts group's grid: as many cells across as the group is wide, and
 * always enough rows for every shortcut plus a free cell (at least three).
 */
export function shortcutGridSize(areaW: number, reserve: number, count: number): GridSize {
  const inner = areaW - reserve - SURFACE_PAD * 2 - 2;
  const cols = Math.max(1, Math.floor((inner - GRID_PAD * 2) / CELL_W));
  return { cols, rows: Math.max(3, Math.ceil((count + 1) / cols)) };
}

export type ShortcutKind = DesktopShortcut["kind"];

export const shortcutKey = (s: Pick<DesktopShortcut, "kind" | "id">): string => `${s.kind}:${s.id}`;

export interface ShortcutView {
  key: string;
  kind: ShortcutKind;
  id: string;
  /** The label shown: the user's, else the tool's or pipeline's name. */
  name: string;
  /** The tool's or pipeline's own name (what an empty label shows). */
  baseName: string;
  icon: string;
  shortcut: DesktopShortcut;
}

/**
 * The shortcuts that can be shown now: a tool that isn't (or is no longer) a
 * known app, or a pipeline that was deleted, is left out (it stays saved: a
 * module list that loads late must not lose anyone's desktop).
 */
export function resolveShortcuts(
  shortcuts: readonly DesktopShortcut[],
  modules: Record<string, unknown>,
  pipelineNames: ReadonlyMap<string, string>,
): ShortcutView[] {
  const out: ShortcutView[] = [];
  for (const s of shortcuts) {
    if (s.kind === "tool") {
      const meta = appMeta(s.id, modules as Parameters<typeof appMeta>[1]);
      if (!meta) continue;
      out.push({ key: shortcutKey(s), kind: "tool", id: s.id, name: s.label || meta.name, baseName: meta.name, icon: meta.icon, shortcut: s });
    } else {
      const name = pipelineNames.get(s.id);
      if (name === undefined) continue;
      out.push({ key: shortcutKey(s), kind: "pipeline", id: s.id, name: s.label || name, baseName: name, icon: "workflow", shortcut: s });
    }
  }
  return out;
}

/** Hooks' worth of data for code outside React (the model's own edits). */
function currentViews(): ShortcutView[] {
  const names = new Map(usePipelines.getState().entries.map((e) => [e.pipeline.id, e.pipeline.name]));
  return resolveShortcuts(usePrefs.getState().shortcuts, useModules.getState().byId, names);
}

function currentSize(): GridSize {
  const a = useDesktop.getState().area;
  const prefs = usePrefs.getState();
  const w = a.w > 0 ? a.w : 1280;
  return shortcutGridSize(w, widgetReserve(w, anyWidgetOn(prefs.widgets)), prefs.shortcuts.length);
}

/** Writes new cells for the shortcuts in `positions`; everything else is kept as it was. */
export function savePositions(positions: ReadonlyMap<string, Cell>): void {
  const next = usePrefs.getState().shortcuts.map((s) => {
    const c = positions.get(shortcutKey(s));
    return c ? { ...s, col: c.col, row: c.row } : s;
  });
  usePrefs.getState().setShortcuts(next);
}

/** Adds a shortcut (on the cell under `at`, else the first free cell). A second one for the same tool or pipeline is never added. Returns true when added. */
export function addShortcut(kind: ShortcutKind, id: string, at?: { x: number; y: number }): boolean {
  const prefs = usePrefs.getState();
  if (prefs.shortcuts.some((s) => s.kind === kind && s.id === id)) return false;
  const size = currentSize();
  const layout = placeShortcuts(
    prefs.shortcuts.map((s) => ({ key: shortcutKey(s), col: s.col, row: s.row })),
    size,
  );
  const want = at ? cellAt(at.x, at.y, size) : { col: 0, row: 0 };
  const cell = freeCellNear(layout, want, size);
  prefs.setShortcuts([...prefs.shortcuts, { kind, id, label: "", col: cell.col, row: cell.row }]);
  return true;
}

/** Removes shortcuts only: never the tools, pipelines or files they point to. */
export function removeShortcuts(keys: readonly string[]): void {
  const gone = new Set(keys);
  const prefs = usePrefs.getState();
  prefs.setShortcuts(prefs.shortcuts.filter((s) => !gone.has(shortcutKey(s))));
}

/** A label for a shortcut ("" goes back to the tool's or pipeline's name). */
export function renameShortcut(key: string, label: string): void {
  const prefs = usePrefs.getState();
  prefs.setShortcuts(prefs.shortcuts.map((s) => (shortcutKey(s) === key ? { ...s, label: label.trim() } : s)));
}

/** "Arrange by name" for the shortcuts that are showing. */
export function arrangeShortcutsByName(): void {
  savePositions(arrangeByName(currentViews().map((v) => ({ key: v.key, name: v.name })), currentSize()));
}
