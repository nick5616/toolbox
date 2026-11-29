import { IconButton, Stepper, cx } from "@/components";
import styles from "./PageStrip.module.css";

const AROUND = 4;

/** The page numbers a strip shows: a window around the current page (long sheets never render every page). */
export function stripWindow(page: number, pages: number, around = AROUND): number[] {
  const from = Math.max(1, page - around);
  const to = Math.min(pages, page + around);
  const out: number[] = [];
  for (let p = from; p <= to; p++) out.push(p);
  return out;
}

export interface PageStripProps {
  page: number;
  pages: number;
  /** Pages with their own edits. */
  edited: ReadonlySet<number>;
  onPage: (p: number) => void;
}

/** One line at the bottom: previous, a window of page numbers, next, and a jump-to-page field. Never wraps. */
export function PageStrip({ page, pages, edited, onPage }: PageStripProps) {
  const nums = stripWindow(page, pages);
  const first = nums[0] ?? 1;
  const last = nums[nums.length - 1] ?? pages;
  return (
    <nav className={styles.strip} aria-label="Pages">
      <IconButton size="sm" icon="chevron-left" label="Previous page" data-tip="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)} />
      <div className={styles.nums}>
        {first > 1 && (
          <>
            <button type="button" className={styles.num} onClick={() => onPage(1)} data-tip="First page">
              1
            </button>
            {first > 2 && <span className={styles.gap}>…</span>}
          </>
        )}
        {nums.map((p) => (
          <button
            key={p}
            type="button"
            className={cx(styles.num, p === page && styles.current, edited.has(p) && styles.edited)}
            aria-current={p === page ? "page" : undefined}
            data-tip={edited.has(p) ? `Page ${p} (you changed its boxes)` : `Page ${p}`}
            onClick={() => onPage(p)}
          >
            {p}
          </button>
        ))}
        {last < pages && (
          <>
            {last < pages - 1 && <span className={styles.gap}>…</span>}
            <button type="button" className={styles.num} onClick={() => onPage(pages)} data-tip="Last page">
              {pages}
            </button>
          </>
        )}
      </div>
      <IconButton size="sm" icon="chevron-right" label="Next page" data-tip="Next page" disabled={page >= pages} onClick={() => onPage(page + 1)} />
      <span className={styles.jump} data-tip="Jump to a page">
        <Stepper aria-label="Go to page" value={page} min={1} max={Math.max(1, pages)} step={1} unit={`/ ${pages}`} onChange={onPage} />
      </span>
    </nav>
  );
}
