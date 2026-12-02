import { useEffect, useRef, useState } from "react";
import { Button, EmptyState, TextField } from "@/components";
import { loadThumb } from "@/lib/thumbs";
import { useElementSize } from "@/lib/useElementSize";
import { MAX_NOTE, baseName, burstMembers, nextUndecided, setupOf, pickedCount, roundsLeft, type Doc } from "./logic";
import { usePicks } from "./store";
import { CardTools } from "./CardTools";
import { Thumb } from "./Thumb";
import { ZoomPane } from "./ZoomPane";
import styles from "./Picks.module.css";

// ---- the loupe ----

/** The inline note for the picture in the loupe (N). Enter or Esc closes it. */
export function NoteField({ index }: { index: number }) {
  const note = usePicks((s) => s.doc?.items[index]?.note ?? "");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const close = () => usePicks.getState().setNoting(false);
  return (
    <div className={styles.noteField} role="dialog" aria-label="Note for this picture">
      <TextField
        ref={ref}
        aria-label="Note"
        placeholder="What should the photographer do? (soften the shine, crop tighter…)"
        value={note}
        maxLength={MAX_NOTE}
        onChange={(e) => usePicks.getState().noteAt(index, e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
          }
        }}
        onBlur={close}
        trailing={
          <span className={styles.noteCount}>
            {note.length}/{MAX_NOTE}
          </span>
        }
      />
    </div>
  );
}

/** Warms the loupe's quick picture of where P or X goes next, so moving on shows it at once. */
function usePreloadNext(): void {
  const nextPath = usePicks((s) => {
    if (!s.doc) return "";
    const j = nextUndecided(s.doc, s.cursor);
    return s.doc.items[j >= 0 ? j : s.cursor + 1]?.path ?? "";
  });
  useEffect(() => {
    if (nextPath) void loadThumb(nextPath, 1024).catch(() => undefined);
  }, [nextPath]);
}

export function Loupe() {
  const item = usePicks((s) => s.doc?.items[s.cursor]);
  const cursor = usePicks((s) => s.cursor);
  const noting = usePicks((s) => s.noting);
  usePreloadNext();
  if (!item) return <EmptyState icon="images" title="Nothing here" body="This session has no pictures." />;
  return (
    <div className={styles.stageBody} data-testid="loupe">
      <ZoomPane item={item} index={cursor} />
      {noting && <NoteField index={cursor} />}
    </div>
  );
}

// ---- compare ----

export function Compare() {
  const doc = usePicks((s) => s.doc);
  const set = usePicks((s) => s.compareSet);
  const focus = usePicks((s) => s.compareFocus);
  const noting = usePicks((s) => s.noting);
  if (!doc || set.length === 0) return null;
  const cols = set.length <= 2 ? set.length : 2;
  return (
    <div className={styles.stageBody} data-testid="compare">
      <div className={styles.compareGrid} style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
        {set.map((i, k) => {
          const it = doc.items[i];
          return it ? <ZoomPane key={i} item={it} index={i} focused={k === focus} onClick={() => usePicks.setState({ compareFocus: k, cursor: i })} /> : null;
        })}
      </div>
      {noting && <NoteField index={set[focus] ?? 0} />}
    </div>
  );
}

// ---- narrow ----

