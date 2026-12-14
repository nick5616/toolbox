import { useMemo, type KeyboardEvent } from "react";
import { Icon, IconButton, TextField } from "@/components";
import type { NoteListing } from "@/lib/api";
import { buildSections, flatten, type TreeNode } from "./tree";
import styles from "./NoteTree.module.css";

export interface NoteTreeProps {
  list: NoteListing;
  current: string;
  filter: string;
  onFilter: (f: string) => void;
  collapsed: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onOpen: (path: string) => void;
  /** Where "New note" puts a note when a folder row was last clicked. */
  onFolder: (path: string) => void;
  onNew: () => void;
}

/** The left tree: Projects / Notes / Daily, with a filter ("#tag" filters by tag). */
export function NoteTree({ list, current, filter, onFilter, collapsed, onToggle, onOpen, onFolder, onNew }: NoteTreeProps) {
  const sections = useMemo(() => buildSections(list, filter), [list, filter]);
  const total = (list.notes ?? []).length;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("[data-tree-item]"));
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = items[Math.max(0, Math.min(items.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  return (
    <nav className={styles.root} aria-label="Notes">
      <div className={styles.filter}>
        <TextField
          icon="search"
          placeholder="Filter notes"
          aria-label="Filter notes"
          data-tip="Type to filter by title; #tag filters by tag"
          value={filter}
          onChange={(e) => onFilter(e.target.value)}
        />
      </div>
      <div className={styles.scroll} onKeyDown={onKeyDown}>
        {total === 0 && !filter && (
          <div className={styles.empty}>
            No notes yet.
            <button type="button" className={styles.link} onClick={onNew}>
              Start one
            </button>
          </div>
        )}
        {sections.map((s) => {
          const key = `section:${s.id}`;
          const open = !collapsed.has(key);
          if (filter && s.count === 0) return null;
          return (
            <section key={s.id} className={styles.section}>
              <div className={styles.sectionHead}>
                <button type="button" className={styles.sectionBtn} aria-expanded={open} onClick={() => onToggle(key)} data-tip={open ? `Hide ${s.label}` : `Show ${s.label}`}>
                  <Icon name={open ? "chevron-down" : "chevron-right"} size={13} />
                  <span>{s.label}</span>
                  <span className={styles.count}>{s.count}</span>
                </button>
                {s.id !== "daily" && (
                  <IconButton size="sm" icon="plus" label={`New note in ${s.label}`} data-tip={`New note in ${s.label}`} onClick={() => { onFolder(s.id === "projects" ? "Projects" : ""); onNew(); }} />
                )}
              </div>
              {open && s.nodes.length === 0 && <div className={styles.emptyRow}>{s.id === "daily" ? "Today's note appears when you open it" : "Nothing here yet"}</div>}
              {open &&
                flatten(s.nodes, collapsed).map((n) => (
                  <Row key={n.path + n.kind} node={n} current={current} collapsed={collapsed} onToggle={onToggle} onOpen={onOpen} onFolder={onFolder} />
                ))}
            </section>
          );
        })}
        {filter && sections.every((s) => s.count === 0) && <div className={styles.empty}>No notes match.</div>}
      </div>
    </nav>
  );
}

function Row({ node, current, collapsed, onToggle, onOpen, onFolder }: { node: TreeNode; current: string; collapsed: ReadonlySet<string>; onToggle: (k: string) => void; onOpen: (p: string) => void; onFolder: (p: string) => void }) {
  const indent = { paddingLeft: `calc(var(--space-3) + ${node.depth} * var(--space-3))` };
  if (node.kind === "folder") {
    const isOpen = !collapsed.has(node.path);
    return (
      <button type="button" data-tree-item className={styles.row} style={indent} aria-expanded={isOpen} onClick={() => { onToggle(node.path); onFolder(node.path); }} data-tip={node.path}>
        <Icon name={isOpen ? "folder-open" : "folder"} size={14} />
        <span className={styles.name}>{node.name}</span>
      </button>
    );
  }
  const active = node.path === current;
  return (
    <button
      type="button"
      data-tree-item
      className={`${styles.row} ${active ? styles.active : ""}`}
      style={indent}
      aria-current={active ? "true" : undefined}
      onClick={() => onOpen(node.path)}
      data-tip={node.path.replace(/\.md$/i, "")}
    >
      <Icon name="file-text" size={14} />
      <span className={styles.name}>{node.name}</span>
    </button>
  );
}
