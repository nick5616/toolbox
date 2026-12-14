import { useContext, useEffect, useRef } from "react";
import { create } from "zustand";
import { AppWindowContext, getKeyTarget } from "@/desktop/window/context";
import type { Combo } from "./shortcuts";

/** A command shown in the Cmd-K palette. */
export interface Command {
  /** Stable unique id, e.g. "nav.settings" or "downloader.focus-input". */
  id: string;
  title: string;
  /** Palette group heading, e.g. "Navigate" or "Actions". */
  section: string;
  keywords?: string[];
  /** Display-only shortcut hint; binding is done separately with useShortcut. */
  shortcut?: Combo;
  /** lucide icon name (see components/Icon). */
  icon?: string;
  /** Hidden from the palette when this returns false. */
  enabled?: () => boolean;
  run: () => void | Promise<void>;
  /**
   * The desktop window that registered it (Phase 28 §11.6), set by
   * `useCommands` inside a window; absent = global. The palette lists the
   * focused window's commands first and focuses the window before running
   * another window's command.
   */
  scope?: string;
}

/** The registry key of a command: its id, prefixed by its window scope. */
export function commandKey(id: string, scope?: string | null): string {
  return scope ? `${scope}\u0000${id}` : id;
}

interface CommandRegistry {
  commands: Record<string, Command>;
  add: (cmds: Command[]) => void;
  /** Removes by registry key (`commandKey`). */
  removeIds: (ids: string[]) => void;
}

export const useCommandRegistry = create<CommandRegistry>((set) => ({
  commands: {},
  add: (cmds) =>
    set((s) => {
      const next = { ...s.commands };
      for (const c of cmds) next[commandKey(c.id, c.scope)] = c;
      return { commands: next };
    }),
  removeIds: (ids) =>
    set((s) => {
      const next = { ...s.commands };
      for (const id of ids) delete next[id];
      return { commands: next };
    }),
}));

/** Registers commands imperatively. Returns an unregister function. */
export function registerCommands(cmds: Command[]): () => void {
  useCommandRegistry.getState().add(cmds);
  return () => useCommandRegistry.getState().removeIds(cmds.map((c) => commandKey(c.id, c.scope)));
}

/**
 * Registers commands while the calling component is mounted. `run` handlers
 * always see the latest closure; the command list is re-registered when the
 * ids, titles or `deps` change.
 */
export function useCommands(cmds: Command[], deps: readonly unknown[] = []): void {
  const latest = useRef(cmds);
  latest.current = cmds;
  const scope = useContext(AppWindowContext)?.id || undefined;
  const signature = cmds.map((c) => `${c.id}\u0000${c.title}`).join("\u0001");

  useEffect(() => {
    const stable = latest.current.map((c) => ({
      ...c,
      ...(scope ? { scope } : {}),
      run: () => latest.current.find((x) => x.id === c.id)?.run(),
      enabled: c.enabled ? () => latest.current.find((x) => x.id === c.id)?.enabled?.() ?? true : undefined,
    }));
    return registerCommands(stable);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, scope, ...deps]);
}

/**
 * The command with this id the user means right now: the focused desktop
 * window's own (scoped) one, else the global one.
 */
export function currentCommand(id: string): Command | undefined {
  const all = useCommandRegistry.getState().commands;
  const target = getKeyTarget();
  return (target ? all[commandKey(id, target)] : undefined) ?? all[id];
}

/** All currently enabled commands. */
export function enabledCommands(): Command[] {
  return Object.values(useCommandRegistry.getState().commands).filter((c) => c.enabled?.() ?? true);
}
