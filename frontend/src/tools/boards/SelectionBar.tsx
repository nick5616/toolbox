import { useEffect, useState } from "react";
import { Button, IconButton, MenuButton, TextField } from "@/components";
import { LibraryService, type BoardArrow } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { FileActions } from "../_kit";
import { copyColour } from "./Tiles";
import { FILLS, MODULE_ID, tileLabel, type AlignMode, type Tile } from "./model";
import styles from "./boards.module.css";

/** The Library output id of a file, when it is registered (so Open works). */
function useOutputId(path: string): string | undefined {
  const [id, setId] = useState<string | undefined>(undefined);
  useEffect(() => {
    setId(undefined);
    if (!path) return;
    let off = false;
    LibraryService.Detail(path)
      .then((d) => !off && setId(d.output?.id || undefined))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, [path]);
  return id;
}

export interface SelectionBarProps {
  tiles: readonly Tile[];
  arrow: BoardArrow | null;
  /** Archiving a link is running for this tile. */
  archiving: ReadonlySet<string>;
  notebook: boolean;
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: "x" | "y") => void;
  onMatch: (which: "w" | "h" | "both") => void;
  onGroup: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onFront: () => void;
  onBack: () => void;
  onConnect: () => void;
  onPatch: (id: string, patch: Partial<Tile>, key?: string) => void;
  onArrowLabel: (id: string, label: string) => void;
  onDeleteArrow: (id: string) => void;
  onPalette: (tile: Tile) => void;
  onOpenLink: (url: string) => void;
  onArchive: (tile: Tile) => void;
  onReveal: (path: string) => void;
  onOpenNote: (path: string) => void;
  onEditTitle: (tile: Tile) => void;
}

