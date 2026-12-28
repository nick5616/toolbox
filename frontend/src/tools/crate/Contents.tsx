import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Badge, Icon, cx } from "@/components";
import { formatBytes } from "@/lib/format";
import { useElementSize } from "@/lib/useElementSize";
import type { Row, TreeNode } from "./tree";
import styles from "./Contents.module.css";

export const ROW_H = 32;
/** Lists longer than this draw only the rows in view. */
export const WINDOW_AFTER = 300;
const OVERSCAN = 12;

const SKIP_TIPS: Record<string, string> = {
  link: "A link: Crate never unpacks links, so it can't point anywhere it shouldn't",
  special: "A device or pipe: Crate never unpacks these",
  "unsafe path": "Its path leads outside the folder it would be unpacked into, so it is never unpacked",
};

export const PROGRAM_TIP = "A program runs code when it is opened. Crate unpacks programs but never opens them: unpack it first.";

const dateFmt = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
export const formatModified = (ms: number): string => (ms > 0 ? dateFmt.format(new Date(ms)) : "");

export interface ContentsProps {
  rows: readonly Row[];
  selected: ReadonlySet<string>;
  expanded: ReadonlySet<string>;
  /** The row the keyboard is on (and the Shift-click anchor). */
  cursor: string | null;
  /** True when a filter is on: folders can't be closed then. */
  filtering: boolean;
  onToggle: (path: string) => void;
  onClickRow: (path: string, mods: { shift: boolean; ctrl: boolean }) => void;
  onOpenRow: (node: TreeNode) => void;
  /** An arrow key moved the cursor (Shift extends the selection). */
  onMove: (path: string, shift: boolean) => void;
  empty?: string;
}

