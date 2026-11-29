import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { IconButton, Spinner, cx } from "@/components";
import type { SheetPagePlan, SheetRect } from "@/lib/api";
import { useElementSize } from "@/lib/useElementSize";
import { HANDLES, boxFromCorners, dragBox, pageSize, type Handle, type ShownCell } from "./options";
import styles from "./PagePreview.module.css";

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;

export interface PagePreviewProps {
  page: SheetPagePlan | null;
  loading: boolean;
  error: string;
  cells: readonly ShownCell[];
  /** Layers drawn over pictures (faint). */
  layers: readonly SheetRect[];
  /** Edges and corners can be dragged and new boxes drawn (Find and Grid modes). */
  editable: boolean;
  /** Text of the chip under a box. */
  label: (c: ShownCell) => string;
  onToggle: (c: ShownCell) => void;
  onResize: (c: ShownCell, box: SheetRect) => void;
  onAdd: (box: SheetRect) => void;
}

interface Drag {
  key: string;
  handle: Handle;
  startX: number;
  startY: number;
  from: SheetRect;
}

const pct = (v: number, of: number) => `${(v / of) * 100}%`;

/** The page picture with a box around every picture found: click to leave one out, drag edges to fix it. */
export function PagePreview({ page, loading, error, cells, layers, editable, label, onToggle, onResize, onAdd }: PagePreviewProps) {
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState("");
  const [draft, setDraft] = useState<{ key: string; box: SheetRect } | null>(null);
  const [rubber, setRubber] = useState<SheetRect | null>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const draw = useRef<{ x: number; y: number } | null>(null);
  const size = useElementSize(scroller);
  const { w: pw, h: ph } = pageSize(page);

  // Fit the whole page in the area at zoom 1.
  const aspect = pw / ph;
  const fitW = size.width > 0 && size.height > 0 ? Math.min(size.width - 2, (size.height - 2) * aspect) : 0;
  const width = fitW > 0 ? fitW * zoom : undefined;

  const toPage = (e: { clientX: number; clientY: number }) => {
    const r = frame.current?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return { x: 0, y: 0, k: 0 };
    return { x: ((e.clientX - r.left) / r.width) * pw, y: ((e.clientY - r.top) / r.height) * ph, k: r.width / pw };
  };

  const startDrag = (e: PointerEvent<HTMLElement>, c: ShownCell, handle: Handle) => {
    e.stopPropagation();
    e.preventDefault();
    const p = toPage(e);
    drag.current = { key: c.key, handle, startX: p.x, startY: p.y, from: c.box };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const moveDrag = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    const p = toPage(e);
    setDraft({ key: d.key, box: dragBox(d.from, d.handle, p.x - d.startX, p.y - d.startY, pw, ph) });
  };
  const endDrag = (c: ShownCell) => {
    const d = drag.current;
    drag.current = null;
    if (d && draft && draft.key === c.key) onResize(c, draft.box);
    setDraft(null);
  };

  const onFrameDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!editable || e.target !== e.currentTarget) return;
    const p = toPage(e);
    draw.current = { x: p.x, y: p.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onFrameMove = (e: PointerEvent<HTMLDivElement>) => {
    const a = draw.current;
    if (!a) return;
    const p = toPage(e);
    setRubber(boxFromCorners(a.x, a.y, p.x, p.y, pw, ph));
  };
  const onFrameUp = () => {
    if (draw.current && rubber) onAdd(rubber);
    draw.current = null;
    setRubber(null);
  };

  const key = (e: KeyboardEvent<HTMLElement>, c: ShownCell) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setSelected(c.key);
      onToggle(c);
    }
  };

  return (
    <div className={styles.root} data-testid="page-preview">
      <div className={styles.scroll} ref={setScroller}>
        {page && page.preview ? (
          <div
            ref={frame}
            className={styles.frame}
            style={{ width, aspectRatio: `${pw} / ${ph}` }}
            onPointerDown={onFrameDown}
            onPointerMove={onFrameMove}
            onPointerUp={onFrameUp}
          >
            <img className={styles.img} src={page.preview} alt={`Page ${page.page}`} draggable={false} />
            {layers.map((l, i) => (
              <div
                key={`l${i}`}
                className={styles.layer}
                data-tip="A logo or mark drawn over a picture; it isn't saved unless you ask"
                style={{ left: pct(l.x, pw), top: pct(l.y, ph), width: pct(l.w, pw), height: pct(l.h, ph) }}
              />
            ))}
            {cells.map((c) => {
              const box = draft?.key === c.key ? draft.box : c.box;
              const on = selected === c.key && editable && !c.excluded;
              return (
                <div
                  key={c.key}
                  className={cx(styles.box, c.excluded && styles.left, c.edited && !c.excluded && styles.edited)}
                  style={{ left: pct(box.x, pw), top: pct(box.y, ph), width: pct(box.w, pw), height: pct(box.h, ph) }}
                >
                  <button
                    type="button"
                    className={styles.hit}
                    aria-pressed={!c.excluded}
                    aria-label={`${label(c) || `Picture ${c.n}`}: ${c.excluded ? "left out" : "kept"}`}
                    data-tip={c.excluded ? "Left out. Click to put it back" : c.n === 0 ? "Click to remove this box" : "Click to leave this picture out"}
                    onClick={() => {
                      setSelected(c.key);
                      onToggle(c);
                    }}
                    onKeyDown={(e) => key(e, c)}
                  />
                  <span className={styles.chip}>{label(c)}</span>
                  {on &&
                    HANDLES.map((h) => (
                      <span
                        key={h}
                        className={cx(styles.handle, styles[`h_${h}`])}
                        data-handle={h}
                        data-tip="Drag to fix this edge"
                        onPointerDown={(e) => startDrag(e, c, h)}
                        onPointerMove={moveDrag}
                        onPointerUp={() => endDrag(c)}
                      />
                    ))}
                </div>
              );
            })}
            {rubber && (
              <div className={styles.rubber} style={{ left: pct(rubber.x, pw), top: pct(rubber.y, ph), width: pct(rubber.w, pw), height: pct(rubber.h, ph) }} />
            )}
          </div>
        ) : (
          <p className={styles.note} role="status">
            {error ? "No preview to show." : loading || !page ? "Looking at the sheet…" : "No preview for this page."}
          </p>
        )}
      </div>
      {(loading || (page === null && !error)) && <Spinner className={styles.busy} />}
      <div className={styles.zoom} role="group" aria-label="Zoom">
        <IconButton size="sm" icon="minus" label="Zoom out" data-tip="Zoom out" disabled={zoom <= ZOOM_MIN} onClick={() => setZoom((z) => Math.max(ZOOM_MIN, z / 1.5))} />
        <button type="button" className={styles.zoomText} data-tip="Fit the page in the view" onClick={() => setZoom(1)}>
          {Math.round(zoom * 100)}%
        </button>
        <IconButton size="sm" icon="plus" label="Zoom in" data-tip="Zoom in" disabled={zoom >= ZOOM_MAX} onClick={() => setZoom((z) => Math.min(ZOOM_MAX, z * 1.5))} />
      </div>
    </div>
  );
}