export function Narrow() {
  const doc = usePicks((s) => s.doc);
  const pair = usePicks((s) => s.pair);
  const asked = usePicks((s) => s.narrowAsked);
  const total = usePicks((s) => s.narrowTotal);
  const canUndo = usePicks((s) => (s.doc?.rounds.length ?? 0) > 0);
  if (!doc || !pair?.ok) return null;
  const a = doc.items[pair.a];
  const b = doc.items[pair.b];
  if (!a || !b) return null;
  const s = usePicks.getState();
  return (
    <div className={styles.narrow} data-testid="narrow">
      <div className={styles.narrowHead}>
        <span className={styles.narrowTitle}>Which one?</span>
        <span className={styles.narrowMeta}>
          Question {Math.min(asked + 1, total)} of {total} · {pickedCount(doc)} picked, {roundsLeft(doc)} to go
        </span>
        <span style={{ flex: 1 }} />
        <Button size="sm" variant="ghost" icon="undo-2" kbd="U" disabled={!canUndo} data-tip="Take back the last answer" onClick={() => void s.narrowUndo()}>
          Undo
        </Button>
        <Button size="sm" variant="secondary" data-tip="Stop asking; your picks stay as they are" kbd="Esc" onClick={() => s.stopNarrow()}>
          Stop
        </Button>
      </div>
      <div className={styles.narrowPair}>
        {([
          ["a", a, "←"],
          ["b", b, "→"],
        ] as const).map(([side, it, arrow]) => (
          <div key={side} className={styles.narrowSide}>
            <ZoomPane item={it} index={side === "a" ? pair.a : pair.b} />
            <div className={styles.narrowChoose}>
              <Button variant="primary" size="sm" data-tip={`Keep this one (${arrow}); the other becomes "not this one"`} onClick={() => void usePicks.getState().narrowChoose(side)}>
                {arrow} This one
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---- the grid of a setup (virtualised) ----

const CELL = 112;
const GAP = 8;
const PAD = 12;

/** Which rows of a grid to render for a scroll position (the visible ones plus one row each side). */
export function visibleRows(total: number, cols: number, rowH: number, scrollTop: number, height: number): { first: number; last: number; rows: number } {
  const rows = Math.ceil(total / Math.max(1, cols));
  const first = Math.max(0, Math.floor(scrollTop / rowH) - 1);
  const last = Math.min(rows - 1, Math.ceil((scrollTop + height) / rowH) + 1);
  return { first, last, rows };
}

export function Grid() {
  const doc = usePicks((s) => s.doc);
  const cursor = usePicks((s) => s.cursor);
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(el);
  const [top, setTop] = useState(0);
  const width = size.width || 800; // unknown (tests) -> a typical stage
  const height = size.height || 600;
  const setup = doc ? setupOf(doc, cursor) : [];
  const cols = Math.max(1, Math.floor((width - PAD * 2 + GAP) / (CELL + GAP)));
  const rowH = CELL + GAP;
  const { first, last, rows } = visibleRows(setup.length, cols, rowH, top, height);

  useEffect(() => {
    // Keep the current picture in view when the grid opens.
    const at = setup.indexOf(cursor);
    if (el && at >= 0) el.scrollTop = Math.max(0, Math.floor(at / cols) * rowH - height / 2);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [el]);

  if (!doc) return null;
  const out = [];
  for (let r = first; r <= last; r++) {
    const cells = setup.slice(r * cols, r * cols + cols);
    out.push(
      <div key={r} className={styles.gridRow} style={{ top: r * rowH }}>
        {cells.map((i) => {
          const it = doc.items[i];
          return it ? <Thumb key={i} item={it} index={i} tools={<CardTools item={i} list={setup} />} size={CELL} current={i === cursor} onClick={() => usePicks.getState().setCursor(i)} onDoubleClick={() => usePicks.setState({ cursor: i, mode: "loupe" })} /> : null;
        })}
      </div>,
    );
  }
  return (
    <div className={styles.gridScroll} ref={setEl} onScroll={(e) => setTop(e.currentTarget.scrollTop)} data-testid="grid">
      <div className={styles.gridInner} style={{ height: rows * rowH }}>
        {out}
      </div>
    </div>
  );
}

// ---- the filmstrip: the current burst ----

const STRIP_MAX = 24;

export function Filmstrip() {
  const doc = usePicks((s) => s.doc);
  const cursor = usePicks((s) => s.cursor);
  if (!doc) return null;
  const members = burstMembers(doc, cursor);
  const at = Math.max(0, members.indexOf(cursor));
  const start = Math.max(0, Math.min(at - Math.floor(STRIP_MAX / 2), members.length - STRIP_MAX));
  const shown = members.slice(start, start + STRIP_MAX);
  return (
    <div className={styles.filmstrip} data-testid="filmstrip" aria-label={`Burst of ${members.length}`}>
      {shown.map((i) => {
        const it = doc.items[i];
        return it ? <Thumb key={i} item={it} size={52} current={i === cursor} onClick={() => usePicks.getState().setCursor(i)} /> : null;
      })}
      {members.length > shown.length && <span className={styles.hint}>{members.length} in this burst</span>}
    </div>
  );
}

export function nameOf(doc: Doc, i: number): string {
  const it = doc.items[i];
  return it ? it.camera || baseName(it.path) : "";
}
