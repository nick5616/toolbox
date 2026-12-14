import { InboxDestKind, InboxKind, type InboxItem } from "@/lib/api";
import type { IconName } from "@/components";

/** What a destination key does (keys 1–5 in the Inbox window). */
export type Dest = "note" | "project" | "later" | "board" | "discard";

export interface DestInfo {
  dest: Dest;
  key: string;
  label: string;
  icon: IconName;
  tip: string;
}

export const DESTS: readonly DestInfo[] = [
  { dest: "note", key: "1", label: "To note", icon: "notebook-pen", tip: "Add to today's note, or Shift+click for a new note" },
  { dest: "project", key: "2", label: "To project", icon: "folder", tip: "Record these as being for a project" },
  { dest: "later", key: "3", label: "Later", icon: "clock", tip: "Put these on your read, watch and try list" },
  { dest: "board", key: "4", label: "To board", icon: "layout-dashboard", tip: "Pin these to a mood or reference board" },
  { dest: "discard", key: "5", label: "Discard", icon: "trash-2", tip: "Set these aside. Files stay in the Inbox folder" },
];

export function destForKey(key: string): DestInfo | undefined {
  return DESTS.find((d) => d.key === key);
}

/** The Go destination kind of a UI destination ("discard" has none). */
export function destKindOf(d: Exclude<Dest, "discard">): InboxDestKind {
  switch (d) {
    case "note":
      return InboxDestKind.DestNote;
    case "project":
      return InboxDestKind.DestProject;
    case "later":
      return InboxDestKind.DestLater;
    case "board":
      return InboxDestKind.DestBoard;
  }
}

/** A suggestion from the model, if it is one of the four destinations. */
export function asSuggestion(s: string): Exclude<Dest, "discard"> | "" {
  return s === "note" || s === "project" || s === "later" || s === "board" ? s : "";
}

export function kindIcon(k: InboxKind): IconName {
  switch (k) {
    case InboxKind.InboxLink:
      return "link";
    case InboxKind.InboxFile:
      return "file";
    case InboxKind.InboxClip:
      return "clipboard";
    case InboxKind.InboxVoice:
      return "mic";
    default:
      return "pencil";
  }
}

export function kindLabel(k: InboxKind): string {
  switch (k) {
    case InboxKind.InboxLink:
      return "Link";
    case InboxKind.InboxFile:
      return "File";
    case InboxKind.InboxClip:
      return "Clipboard";
    case InboxKind.InboxVoice:
      return "Voice memo";
    default:
      return "Thought";
  }
}

export const baseName = (p: string): string => p.split(/[\\/]+/).filter(Boolean).pop() ?? p;

/** The one line a row shows for an item. */
export function itemTitle(it: InboxItem): string {
  const first = (s: string) => s.trim().split(/\r?\n/, 1)[0] ?? "";
  switch (it.kind) {
    case InboxKind.InboxLink:
      return first(it.text) || it.url;
    case InboxKind.InboxFile:
      return baseName(it.path);
    case InboxKind.InboxVoice:
      return first(it.text) || "Transcribing…";
    default:
      return first(it.text);
  }
}

/** Is `s` exactly one web link? (The capture box then offers the link actions.) */
export function isWebLink(s: string): boolean {
  const t = s.trim();
  if (!t || /\s/.test(t)) return false;
  try {
    const u = new URL(t);
    return (u.protocol === "http:" || u.protocol === "https:") && u.host !== "";
  } catch {
    return false;
  }
}

/** "now", "5 min", "3 h", "yesterday", "Mon 9 Dec" — short and calm. */
export function whenLabel(ms: number, now: number = Date.now()): string {
  const d = Math.max(0, now - ms);
  const min = Math.floor(d / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const days = Math.floor(h / 24);
  if (days === 1) return "yesterday";
  return new Date(ms).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
}

/** Where an item came from, for the row's "source" column. */
export function sourceLabel(it: InboxItem): string {
  switch (it.source) {
    case "popup":
      return "Capture";
    case "pipeline":
      return "Pipeline";
    case "voice":
      return "Recorded";
    case "window":
    case "":
      return "Inbox";
    default:
      return it.source.charAt(0).toUpperCase() + it.source.slice(1);
  }
}

// ── selection ────────────────────────────────────────────────────────────────

export interface Selection {
  ids: ReadonlySet<string>;
  /** The last item clicked: Shift-click ranges from here. */
  anchor: string;
}

export const EMPTY_SELECTION: Selection = { ids: new Set(), anchor: "" };

export interface ClickMods {
  shift: boolean;
  ctrl: boolean;
}

/** The items between two ids (both included), in list order. */
export function rangeIds(order: readonly string[], a: string, b: string): string[] {
  const i = order.indexOf(a);
  const j = order.indexOf(b);
  if (i < 0 || j < 0) return j >= 0 ? [b] : [];
  const [lo, hi] = i < j ? [i, j] : [j, i];
  return order.slice(lo, hi + 1);
}

/** A click: plain selects one, Ctrl toggles, Shift ranges from the anchor. */
export function clickSelect(sel: Selection, order: readonly string[], id: string, mods: ClickMods): Selection {
  if (mods.shift && sel.anchor) {
    const ids = new Set(mods.ctrl ? sel.ids : []);
    for (const r of rangeIds(order, sel.anchor, id)) ids.add(r);
    return { ids, anchor: sel.anchor };
  }
  if (mods.ctrl) {
    const ids = new Set(sel.ids);
    if (ids.has(id)) ids.delete(id);
    else ids.add(id);
    return { ids, anchor: id };
  }
  return { ids: new Set([id]), anchor: id };
}

/** Drag-paint: everything from where the drag began to the item under the pointer. */
export function paintSelect(base: ReadonlySet<string>, order: readonly string[], from: string, to: string, additive: boolean): Selection {
  const ids = new Set(additive ? base : []);
  for (const r of rangeIds(order, from, to)) ids.add(r);
  return { ids, anchor: from };
}

/** Drops ids that are no longer in the list. */
export function prune(sel: Selection, order: readonly string[]): Selection {
  const live = new Set(order);
  let changed = false;
  const ids = new Set<string>();
  for (const id of sel.ids) {
    if (live.has(id)) ids.add(id);
    else changed = true;
  }
  const anchor = live.has(sel.anchor) ? sel.anchor : "";
  return changed || anchor !== sel.anchor ? { ids, anchor } : sel;
}
