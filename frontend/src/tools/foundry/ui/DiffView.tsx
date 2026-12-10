/** Our own unified diff view (SPEC §8.2): hunks, line numbers, +/- lines in the lights, windowed for long diffs. */
import { memo, useMemo, useRef, useState, type CSSProperties } from "react";
import { flattenDiff, gutterWidth, visibleRange, type ParsedDiff } from "@/foundry/term/diff";
import styles from "./Diff.module.css";

export const DIFF_ROW_HEIGHT = 19;
/** Used when the scroller has no layout yet (first paint, tests). */
const FALLBACK_VIEWPORT = 480;

const MARK = { add: "+", del: "−", ctx: " ", note: "" } as const;

export const DiffView = memo(function DiffView({ diff, binary }: { diff: ParsedDiff; binary?: boolean }) {
  const rows = useMemo(() => flattenDiff(diff), [diff]);
  const gutter = useMemo(() => gutterWidth(diff), [diff]);
  const scroller = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);

  if (binary) return <p className={styles.note}>Binary file: no text diff.</p>;
  if (rows.length === 0) return <p className={styles.note}>No text changes (a mode change, an empty file or a rename).</p>;

  const viewport = scroller.current?.clientHeight || FALLBACK_VIEWPORT;
  const { start, end } = visibleRange(top, viewport, DIFF_ROW_HEIGHT, rows.length);
  const style = { "--gutter": `${gutter}ch` } as CSSProperties;

  return (
    <div
      ref={scroller}
      className={styles.scroller}
      style={style}
      onScroll={(e) => setTop(e.currentTarget.scrollTop)}
      tabIndex={0}
      role="region"
      aria-label={`Diff, ${diff.adds} added, ${diff.dels} removed`}
    >
      <div className={styles.sizer} style={{ height: rows.length * DIFF_ROW_HEIGHT }}>
        <div className={styles.window} style={{ transform: `translateY(${start * DIFF_ROW_HEIGHT}px)` }}>
          {rows.slice(start, end).map((r, i) =>
            r.type === "hunk" ? (
              <div key={start + i} className={styles.hunk} data-testid="diff-hunk">
                {r.header}
              </div>
            ) : (
              <div key={start + i} className={styles.line} data-kind={r.kind} data-testid="diff-line">
                <span className={styles.no} aria-hidden="true">
                  {r.oldNo ?? ""}
                </span>
                <span className={styles.no} aria-hidden="true">
                  {r.newNo ?? ""}
                </span>
                <span className={styles.mark} aria-hidden="true">
                  {MARK[r.kind]}
                </span>
                <span className={styles.code}>{r.text}</span>
              </div>
            ),
          )}
        </div>
      </div>
    </div>
  );
});