/** One line under the canvas: what is selected and what can be done with it. Never wraps. */
export function SelectionBar(p: SelectionBarProps) {
  const { tiles, arrow } = p;
  const single = tiles.length === 1 ? tiles[0] : undefined;
  const filePath = single && (single.kind === "image" || single.kind === "video" || single.kind === "audio" || single.kind === "note") ? single.path : "";
  const outputId = useOutputId(filePath);
  const several = tiles.length > 1;

  if (arrow) {
    return (
      <div className={styles.bar} role="toolbar" aria-label="Arrow">
        <span className={styles.barLabel}>Arrow</span>
        <TextField size="sm" aria-label="Arrow label" data-tip="A short word on the arrow, like “then” or “inspired by”" wrapperClassName={styles.barField} value={arrow.label} maxLength={200} placeholder="Label" onChange={(e) => p.onArrowLabel(arrow.id, e.target.value)} />
        <span className={styles.barSpacer} />
        <IconButton size="sm" icon="trash-2" label="Delete arrow" data-tip="Remove this arrow (the tiles stay)" onClick={() => p.onDeleteArrow(arrow.id)} />
      </div>
    );
  }
  if (tiles.length === 0) return null;

  return (
    <div className={styles.bar} role="toolbar" aria-label="Selection">
      <span className={styles.barLabel} data-tip={single ? (filePath ? displayPath(filePath) : tileLabel(single)) : `${tiles.length} tiles selected`}>
        {single ? tileLabel(single) : `${tiles.length} selected`}
      </span>

      {single?.kind === "link" ? (
        <>
          <Button size="sm" variant="ghost" icon="external-link" collapsible data-tip="Open this page in your browser" onClick={() => p.onOpenLink(single.url)}>
            Open page
          </Button>
          <Button size="sm" variant="ghost" icon="pencil" collapsible data-tip="Give the link a title" onClick={() => p.onEditTitle(single)}>
            Title
          </Button>
          {single.preview ? (
            <Button size="sm" variant="ghost" icon="archive" collapsible data-tip="Show the archived copy of this page in its folder" onClick={() => p.onReveal(single.preview)}>
              Archived copy
            </Button>
          ) : (
            <Button size="sm" variant="ghost" icon="archive" collapsible disabled={p.archiving.has(single.id)} data-tip="Save a copy of the page with the Web Archiver, so it stays readable if the site changes" onClick={() => p.onArchive(single)}>
              {p.archiving.has(single.id) ? "Archiving…" : "Archive page"}
            </Button>
          )}
        </>
      ) : null}
      {single?.kind === "image" ? (
        <Button size="sm" variant="ghost" icon="palette" collapsible data-tip="Pull this picture's main colours into a swatch beside it" onClick={() => p.onPalette(single)}>
          Colours
        </Button>
      ) : null}
      {single?.kind === "note" && p.notebook ? (
        <Button size="sm" variant="ghost" icon="file-text" collapsible data-tip="Open this note in Notebook" onClick={() => p.onOpenNote(single.path)}>
          Open note
        </Button>
      ) : null}
      {single?.kind === "swatch" ? (
        <span className={styles.fills} role="group" aria-label="Copy a colour">
          {single.colors.map((c, i) => (
            <button key={`${c}${i}`} type="button" className={styles.fill} style={{ background: c }} aria-label={`Copy ${c}`} data-tip={`${c}: copy it`} onClick={() => copyColour(c)} />
          ))}
        </span>
      ) : null}
      {single && (single.kind === "text" || single.kind === "group") ? (
        <span className={styles.fills} role="group" aria-label="Tint">
          {FILLS.map((f) => (
            <button
              key={f || "none"}
              type="button"
              className={styles.fill}
              style={f ? { background: f } : undefined}
              data-none={f === "" || undefined}
              data-on={single.fill === f || undefined}
              aria-label={f ? `Tint ${f}` : "No tint"}
              aria-pressed={single.fill === f}
              data-tip={f ? "Tint this tile" : "No tint"}
              onClick={() => p.onPatch(single.id, { fill: f })}
            />
          ))}
        </span>
      ) : null}
      {single && filePath ? <FileActions path={filePath} outputId={outputId} moduleId={MODULE_ID} /> : null}

      {several ? (
        <MenuButton
          size="sm"
          variant="ghost"
          label="Align"
          icon="align-start-vertical"
          collapsible
          data-tip="Line the selected tiles up, space them evenly or make them the same size"
          items={() => [
            { id: "l", label: "Align left", icon: "align-start-vertical", onSelect: () => p.onAlign("left") },
            { id: "c", label: "Align centres", icon: "align-center-vertical", onSelect: () => p.onAlign("center") },
            { id: "r", label: "Align right", icon: "align-end-vertical", onSelect: () => p.onAlign("right") },
            { id: "t", label: "Align tops", icon: "align-start-horizontal", onSelect: () => p.onAlign("top") },
            { id: "m", label: "Align middles", icon: "align-center-horizontal", onSelect: () => p.onAlign("middle") },
            { id: "b", label: "Align bottoms", icon: "align-end-horizontal", onSelect: () => p.onAlign("bottom") },
            { id: "dx", label: "Space evenly across", icon: "align-horizontal-distribute-center", disabled: tiles.length < 3, tip: "Needs three or more tiles", onSelect: () => p.onDistribute("x") },
            { id: "dy", label: "Space evenly down", icon: "align-vertical-distribute-center", disabled: tiles.length < 3, tip: "Needs three or more tiles", onSelect: () => p.onDistribute("y") },
            { id: "sw", label: "Same width as the first", onSelect: () => p.onMatch("w") },
            { id: "sh", label: "Same height as the first", onSelect: () => p.onMatch("h") },
            { id: "sb", label: "Same size as the first", onSelect: () => p.onMatch("both") },
          ]}
        />
      ) : null}
      <span className={styles.barSpacer} />
      {single && single.kind !== "group" ? (
        <IconButton size="sm" icon="arrow-right" label="Draw an arrow" data-tip="Draw an arrow from this tile to another (A)" onClick={p.onConnect} />
      ) : null}
      <IconButton size="sm" icon="frame" label="Group" data-tip="Put a titled frame around the selected tiles (Ctrl+G)" onClick={p.onGroup} />
      <IconButton size="sm" icon="bring-to-front" label="Bring to front" data-tip="Draw the selected tiles above the others" onClick={p.onFront} />
      <IconButton size="sm" icon="send-to-back" label="Send to back" data-tip="Draw the selected tiles below the others" onClick={p.onBack} />
      <IconButton size="sm" icon="copy" label="Duplicate" data-tip="Copy the selected tiles (Ctrl+D)" onClick={p.onDuplicate} />
      <IconButton size="sm" icon="trash-2" label="Remove from board" data-tip="Take the selected tiles off the board; files and notes are not touched (Delete)" onClick={p.onDelete} />
    </div>
  );
}
