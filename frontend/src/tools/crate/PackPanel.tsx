import { FromLibraryButton } from "@/blocks/library-picker";
import { Button, DropZone, Field, Icon, IconButton, SegmentedControl, TextField } from "@/components";
import { CratePackFormat, type FileInfo } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { formatBytes } from "@/lib/format";
import { PACK_FORMAT_CHOICES } from "./options";
import styles from "./CrateView.module.css";

export interface PackPanelProps {
  files: readonly FileInfo[];
  format: CratePackFormat;
  name: string;
  busy: boolean;
  onFormat: (f: CratePackFormat) => void;
  onName: (n: string) => void;
  onRemove: (path: string) => void;
  onClear: () => void;
  onAddFiles: () => void;
  onAddFolder: () => void;
  onAddFromLibrary: (paths: string[]) => void;
  onPack: () => void;
}

/** "Name" placeholder: what the archive would be called with no name typed. */
export function defaultPackName(files: readonly FileInfo[]): string {
  const first = files[0];
  if (!first) return "";
  const base = first.name.replace(/\.[^.]+$/, "");
  return base === "" ? first.name : base;
}

export function PackPanel({ files, format, name, busy, onFormat, onName, onRemove, onClear, onAddFiles, onAddFolder, onAddFromLibrary, onPack }: PackPanelProps) {
  const total = files.reduce((n, f) => n + (f.isDir ? 0 : f.sizeBytes), 0);
  const ext = format === CratePackFormat.PackTarGz ? ".tar.gz" : ".zip";
  const why = files.length === 0 ? "Add something to pack first" : "";
  return (
    <div className={styles.pack}>
      <div className={styles.packBar}>
        <Button size="sm" variant="secondary" icon="plus" onClick={onAddFiles}>
          Add files…
        </Button>
        <Button size="sm" variant="secondary" icon="folder-plus" onClick={onAddFolder}>
          Add a folder…
        </Button>
        <FromLibraryButton multiple onPick={onAddFromLibrary} collapsible />
        <span className={styles.grow} />
        {files.length > 0 && (
          <Button size="sm" variant="ghost" onClick={onClear}>
            Clear
          </Button>
        )}
      </div>
      {files.length === 0 ? (
        <DropZone id="crate-pack-drop" tool="crate" label="Drop files and folders to pack" hint="They are zipped or tarred into a new archive. Your originals are never touched." />
      ) : (
        <ul className={styles.packList} aria-label="Files to pack">
          {files.map((f) => (
            <li key={f.path} className={styles.packRow}>
              <Icon name={f.isDir ? "folder" : "file"} size={14} className={styles.packIcon} />
              <span className={styles.packName} data-tip={displayPath(f.path)}>
                {f.name}
              </span>
              <span className={styles.packSize}>{f.isDir ? "folder" : formatBytes(f.sizeBytes)}</span>
              <IconButton size="sm" icon="x" label={`Remove ${f.name}`} onClick={() => onRemove(f.path)} />
            </li>
          ))}
        </ul>
      )}
      <div className={styles.packOptions}>
        <Field label="Format">
          <SegmentedControl aria-label="Format" value={format} options={PACK_FORMAT_CHOICES.map((c) => ({ value: c.value, label: c.label }))} onChange={onFormat} />
        </Field>
        <Field label="Name" hint={`Saved in your library's Unpacked folder as ${(name.trim() || defaultPackName(files) || "archive") + ext}.`}>
          {(c) => <TextField id={c.id} aria-describedby={c["aria-describedby"]} value={name} placeholder={defaultPackName(files) || "archive"} onChange={(e) => onName(e.target.value)} />}
        </Field>
        <div className={styles.packGo}>
          <span className={styles.note}>{files.length > 0 ? `${files.length} ${files.length === 1 ? "item" : "items"}${total > 0 ? ` · ${formatBytes(total)}` : ""}` : ""}</span>
          <Button variant="primary" icon="archive" loading={busy} disabled={files.length === 0} data-tip={why || undefined} onClick={onPack}>
            {files.length > 0 ? `Pack ${files.length} ${files.length === 1 ? "item" : "items"}` : "Pack"}
          </Button>
        </div>
      </div>
    </div>
  );
}