export function Contents({ rows, selected, expanded, cursor, filtering, onToggle, onClickRow, onOpenRow, onMove, empty = "Nothing in here" }: ContentsProps) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const { height } = useElementSize(el);
  const windowed = rows.length > WINDOW_AFTER;
  const viewH = height || 600;
  const first = windowed ? Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN) : 0;
  const last = windowed ? Math.min(rows.length, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN) : rows.length;
  const index = useRef(new Map<string, number>());
  index.current = new Map(rows.map((r, i) => [r.node.path, i]));

  // Keep the keyboard's row in view.
  useEffect(() => {
    if (!el || cursor === null) return;
    const i = index.current.get(cursor);
    if (i === undefined) return;
    const top = i * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight && el.clientHeight > 0) el.scrollTop = top + ROW_H - el.clientHeight;
  }, [el, cursor]);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (rows.length === 0) return;
    const cur = cursor !== null ? (index.current.get(cursor) ?? -1) : -1;
    const at = (i: number): TreeNode | undefined => rows[Math.max(0, Math.min(rows.length - 1, i))]?.node;
    const node = cur >= 0 ? rows[cur]?.node : undefined;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        const next = at(cur < 0 ? 0 : cur + (e.key === "ArrowDown" ? 1 : -1));
        if (next) onMove(next.path, e.shiftKey);
        break;
      }
      case "Home":
      case "End": {
        e.preventDefault();
        const next = at(e.key === "Home" ? 0 : rows.length - 1);
        if (next) onMove(next.path, e.shiftKey);
        break;
      }
      case "ArrowRight":
        if (node?.dir && !filtering && !expanded.has(node.path)) {
          e.preventDefault();
          onToggle(node.path);
        }
        break;
      case "ArrowLeft":
        if (node?.dir && !filtering && expanded.has(node.path)) {
          e.preventDefault();
          onToggle(node.path);
        }
        break;
      case "Enter":
        if (node) {
          e.preventDefault();
          onOpenRow(node);
        }
        break;
      case " ":
        if (node) {
          e.preventDefault();
          onClickRow(node.path, { shift: false, ctrl: true });
        }
        break;
    }
  };

  const shown = rows.slice(first, last);
  return (
    <div className={styles.wrap}>
      <div className={styles.head} aria-hidden="true">
        <span className={styles.nameCol}>Name</span>
        <span className={cx(styles.num, styles.size)}>Size</span>
        <span className={cx(styles.num, styles.packed)}>Packed</span>
        <span className={cx(styles.date)}>Modified</span>
      </div>
      <div
        ref={setEl}
        className={styles.list}
        role="tree"
        aria-label="Archive contents"
        aria-multiselectable="true"
        tabIndex={0}
        onKeyDown={onKeyDown}
        onScroll={windowed ? (e) => setScrollTop(e.currentTarget.scrollTop) : undefined}
      >
        {rows.length === 0 ? (
          <p className={styles.empty}>{empty}</p>
        ) : (
          <div className={styles.inner} style={windowed ? { height: rows.length * ROW_H } : undefined}>
            {shown.map((r, i) => (
              <RowView
                key={r.node.path}
                row={r}
                selected={selected.has(r.node.path)}
                open={r.node.dir && (filtering || expanded.has(r.node.path))}
                cursor={cursor === r.node.path}
                top={windowed ? (first + i) * ROW_H : undefined}
                filtering={filtering}
                onToggle={onToggle}
                onClickRow={onClickRow}
                onOpenRow={onOpenRow}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

interface RowViewProps {
  row: Row;
  selected: boolean;
  open: boolean;
  cursor: boolean;
  top: number | undefined;
  filtering: boolean;
  onToggle: (path: string) => void;
  onClickRow: ContentsProps["onClickRow"];
  onOpenRow: ContentsProps["onOpenRow"];
}

function RowView({ row, selected, open, cursor, top, filtering, onToggle, onClickRow, onOpenRow }: RowViewProps) {
  const { node, depth } = row;
  const click = (e: MouseEvent) => onClickRow(node.path, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
  const icon = node.dir ? (open ? "folder-open" : "folder") : "file";
  return (
    <div
      role="treeitem"
      aria-level={depth + 1}
      aria-selected={selected}
      aria-expanded={node.dir ? open : undefined}
      aria-label={node.name}
      data-path={node.path}
      data-skipped={node.skip ? "" : undefined}
      className={cx(styles.row, selected && styles.selected, cursor && styles.cursor, node.skip && styles.skipped)}
      style={top === undefined ? undefined : { position: "absolute", top, left: 0, right: 0 }}
      onClick={click}
      onDoubleClick={() => onOpenRow(node)}
    >
      <span className={styles.nameCol} style={{ paddingLeft: depth * 16 }} data-tip={node.path}>
        {node.dir && !filtering ? (
          <button
            type="button"
            tabIndex={-1}
            className={styles.chevron}
            aria-label={open ? `Close ${node.name}` : `Open ${node.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onToggle(node.path);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
          >
            <Icon name={open ? "chevron-down" : "chevron-right"} size={14} />
          </button>
        ) : (
          <span className={styles.chevron} />
        )}
        <Icon name={icon} size={14} className={styles.icon} />
        <span className={styles.name}>{node.name}</span>
        {node.encrypted && !node.dir && (
          <span className={styles.lock} data-tip="Password-protected: needs the archive's password">
            <Icon name="lock" size={12} title="Password-protected" />
          </span>
        )}
        {node.program && (
          <Badge tone="warn" tip={PROGRAM_TIP}>
            Program
          </Badge>
        )}
        {node.skip && (
          <Badge tone="danger" tip={SKIP_TIPS[node.skip] ?? `Never unpacked: ${node.skip}`}>
            Skipped
          </Badge>
        )}
      </span>
      <span className={cx(styles.num, styles.size)}>{node.dir && node.size === 0 ? "" : formatBytes(node.size)}</span>
      <span className={cx(styles.num, styles.packed)}>{node.packed >= 0 && !(node.dir && node.packed === 0) ? formatBytes(node.packed) : ""}</span>
      <span className={styles.date}>{formatModified(node.modified)}</span>
    </div>
  );
}
