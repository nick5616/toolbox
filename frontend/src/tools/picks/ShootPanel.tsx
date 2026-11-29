/**
 * The whole shoot beside the loupe: your picks so far (with empty slots up to
 * the target), then every picture setup by setup. It follows the loupe, and a
 * click on any picture goes there. Virtualised: only the rows on screen mount.
 */
import { useEffect, useMemo, useState } from "react";
import { useElementSize } from "@/lib/useElementSize";
import { PICKED, setupLabel, setupRows, type Doc, type SetupRow } from "./logic";
import { usePicks } from "./store";
import { Thumb } from "./Thumb";
import styles from "./Picks.module.css";

const CELL = 44;
const GAP = 4;
const PAD = 8;
const HEAD = 30;

export type ShootRow = { kind: "head"; row: SetupRow; top: number; h: number } | { kind: "cells"; items: number[]; top: number; h: number };

/** The panel's rows (a header per setup, then rows of `cols` pictures) with their offsets. */
export function shootRows(doc: Doc, cols: number): { rows: ShootRow[]; height: number; rowOf: Map<number, number> } {
  const rows: ShootRow[] = [];
  const rowOf = new Map<number, number>();
  let top = 0;
  for (const r of setupRows(doc)) {
    rows.push({ kind: "head", row: r, top, h: HEAD });
    top += HEAD;
    for (let k = 0; k < r.items.length; k += cols) {
      const items = r.items.slice(k, k + cols);
      for (const i of items) rowOf.set(i, rows.length);
      rows.push({ kind: "cells", items, top, h: CELL + GAP });
      top += CELL + GAP;
    }
  }
  return { rows, height: top, rowOf };
}

function go(i: number): void {
  const s = usePicks.getState();
  if (s.mode === "narrow") return;
  usePicks.setState({ cursor: i, mode: s.mode === "compare" ? "loupe" : s.mode, noting: false });
}

/** "Your picks": the chosen pictures in shooting order and empty slots up to the target. */
function PicksSoFar({ doc, cursor }: { doc: Doc; cursor: number }) {
  const picks = useMemo(() => doc.items.flatMap((it, i) => (it.state === PICKED ? [i] : [])), [doc]);
  const empty = Math.max(0, doc.target - picks.length);
  const over = picks.length - doc.target;
  return (
    <section className={styles.soFar} aria-label="Your picks">
      <div className={styles.shootTitle}>
        Your picks · {picks.length} of {doc.target}
        {over > 0 && <span className={styles.over}> ({over} over)</span>}
      </div>
      <div className={styles.soFarGrid}>
        {picks.map((i) => {
          const it = doc.items[i];
          return it ? <Thumb key={i} item={it} size={CELL} current={i === cursor} onClick={() => go(i)} /> : null;
        })}
        {Array.from({ length: Math.min(empty, 60) }, (_, k) => (
          <span key={`e${k}`} className={styles.slot} style={{ width: CELL, height: CELL }} aria-hidden />
        ))}
      </div>
    </section>
  );
}

export function ShootPanel() {
  const doc = usePicks((s) => s.doc);
  const cursor = usePicks((s) => s.cursor);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(el);
  const [top, setTop] = useState(0);
  const width = size.width || 260;
  const height = size.height || 600;
  const cols = Math.max(1, Math.floor((width - PAD * 2 + GAP) / (CELL + GAP)));
  const layout = useMemo(() => (doc ? shootRows(doc, cols) : null), [doc, cols]);

  // Follow the loupe: when the picture changes and is off screen, bring it to the middle.
  useEffect(() => {
    if (!el || !layout) return;
    const r = layout.rows[layout.rowOf.get(cursor) ?? -1];
    if (!r) return;
    const view = el.clientHeight || height;
    if (r.top < el.scrollTop || r.top + r.h > el.scrollTop + view) el.scrollTop = Math.max(0, r.top - view / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cursor, el, layout?.height]);

  if (!doc || !layout) return null;
  const curSetup = doc.items[cursor]?.setup ?? -1;
  const visible = layout.rows.filter((r) => r.top + r.h >= top - 200 && r.top <= top + height + 200);
  return (
    <aside className={styles.shoot} aria-label="The whole shoot" data-testid="shoot-panel">
      <PicksSoFar doc={doc} cursor={cursor} />
      <div className={styles.shootTitle}>The whole shoot · {doc.items.length.toLocaleString("en-US")} pictures</div>
      <div className={styles.shootScroll} ref={setEl} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
        <div className={styles.gridInner} style={{ height: layout.height }}>
          {visible.map((r) =>
            r.kind === "head" ? (
              <button
                key={`h${r.row.id}`}
                type="button"
                className={styles.shootHead}
                style={{ top: r.top, height: r.h }}
                data-current={r.row.id === curSetup ? "" : undefined}
                data-tip="Go to the first undecided picture of this setup"
                onClick={() => usePicks.getState().goSetup(r.row.id)}
              >
                {setupLabel(r.row)}
              </button>
            ) : (
              <div key={`c${r.items[0]}`} className={styles.shootRow} style={{ top: r.top }}>
                {r.items.map((i) => {
                  const it = doc.items[i];
                  return it ? <Thumb key={i} item={it} size={CELL} current={i === cursor} onClick={() => go(i)} onDoubleClick={() => usePicks.setState({ cursor: i, mode: "loupe" })} /> : null;
                })}
              </div>
            ),
          )}
        </div>
      </div>
    </aside>
  );
}
