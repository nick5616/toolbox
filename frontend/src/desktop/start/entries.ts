/**
 * Start's search engine (Phase 28 §6.2): the palette's, extended for windows.
 * Tools, commands (the focused window's own first, under its app's name; the
 * other windows' labelled "App: …" and focusing their window before running),
 * settings, pipelines and recent files. Pure: `buildCandidates` + `searchEntries`.
 */
import type { Command } from "@/lib/commands";
import { fuzzyScore } from "@/lib/fuzzy";
import type { OutputView } from "@/state/library";
import type { ModuleView } from "@/state/modules";
import { keywordsFor, wordMatch } from "@/shell/keywords";
import { RECENT_ITEM, SETTINGS_ITEM } from "@/shell/nav";

export const MAX_RESULTS = 50;

export type EntryKind = "tool" | "command" | "pipeline" | "output";

export interface Entry {
  key: string;
  kind: EntryKind;
  section: string;
  title: string;
  /** Second line (a tool's tagline). */
  subtitle?: string;
  /** Extra search words (not shown). */
  words?: string[];
  icon: string;
  shortcut?: string;
  /** The tool's id (tool entries): drag source, pick mode. */
  toolId?: string;
  /** The file's path (output entries): drag source. */
  path?: string;
  score: number;
  indices: number[];
  run: () => void;
  alt?: () => void;
}

export type Candidate = Omit<Entry, "score" | "indices">;

/** The fixed sections, in order. The focused window's own section comes before all of them. */
export const SECTION_ORDER = ["Navigate", "Actions", "Other windows", "Pipelines", "Recent outputs"];

export interface WindowInfo {
  id: string;
  app: string;
}

export interface CandidateContext {
  modules: readonly ModuleView[];
  commands: Record<string, Command>;
  /** The focused desktop window (null = the desktop). */
  focused: WindowInfo | null;
  /** Every open window, by id. */
  windows: Readonly<Record<string, WindowInfo>>;
  appName: (app: string) => string;
  navigate: (id: string) => void;
  /** Focuses a window (before running one of its commands). */
  focusWindow: (id: string) => void;
  fail: (e: unknown) => void;
  dev?: boolean;
}

/** Every searchable thing except files. */
export function buildCandidates(c: CandidateContext): Candidate[] {
  const all: Candidate[] = [];
  const nav = (id: string, title: string, icon: string, subtitle?: string, words?: string[]) =>
    all.push({ key: `nav:${id}`, kind: "tool", section: "Navigate", title, icon, subtitle, words, toolId: id, run: () => c.navigate(id) });
  nav(RECENT_ITEM.id, "Library", RECENT_ITEM.icon, "Every file your tools have made");
  for (const m of c.modules) nav(m.id, m.name, m.icon, m.tagline || undefined, keywordsFor(m.id, (m as { keywords?: string[] | null }).keywords));
  nav(SETTINGS_ITEM.id, "Settings", SETTINGS_ITEM.icon, "Library folder, packs, shortcuts, appearance");
  if (c.dev) nav("gallery", "Component gallery", "box");

  const focusedScope = c.focused?.id ?? null;
  for (const cmd of Object.values(c.commands)) {
    if (!(cmd.enabled?.() ?? true)) continue;
    const scoped = !!cmd.scope;
    const mine = scoped && cmd.scope === focusedScope;
    const win = scoped && cmd.scope ? c.windows[cmd.scope] : undefined;
    if (scoped && !win) continue; // its window closed
    const isPipeline = cmd.id.startsWith("pipelines.run.");
    const section = mine ? c.appName(win!.app) : scoped ? "Other windows" : isPipeline ? "Pipelines" : cmd.section || "Actions";
    all.push({
      key: `cmd:${cmd.scope ?? ""}:${cmd.id}`,
      kind: isPipeline ? "pipeline" : "command",
      section,
      title: scoped && !mine ? `${c.appName(win!.app)}: ${cmd.title}` : cmd.title,
      words: cmd.keywords,
      icon: cmd.icon ?? "command",
      shortcut: cmd.shortcut,
      run: () => {
        if (scoped && !mine && cmd.scope) c.focusWindow(cmd.scope);
        Promise.resolve()
          .then(() => cmd.run())
          .catch(c.fail);
      },
    });
  }
  return all;
}

/** Orders sections: the focused window's first, then the fixed ones. */
export function sectionRank(section: string, focusedSection: string | null): number {
  if (focusedSection && section === focusedSection) return -1;
  const i = SECTION_ORDER.indexOf(section);
  return i < 0 ? 1 : i;
}

/** Filters and ranks `candidates` (+ recent files) for `query`. An empty query keeps registration order. */
export function searchEntries(query: string, candidates: readonly Candidate[], outputs: readonly OutputView[], focusedSection: string | null, files: { open: (o: OutputView) => void; reveal: (o: OutputView) => void }): Entry[] {
  const scored: Entry[] = [];
  for (const e of candidates) {
    const m = fuzzyScore(query, e.title);
    if (m) {
      scored.push({ ...e, ...m });
      continue;
    }
    if (!query) continue;
    // Commands match their keywords; tools match their tagline and keywords, by whole-word prefixes.
    const hits = [e.subtitle ? wordMatch(query, e.subtitle) : null, ...(e.words ?? []).map((w) => (e.kind === "tool" ? wordMatch(query, w) : fuzzyScore(query, w)?.score ?? null))].filter((v): v is number => v !== null);
    if (hits.length) scored.push({ ...e, score: Math.max(...hits) - (e.kind === "tool" ? 30 : 20), indices: [] });
  }
  const rank = (s: string) => sectionRank(s, focusedSection);
  if (query) scored.sort((a, b) => rank(a.section) - rank(b.section) || b.score - a.score);
  else scored.sort((a, b) => rank(a.section) - rank(b.section));

  const files_: Entry[] = [];
  for (const o of outputs) {
    const m = fuzzyScore(query, o.name);
    if (!m || (!query && files_.length >= 5)) continue;
    files_.push({
      key: `out:${o.id}`,
      kind: "output",
      section: "Recent outputs",
      title: o.name,
      icon: o.kind === "audio" ? "music" : o.kind === "video" ? "film" : "file",
      path: o.path,
      score: m.score,
      indices: m.indices,
      run: () => files.open(o),
      alt: () => files.reveal(o),
    });
  }
  files_.sort((a, b) => b.score - a.score);
  return scored.concat(files_.slice(0, 5)).slice(0, MAX_RESULTS);
}
