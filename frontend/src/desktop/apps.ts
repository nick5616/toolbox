/**
 * Apps: what can open in a desktop window, their sizes and families
 * (Phase 28, SPEC §3, §4.3). W1 may tune the size table after checking each
 * tool at its minimum.
 */
import { familyRoot } from "@/state/windows";
import { useModules, type ModuleView } from "@/state/modules";
import type { AppId, WindowId } from "./types";

/** Apps that aren't modules. */
export const LIBRARY_APP = "library";
export const SETTINGS_APP = "settings";
export const SHELL_APPS: readonly AppId[] = [LIBRARY_APP, SETTINGS_APP];

export interface AppSize {
  /** Default content size (excluding the title bar). */
  w: number;
  h: number;
  /** Minimum content size. */
  minW: number;
  minH: number;
}

export const DEFAULT_SIZE: AppSize = { w: 1180, h: 760, minW: 900, minH: 540 };
const SMALL: AppSize = { w: 720, h: 560, minW: 480, minH: 360 };

const SIZES: Record<AppId, AppSize> = {
  clipboard: SMALL,
  "dev-utils": SMALL,
  "llm-chat": SMALL,
  tts: SMALL,
  "bpm-key": SMALL,
  compress: SMALL,
  exif: SMALL,
  inbox: SMALL,
  recall: SMALL,
  settings: { w: 980, h: 720, minW: 720, minH: 480 },
  library: { w: 1280, h: 820, minW: 900, minH: 540 },
};

export function appSize(app: AppId): AppSize {
  return SIZES[app] ?? DEFAULT_SIZE;
}

/** Heavy apps (GL, big previews) count 2 toward the awake limit (SPEC §4.7). */
export const HEAVY_APPS: ReadonlySet<AppId> = new Set([
  "paint",
  "flipbook",
  "glam",
  "grade",
  "selective-color",
  "video-studio",
  "edit-studio",
  "visualizer",
  "photo-composer",
  "lyric-video",
  "atlas",
  "boards",
  "horizon",
  "overprint",
  "jam",
  "cabinet",
]);

/** The window an app opens in: its shared-store family's root, else itself. */
export function windowIdOf(app: AppId): WindowId {
  return familyRoot(app);
}

export interface AppMeta {
  id: AppId;
  name: string;
  icon: string;
  tagline: string;
}

const SHELL_META: Record<AppId, AppMeta> = {
  library: { id: LIBRARY_APP, name: "Library", icon: "history", tagline: "Every file your tools have made" },
  settings: { id: SETTINGS_APP, name: "Settings", icon: "settings", tagline: "Library folder, packs, shortcuts, appearance" },
};

/** Name, icon and tagline of an app (a module or a shell app); null for unknown ids. */
export function appMeta(app: AppId, byId: Record<string, ModuleView> = useModules.getState().byId): AppMeta | null {
  const shell = SHELL_META[app];
  if (shell) return shell;
  const m = byId[app];
  if (!m) return null;
  return { id: m.id, name: m.name, icon: m.icon || "box", tagline: m.tagline || m.description || "" };
}

/** Whether `app` can open in a window: a shell app or a known module that isn't hidden. */
export function isApp(app: AppId, byId: Record<string, ModuleView> = useModules.getState().byId): boolean {
  if (SHELL_META[app]) return true;
  const m = byId[app];
  return !!m && !m.hidden;
}
