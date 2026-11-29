/**
 * The tool's one header row (name, save state, undo/redo, Studio mode, Export,
 * More). It goes through the shell's `ToolHeader` (its top bar), or into
 * Studio mode's hover strip. These are the shell's own controls: the header
 * belongs to the shell; the studio below it is Flipbook's.
 */
import { useEffect, useState } from "react";
import { Button, IconButton, MenuButton, type MenuItem } from "@/components";
import { Spacer } from "@/workspace";
import { flushNow, redo, renameFlipbook, undo } from "./actions";
import { useFlipbook } from "./store";
import styles from "./header.module.css";

export function statusText(s: "saved" | "saving" | "retrying"): string {
  return s === "saved" ? "Saved" : s === "saving" ? "Saving…" : "Not saved — retrying";
}

export interface HeaderContentProps {
  studio: boolean;
  onToggleStudio(): void;
  onBack(): void;
  onExport(): void;
  onPopOutStage(): void;
}

export function HeaderContent({ studio, onToggleStudio, onBack, onExport, onPopOutStage }: HeaderContentProps) {
  const name = useFlipbook((s) => s.name);
  const status = useFlipbook((s) => s.saveStatus);
  const canUndo = useFlipbook((s) => s.canUndo);
  const canRedo = useFlipbook((s) => s.canRedo);
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const more = (): MenuItem[] => [
    { id: "save", label: "Save now", icon: "save", onSelect: () => void flushNow().catch(() => undefined) },
    { id: "popout", label: "Stage in a window", icon: "picture-in-picture-2", onSelect: onPopOutStage },
    { id: "studio", label: studio ? "Leave Studio mode" : "Studio mode", icon: studio ? "shrink" : "maximize", onSelect: onToggleStudio },
  ];
  return (
    <>
      <IconButton size="sm" icon="arrow-left" label="All flipbooks" data-tip="Back to your flipbooks (saves first)" onClick={onBack} />
      <input
        className={styles.name}
        aria-label="Flipbook name"
        data-tip="Rename this flipbook"
        value={draft}
        maxLength={80}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void renameFlipbook(draft).catch(() => setDraft(name))}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          else if (e.key === "Escape") {
            setDraft(name);
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      <span className={status === "retrying" ? styles.bad : styles.status} role="status" aria-live="polite" data-testid="save-status">
        {statusText(status)}
      </span>
      <Spacer />
      <IconButton size="sm" icon="undo-2" label="Undo" kbd="Mod+Z" disabled={!canUndo} onClick={() => void undo()} />
      <IconButton size="sm" icon="redo-2" label="Redo" kbd="Mod+Y" disabled={!canRedo} onClick={() => void redo()} />
      <IconButton size="sm" icon={studio ? "shrink" : "maximize"} label={studio ? "Leave Studio mode" : "Studio mode"} kbd="F" pressed={studio} onClick={onToggleStudio} />
      <Button size="sm" variant="primary" icon="download" kbd="Mod+E" data-tip="Export a video, GIF, PNG frames, sprite sheet or flipbook file" onClick={onExport}>
        Export
      </Button>
      <MenuButton label="More" icon="ellipsis" size="sm" items={more} />
    </>
  );
}
