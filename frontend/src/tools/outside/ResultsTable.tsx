import { useMemo, useState, type CSSProperties, type KeyboardEvent } from "react";
import { Button, Icon, IconButton, cx, splitPath, toast } from "@/components";
import { LibraryService } from "@/lib/api";
import { copyText } from "@/lib/copy";
import { displayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { revealLabel } from "@/lib/platform";
import { saveTextAs } from "@/lib/saveText";
import { toCsv, type ResultColumn as KitColumn } from "@/tools/_kit";
import { useResultBehaviour } from "@/tools/_kit/ResultRow";
import { cellText, nextSort, sortRows, type ResultCell, type ResultColumn, type ResultRowData, type ResultTableData, type SortState } from "./result";
import styles from "./ResultsTable.module.css";

/** Row height in px (≈ 32, SPEC §5.4); the body shows at most VIEW_ROWS rows and scrolls. */
export const ROW_H = 32;
export const VIEW_ROWS = 10;
const OVERSCAN = 6;

export interface KnownFile {
  id: string;
  missing: boolean;
}

function FileCell({ path, file }: { path: string; file: KnownFile | undefined }) {
  const behaviour = useResultBehaviour({ path, outputId: file?.id || undefined, missing: file?.missing });
  const name = splitPath(path)[1] || path;
  return (
    <span {...behaviour} className={cx(styles.file, file?.missing && styles.missing)} data-tip={`${displayPath(path)} · double-click to open, drag it into another tool`}>
      <Icon name="file" size={12} className={styles.fileIcon} />
      <span className={styles.fileName}>{name}</span>
      <IconButton
        size="sm"
        icon="folder-open"
        label={`${revealLabel}: ${name}`}
        className={styles.reveal}
        data-tip={file?.id ? "Show this file in its folder" : "Show the folder that holds this file"}
        disabled={file?.missing}
        onClick={() => {
          const p = file?.id ? LibraryService.Reveal(file.id) : LibraryService.RevealPath(path);
          p.catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
        }}
      />
    </span>
  );
}

function Cell({ column, value, files }: { column: ResultColumn; value: ResultCell | undefined; files: ReadonlyMap<string, KnownFile> }) {
  const text = cellText(value);
  if (column.type === "file" && text !== "") return <FileCell path={text} file={files.get(text)} />;
  return (
    <span className={cx(styles.text, column.type === "number" && styles.num)} data-tip={text.length > 24 ? text : undefined}>
      {text}
    </span>
  );
}

export interface ResultsTableProps {
  table: ResultTableData;
  /** The job's registered outputs by path (gives file cells their Library id). */
  files: ReadonlyMap<string, KnownFile>;
  /** Names the table for assistive tech and the CSV file. */
  label: string;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "results";
}

/**
 * The result table of an outside tool (SPEC §5.4): sortable columns (click a
 * header), numbers right-aligned, ≈ 32 px rows, windowed so a 5,000-row table
 * renders only what is on screen, file cells that open, drag and reveal, and
 * Copy CSV / Save CSV… so the data can be kept.
 */
export function ResultsTable({ table, files, label }: ResultsTableProps) {
  const [sort, setSort] = useState<SortState | null>(null);
  const [top, setTop] = useState(0);
  const rows = useMemo(() => sortRows(table.rows, table.columns, sort), [table, sort]);
  const columns = table.columns;

  const csv = () => {
    const cols: KitColumn<ResultRowData>[] = columns.map((c) => ({ key: c.id, header: c.label, render: (r) => cellText(r[c.id]), text: (r) => cellText(r[c.id]) }));
    return toCsv(rows, cols);
  };

  const gridStyle: CSSProperties = {
    gridTemplateColumns: columns.map((c) => (c.type === "file" ? "minmax(180px, 2fr)" : c.type === "number" ? "minmax(72px, 0.6fr)" : "minmax(96px, 1fr)")).join(" "),
    minWidth: `${columns.length * 96}px`,
  };

  const viewH = Math.min(rows.length, VIEW_ROWS) * ROW_H;
  const first = Math.max(0, Math.floor(top / ROW_H) - OVERSCAN);
  const last = Math.min(rows.length, Math.ceil((top + viewH) / ROW_H) + OVERSCAN);
  const visible = rows.slice(first, last);

  const onHeaderKey = (e: KeyboardEvent<HTMLElement>, id: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSort((s) => nextSort(s, id));
    }
  };

  return (
    <div className={styles.root}>
      <div className={styles.bar}>
        <span className={styles.count} data-tip="Number of rows in the table">
          {rows.length.toLocaleString()} {rows.length === 1 ? "row" : "rows"}
        </span>
        <span className={styles.barActions}>
          <Button size="sm" variant="secondary" icon="copy" data-tip="Copy the whole table as CSV, ready to paste into a spreadsheet" onClick={() => void copyText(csv(), { what: "table as CSV" })}>
            Copy CSV
          </Button>
          <Button size="sm" variant="secondary" icon="download" data-tip="Save the whole table as a CSV file" onClick={() => void saveTextAs(csv(), `${slug(label)}.csv`)}>
            Save CSV…
          </Button>
        </span>
      </div>
      <div className={styles.scrollX}>
        <div role="table" aria-label={label} aria-rowcount={rows.length + 1} className={styles.table} style={{ minWidth: gridStyle.minWidth }}>
          <div role="row" className={styles.head} style={gridStyle}>
            {columns.map((c) => {
              const active = sort?.column === c.id ? sort : null;
              return (
                <span
                  key={c.id}
                  role="columnheader"
                  tabIndex={0}
                  aria-sort={active ? (active.dir === "asc" ? "ascending" : "descending") : "none"}
                  className={cx(styles.th, c.type === "number" && styles.num)}
                  data-tip={`Sort by ${c.label}`}
                  onClick={() => setSort((s) => nextSort(s, c.id))}
                  onKeyDown={(e) => onHeaderKey(e, c.id)}
                >
                  {c.label}
                  {active && <Icon name={active.dir === "asc" ? "arrow-up" : "arrow-down"} size={10} />}
                </span>
              );
            })}
          </div>
          <div className={styles.body} style={{ height: viewH }} onScroll={(e) => setTop(e.currentTarget.scrollTop)} data-testid="outside-table-body">
            <div style={{ height: rows.length * ROW_H, position: "relative" }}>
              <div style={{ position: "absolute", top: first * ROW_H, left: 0, right: 0 }}>
                {visible.map((r, i) => (
                  <div key={first + i} role="row" aria-rowindex={first + i + 2} className={styles.row} style={{ ...gridStyle, height: ROW_H }}>
                    {columns.map((c) => (
                      <span key={c.id} role="cell" className={cx(styles.td, c.type === "number" && styles.num)}>
                        <Cell column={c} value={r[c.id]} files={files} />
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
