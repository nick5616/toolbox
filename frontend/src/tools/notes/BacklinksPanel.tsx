import { Icon, Spinner } from "@/components";
import type { NoteBacklink } from "@/lib/api";
import { displayText } from "@/lib/displayPath";
import styles from "./BacklinksPanel.module.css";

export interface BacklinksPanelProps {
  hasNote: boolean;
  linked: readonly NoteBacklink[];
  /** null while the (slower) plain-text search is still running. */
  unlinked: readonly NoteBacklink[] | null;
  onOpen: (path: string) => void;
  /** Turns a plain-text mention into a [[link]]: opens that note so it can be edited. */
  tags: readonly string[];
  onTag: (tag: string) => void;
}

function Item({ b, onOpen }: { b: NoteBacklink; onOpen: (p: string) => void }) {
  return (
    <li>
      <button type="button" className={styles.item} onClick={() => onOpen(b.path)} data-tip={b.path.replace(/\.md$/i, "")}>
        <span className={styles.title}>{b.title}</span>
        {b.snippet && <span className={styles.snippet}>{displayText(b.snippet)}</span>}
      </button>
    </li>
  );
}

/** The right panel: tags of this note, notes that link to it, and plain-text mentions. */
export function BacklinksPanel({ hasNote, linked, unlinked, onOpen, tags, onTag }: BacklinksPanelProps) {
  if (!hasNote) return <aside className={styles.root} aria-label="Links" />;
  return (
    <aside className={styles.root} aria-label="Links">
      {tags.length > 0 && (
        <section className={styles.section}>
          <h3 className={styles.head}>Tags</h3>
          <div className={styles.tags}>
            {tags.map((t) => (
              <button key={t} type="button" className={styles.tag} onClick={() => onTag(t)} data-tip="Show notes with this tag">
                #{t}
              </button>
            ))}
          </div>
        </section>
      )}
      <section className={styles.section}>
        <h3 className={styles.head}>
          <Icon name="link-2" size={13} /> Linked
          <span className={styles.count}>{linked.length}</span>
        </h3>
        {linked.length === 0 ? <p className={styles.none}>No note links here yet</p> : <ul className={styles.list}>{linked.map((b) => <Item key={b.path} b={b} onOpen={onOpen} />)}</ul>}
      </section>
      <section className={styles.section}>
        <h3 className={styles.head}>
          Mentions
          <span className={styles.count}>{unlinked ? unlinked.length : ""}</span>
        </h3>
        {unlinked === null ? (
          <p className={styles.none}><Spinner size={12} label="Looking for mentions" /> Looking…</p>
        ) : unlinked.length === 0 ? (
          <p className={styles.none}>No unlinked mentions</p>
        ) : (
          <ul className={styles.list}>{unlinked.map((b) => <Item key={b.path} b={b} onOpen={onOpen} />)}</ul>
        )}
      </section>
    </aside>
  );
}
