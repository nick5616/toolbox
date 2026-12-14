/**
 * The window contract's enforcement (Phase 28 §10, §11.2).
 *
 * 1. Keys reach only the focused window: no raw `addEventListener("keydown"|"keyup")`
 *    outside lib/, desktop/, shell/, the tooltip layer and setup. Use
 *    `useWindowKey` / `useShortcut` (lib/shortcuts) or `windowFocusChecker`.
 *    PENDING lists the files W4a/W4b still have to move; it must end empty.
 * 2. The desktop's window shortcuts are not bound by any tool.
 */
import { describe, expect, it } from "vitest";
import { DESKTOP_SHORTCUTS } from "./shortcuts";

const files = import.meta.glob("../**/*.{ts,tsx}", { eager: true, query: "?raw", import: "default" }) as Record<string, string>;

const ALLOWED = [/^lib\//, /^desktop\//, /^shell\//, /^components\/TooltipLayer\.tsx$/, /^views\/setup\//];

/** Files W4a/W4b move to `useWindowKey` (§20); remove each entry as it is done. */
const PENDING = new Set<string>([
  "blocks/sources/sourceDrag.ts",
  "blocks/visuals/designer/useShowHistory.ts",
  "components/ClickIn.tsx",
  "components/media/MediaPlayer.tsx",
  "editor/EditorShell.tsx",
  "editor/overlays/EyedropperLayer.tsx",
  "editor/timeline/ContextMenu.tsx",
  "tools/edit-studio/beatsync/CutButton.tsx",
  "tools/edit-studio/lanes/LaneSettingsPopover.tsx",
  "tools/eraser/ObjectEraserView.tsx",
  "tools/flipbook/Desk.tsx",
  "tools/flipbook/keys.ts",
  "tools/flipbook/panels/ExportSheet.tsx",
  "tools/flipbook/shoot/ShootMode.tsx",
  "tools/flipbook/ui/Popover.tsx",
  "tools/glam/GlamView.tsx",
  "tools/glam/ui/Rail.tsx",
  "tools/grade/Preview.tsx",
  "tools/paint/canvasInput.ts",
  "tools/paint/ui/Dialog.tsx",
  "tools/paint/ui/Popover.tsx",
  "tools/picks/Inspector.tsx",
  "tools/picks/Peek.tsx",
  "tools/picks/PicksView.tsx",
  "tools/picks/ThisOrThis.tsx",
  "tools/picks/rounds/Report.tsx",
  "tools/picks/rounds/RestOfSet.tsx",
  "tools/picks/rounds/SetList.tsx",
  "tools/picks/useMoveDrag.ts",
  "tools/picks/wall/Wall.tsx",
  "tools/pipelines/PipelineEditor.tsx",
  "tools/trimmer/TrimmerView.tsx",
  "tools/vault/UnlockedPanel.tsx",
]);

const RAW_KEYS = /addEventListener\(\s*["'](keydown|keyup)["']/;

/** Glob keys are relative to this folder ("../tools/x.ts", "./store.ts"): make them src-relative. */
function srcPath(k: string): string {
  if (k.startsWith("./")) return `desktop/${k.slice(2)}`;
  return k.replace(/^\.\.\//, "");
}

describe("window contract", () => {
  it("routes keys through the window (no raw key listeners in tools)", () => {
    const bad: string[] = [];
    for (const [k, src] of Object.entries(files)) {
      const p = srcPath(k);
      if (/\.test\.tsx?$/.test(p) || ALLOWED.some((r) => r.test(p)) || PENDING.has(p)) continue;
      if (RAW_KEYS.test(src)) bad.push(p);
    }
    expect(bad).toEqual([]);
  });

  it("keeps the pending list honest (entries that no longer need it are removed)", () => {
    const stale = [...PENDING].filter((p) => {
      const src = files[p.startsWith("desktop/") ? `./${p.slice(8)}` : `../${p}`];
      return src === undefined || !RAW_KEYS.test(src);
    });
    expect(stale).toEqual([]);
  });

  it("never binds a desktop window shortcut inside a tool", () => {
    const bad: string[] = [];
    for (const [k, src] of Object.entries(files)) {
      const p = srcPath(k);
      if (/\.test\.tsx?$/.test(p) || /^(desktop|shell|lib)\//.test(p)) continue;
      for (const combo of DESKTOP_SHORTCUTS) if (src.includes(`"${combo}"`)) bad.push(`${p}: ${combo}`);
    }
    expect(bad).toEqual([]);
  });
});
