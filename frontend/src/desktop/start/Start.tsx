/**
 * Start (Phase 28 §6.2, Mod+K or the ⊞ button): the palette and the sidebar in
 * one panel rising from the taskbar. Search first (tools, commands, settings,
 * pipelines, recent files), then Pinned, Recent and All tools by category, and
 * a footer with the workspace, Settings, Setup and Keyboard shortcuts.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Icon, Kbd, cx, toast, ToolGlyph } from "@/components";
import { DepState, LibraryService } from "@/lib/api";
import { useCommandRegistry } from "@/lib/commands";
import { toAppError } from "@/lib/errors";
import { hasTool, readTool, startPathsDrag, startToolDrag } from "@/lib/fileDrag";
import { useShortcut } from "@/lib/shortcuts";
import { preloadToolView } from "@/lib/toolActions";
import { useDeps } from "@/state/deps";
import { useRecentOutputs } from "@/state/library";
import { useUI } from "@/state/ui";
import { PIPELINES_ITEM, RECENT_ITEM, useNavGroups, useVisibleModules, type NavItem } from "@/shell/nav";
import { WorkspaceChip } from "@/shell/WorkspaceChip";
import { appMeta, isApp } from "../apps";
import { usePrefs } from "../prefs";
import { useDesktop } from "../store";
import { reorderPins } from "../taskbar/model";
import { buildCandidates, searchEntries, type Entry } from "./entries";
import { useStartPick } from "./pick";
import styles from "./Start.module.css";

/** One selectable thing in the panel (a tool, a file, a search hit). */
interface Row {
  key: string;
  title: string;
  subtitle?: string;
  icon: string;
  toolId?: string;
  path?: string;
  indices?: number[];
  shortcut?: string;
  variant?: boolean;
  soon?: boolean;
  tile?: boolean;
  run: () => void;
  alt?: () => void;
}

interface Section {
  id: string;
  label: string;
  layout: "list" | "grid";
  rows: Row[];
  toggle?: { open: boolean; onToggle: () => void };
}

const fail = (e: unknown) => toast({ tone: "danger", title: toAppError(e).message });

function Highlighted({ text, indices }: { text: string; indices: number[] }) {
  if (indices.length === 0) return <>{text}</>;
  const set = new Set(indices);
  const out: React.ReactNode[] = [];
  let buf = "";
  let marked = false;
  const flush = () => {
    if (!buf) return;
    out.push(marked ? <mark key={out.length}>{buf}</mark> : buf);
    buf = "";
  };
  for (let i = 0; i < text.length; i++) {
    const m = set.has(i);
    if (m !== marked) {
      flush();
      marked = m;
    }
    buf += text.charAt(i);
  }
  flush();
  return <>{out}</>;
}

const toolRow = (it: NavItem, navigate: (id: string) => void, keyPrefix = ""): Row => ({
  key: `${keyPrefix}${it.id}`,
  title: it.label,
  subtitle: it.tip,
  icon: it.icon,
  toolId: it.id,
  variant: !!it.variantOf,
  soon: it.soon,
  run: () => navigate(it.id),
});

/** Start is mounted once by the shell (it is the old `CommandPalette`'s place); it renders only while open. */
export function Start() {
  const open = useUI((s) => s.paletteOpen);
  const setOpen = useUI((s) => s.setPaletteOpen);
  useShortcut("Mod+K", () => setOpen(!useUI.getState().paletteOpen), { allowInInputs: true, global: true });
  useShortcut("Escape", () => setOpen(false), { when: open, allowInInputs: true, global: true });
  useEffect(() => {
    if (!open) useStartPick.setState({ onPick: null });
  }, [open]);
  return open ? <StartPanel onClose={() => setOpen(false)} /> : null;
}

function StartPanel({ onClose }: { onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const modules = useVisibleModules();
  const commands = useCommandRegistry((s) => s.commands);
  const outputs = useRecentOutputs(undefined, 200);
  const recentOutputs = useMemo(() => outputs.filter((o) => !o.missing).slice(0, 5), [outputs]);
  const { groups, soon } = useNavGroups();
  const pins = usePrefs((s) => s.pins);
  const recentTools = useUI((s) => s.recentTools);
  const collapsedGroups = useUI((s) => s.collapsedGroups);
  const comingSoonOpen = useUI((s) => s.comingSoonOpen);
  const windows = useDesktop((s) => s.windows);
  const focusedId = useDesktop((s) => s.focused);
  const areaH = useDesktop((s) => s.area.h);
  const onPick = useStartPick((s) => s.onPick);
  const deps = useDeps((s) => s.list);
  const reduce = usePrefs((s) => s.reduceMotion);

  const navigate = useUI.getState().navigate;
  const searching = query.trim().length > 0;

  const entries = useMemo<Entry[]>(() => {
    if (!searching) return [];
    const winInfo = Object.fromEntries(Object.values(windows).map((w) => [w.id, { id: w.id, app: w.app }]));
    const focused = focusedId ? (winInfo[focusedId] ?? null) : null;
    const appName = (app: string) => appMeta(app)?.name ?? app;
    const candidates = buildCandidates({
      modules,
      commands,
      focused,
      windows: winInfo,
      appName,
      navigate: (id) => useUI.getState().navigate(id),
      focusWindow: (id) => useDesktop.getState().focus(id),
      fail,
      dev: import.meta.env.DEV,
    });
    const found = searchEntries(query, candidates, outputs, focused ? appName(focused.app) : null, {
      open: (o) => void LibraryService.Open(o.id).catch(fail),
      reveal: (o) => void LibraryService.Reveal(o.id).catch(fail),
    });
    return onPick ? found.filter((e) => e.kind === "tool") : found;
  }, [searching, query, modules, commands, outputs, windows, focusedId, onPick]);

  const sections = useMemo<Section[]>(() => {
    if (searching) {
      const out: Section[] = [];
      for (const e of entries) {
        let s = out[out.length - 1];
        if (!s || s.label !== e.section) {
          s = { id: e.section, label: e.section, layout: "list", rows: [] };
          out.push(s);
        }
        s.rows.push({ key: e.key, title: e.title, subtitle: e.subtitle, icon: e.icon, toolId: e.toolId, path: e.path, indices: e.indices, shortcut: e.shortcut, run: e.run, alt: e.alt });
      }
      return out;
    }
    const byId = new Map<string, NavItem>();
    for (const g of groups) for (const it of g.items) byId.set(it.id, it);
    byId.set(RECENT_ITEM.id, RECENT_ITEM);
    byId.set(PIPELINES_ITEM.id, PIPELINES_ITEM);
    const out: Section[] = [];
    const pinned = pins.map((p) => byId.get(p)).filter((it): it is NavItem => !!it);
    if (pinned.length > 0) out.push({ id: "pinned", label: "Pinned", layout: "grid", rows: pinned.map((it) => ({ ...toolRow({ ...it, variantOf: undefined }, navigate, "pin:"), tile: true })) });
    const recentApps = recentTools.map((id) => byId.get(id)).filter((it): it is NavItem => !!it).slice(0, 5);
    const recentRows: Row[] = [
      ...recentApps.map((it) => toolRow({ ...it, variantOf: undefined }, navigate, "recent:")),
      ...recentOutputs.map<Row>((o) => ({
        key: `out:${o.id}`,
        title: o.name,
        icon: o.kind === "audio" ? "music" : o.kind === "video" ? "film" : "file",
        path: o.path,
        run: () => void LibraryService.Open(o.id).catch(fail),
        alt: () => void LibraryService.Reveal(o.id).catch(fail),
      })),
    ];
    if (recentRows.length > 0) out.push({ id: "recent", label: "Recent", layout: "list", rows: recentRows });
    out.push({ id: "library", label: "Library", layout: "list", rows: [toolRow(RECENT_ITEM, navigate, "all:")] });
    out.push({ id: "automation", label: "Automation", layout: "list", rows: [toolRow(PIPELINES_ITEM, navigate, "all:")] });
    for (const g of groups) {
      const isOpen = !collapsedGroups.includes(g.id);
      out.push({
        id: g.id,
        label: g.label,
        layout: "list",
        rows: isOpen ? g.items.map((it) => toolRow(it, navigate, "all:")) : [],
        toggle: { open: isOpen, onToggle: () => useUI.getState().toggleGroup(g.id) },
      });
    }
    if (soon.length > 0) {
      out.push({
        id: "soon",
        label: "Coming soon",
        layout: "list",
        rows: comingSoonOpen ? soon.map((it) => toolRow(it, navigate, "soon:")) : [],
        toggle: { open: comingSoonOpen, onToggle: () => useUI.getState().setComingSoonOpen(!comingSoonOpen) },
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searching, entries, groups, soon, pins, recentTools, recentOutputs, collapsedGroups, comingSoonOpen]);

  const flat = useMemo(() => sections.flatMap((s) => s.rows), [sections]);
  const active = Math.min(cursor, Math.max(0, flat.length - 1));

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [active, flat]);

  const settingsDot = useMemo<"warn" | "danger" | null>(() => {
    const required = deps.filter((d) => d.required);
    if (required.some((d) => d.state === DepState.DepError)) return "danger";
    if (required.some((d) => d.state === DepState.DepMissing)) return "warn";
    return null;
  }, [deps]);

  const choose = (r: Row | undefined, alt: boolean) => {
    if (!r) return;
    onClose();
    if (onPick) {
      if (r.toolId && isApp(r.toolId)) onPick(r.toolId);
      return;
    }
    if (alt && r.alt) r.alt();
    else r.run();
  };

  const onKeyDown = (ev: React.KeyboardEvent) => {
    const n = flat.length;
    if (ev.key === "ArrowDown" || ev.key === "ArrowRight" || (ev.ctrlKey && ev.key.toLowerCase() === "n")) {
      if ((ev.key === "ArrowRight" || ev.key === "ArrowLeft") && (searching || (ev.target as HTMLInputElement).value !== "")) return;
      ev.preventDefault();
      setCursor(n ? (active + 1) % n : 0);
    } else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft" || (ev.ctrlKey && ev.key.toLowerCase() === "p")) {
      if (ev.key === "ArrowLeft" && searching) return;
      ev.preventDefault();
      setCursor(n ? (active - 1 + n) % n : 0);
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      choose(flat[active], ev.metaKey || ev.ctrlKey);
    }
  };

  let index = -1;
  const renderRow = (r: Row) => {
    const i = ++index;
    const pinned = !!r.toolId && pins.includes(r.toolId);
    const canPin = !!r.toolId && !r.soon && isApp(r.toolId) && !r.tile;
    return (
      <div
        key={r.key}
        role="option"
        aria-selected={i === active}
        className={cx(styles.row, r.tile && styles.tile, r.variant && styles.variant, r.soon && styles.soon, i === active && styles.selected)}
        data-testid={r.toolId ? `start-${r.key.split(":").pop()}` : undefined}
        id={r.toolId && !r.soon ? `tool-drop:${r.toolId}` : undefined}
        data-file-drop-target={r.toolId && !r.soon ? "" : undefined}
        draggable={!!r.toolId || !!r.path}
        onDragStart={(e) => {
          if (r.toolId) startToolDrag(e, r.toolId);
          else if (r.path) startPathsDrag(e, [r.path]);
        }}
        onDragOver={(e) => r.tile && hasTool(e) && e.preventDefault()}
        onDrop={(e) => {
          if (!r.tile || !r.toolId || !hasTool(e)) return;
          const app = readTool(e);
          if (!app || !isApp(app)) return;
          e.preventDefault();
          usePrefs.getState().setPins(reorderPins(usePrefs.getState().pins, app, r.toolId));
        }}
        onMouseMove={() => i !== active && setCursor(i)}
        onPointerEnter={() => r.toolId && preloadToolView(r.toolId)}
        onClick={(ev) => choose(r, ev.metaKey || ev.ctrlKey)}
      >
        {r.toolId ? <ToolGlyph id={r.toolId} icon={r.icon} size={r.tile ? 40 : 22} /> : <Icon name={r.icon} size={18} />}
        <span className={styles.title}>
          <span className={styles.name}>
            <Highlighted text={r.title} indices={r.indices ?? []} />
          </span>
          {r.subtitle && !r.tile && <span className={styles.subtitle}>{r.subtitle}</span>}
        </span>
        {r.soon && <Badge tip="Not available yet">SOON</Badge>}
        {r.shortcut && <Kbd combo={r.shortcut} />}
        {(canPin || (r.tile && r.toolId)) && (
          <button
            type="button"
            className={cx(styles.pin, pinned && styles.pinned)}
            aria-label={pinned ? `Unpin ${r.title}` : `Pin ${r.title}`}
            aria-pressed={pinned}
            data-tip={pinned ? "Remove from the taskbar" : "Pin to the taskbar"}
            onClick={(e) => {
              e.stopPropagation();
              usePrefs.getState().togglePin(r.toolId as string);
            }}
          >
            <Icon name={pinned ? "pin-off" : "pin"} size={12} />
          </button>
        )}
      </div>
    );
  };

  return (
    <>
      <div className={styles.backdrop} onMouseDown={onClose} data-testid="start-backdrop" />
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label="Start"
        data-region="start"
        data-reduce-motion={reduce ? "true" : undefined}
        style={{ height: Math.min(720, Math.max(320, areaH - 16)) }}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className={styles.inputRow}>
          <Icon name="search" size={16} />
          <input
            autoFocus
            className={styles.input}
            placeholder={onPick ? "Choose a tool…" : "Search tools, actions, files…"}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls="start-list"
            aria-label="Search commands"
            data-tip="Type to filter. Arrows move, Enter opens, Esc closes"
          />
        </div>
        <div className={styles.list} ref={listRef} id="start-list" role="listbox" aria-label="Results">
          {searching && flat.length === 0 && <div className={styles.empty}>No results</div>}
          {sections.map((s) => (
            <section key={s.id} className={styles.section} aria-label={s.label}>
              {s.toggle ? (
                <button type="button" className={cx(styles.group, styles.groupToggle)} onClick={s.toggle.onToggle} aria-expanded={s.toggle.open} data-tip={s.toggle.open ? `Hide the ${s.label} tools` : `Show the ${s.label} tools`}>
                  <Icon name={s.toggle.open ? "chevron-down" : "chevron-right"} size={12} />
                  {s.label}
                </button>
              ) : s.id === "library" ? null : (
                <div className={styles.group}>{s.label}</div>
              )}
              <div className={s.layout === "grid" ? styles.grid : undefined}>{s.rows.map(renderRow)}</div>
            </section>
          ))}
        </div>
        <div className={styles.footer}>
          <WorkspaceChip collapsed={false} inline placement="above" />
          <span className={styles.spacer} />
          <button type="button" className={styles.footBtn} onClick={() => { onClose(); navigate("settings"); }} data-tip="Library folder, tool packs, shortcuts, appearance and dependencies">
            <Icon name="settings" size={14} />
            Settings
            {settingsDot && <span className={cx(styles.dot, styles[settingsDot])} data-testid={`dot-${settingsDot}`} data-tip={settingsDot === "danger" ? "A required component failed to install: open Settings" : "A required component is missing: open Settings to install it"} />}
          </button>
          <button type="button" className={styles.footBtn} onClick={() => { onClose(); navigate("setup"); }} data-tip="Run the first-run setup again">
            <Icon name="wand-sparkles" size={14} />
            Setup
          </button>
          <button type="button" className={styles.footBtn} onClick={() => { onClose(); useUI.getState().setShortcutsOpen(true); }} data-tip="Every shortcut, for the whole desktop and for the tool you are in">
            <Icon name="keyboard" size={14} />
            Keyboard shortcuts
          </button>
        </div>
      </div>
    </>
  );
}
