import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { IconButton } from "@/components";
import type { BoardView } from "@/lib/api";
import { useElementSize } from "@/lib/useElementSize";
import {

  arrowLine,
  hitTile,
  MAX_SIZE,
  MIN_SIZE,
  moveSet,
  moveTiles,
  panBy,
  setRect,
  tileRect,
  tilesBounds,
  tilesInRect,
  toWorld,
  viewRect,
  fitView,
  zoomAt,
  rectsIntersect,
  type Doc,
  type Tile,
  type Rect,
} from "./model";
import { TileView } from "./Tiles";
import styles from "./boards.module.css";

export interface CanvasProps {
  doc: Doc;
  view: BoardView;
  onView: (v: BoardView) => void;
  selection: readonly string[];
  arrowSel: string | null;
  onSelect: (ids: string[], arrow?: string | null) => void;
  /** A finished edit (a move, a resize); recorded for undo. */
  onCommit: (next: Doc, key?: string) => void;
  editingId: string | null;
  onEditing: (id: string | null) => void;
  onPatch: (id: string, patch: Partial<Tile>, key?: string) => void;
  /** Connection mode: the next click on a tile picks an end of the arrow. */
  linking: boolean;
  linkFrom: string | null;
  onLinkPick: (id: string) => void;
  noteStamp: number;
  /** The canvas's size, for "fit" and for placing new tiles in view. */
  onSize?: (w: number, h: number) => void;
}

type Session =
  | { kind: "pan"; sx: number; sy: number; view: BoardView }
  | { kind: "move"; sx: number; sy: number; base: Doc; ids: Set<string>; moved: boolean; clicked: string; shift: boolean }
  | { kind: "resize"; sx: number; sy: number; base: Doc; id: string; start: Rect; free: boolean }
  | { kind: "marquee"; x0: number; y0: number; keep: string[]; shift: boolean };

const DRAG_PX = 3;

/** The infinite canvas: pan, zoom, select, move and resize tiles. */
export function Canvas(p: CanvasProps) {
  const { doc, view, selection } = p;
  const [vp, setVp] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(vp);
  const [draft, setDraftState] = useState<Doc | null>(null);
  const draftRef = useRef<Doc | null>(null);
  const setDraft = useCallback((d: Doc | null) => {
    draftRef.current = d;
    setDraftState(d);
  }, []);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const session = useRef<Session | null>(null);
  const space = useRef(false);
  const props = useRef(p);
  props.current = p;
  const shown = draft ?? doc;

  useEffect(() => {
    p.onSize?.(size.width, size.height);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height]);

  // The wheel zooms around the pointer (shift pans). It needs a non-passive listener to stop the page scrolling.
  useEffect(() => {
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = props.current.view;
      const r = vp.getBoundingClientRect();
      if (e.shiftKey) {
        props.current.onView(panBy(cur, -(e.deltaX || e.deltaY), e.deltaX ? -e.deltaY : 0));
        return;
      }
      const unit = e.deltaMode === 1 ? 16 : 1;
      props.current.onView(zoomAt(cur, Math.exp(-e.deltaY * unit * 0.0015), e.clientX - r.left, e.clientY - r.top));
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, [vp]);

  const local = (e: { clientX: number; clientY: number }): { sx: number; sy: number } => {
    const r = vp?.getBoundingClientRect();
    return { sx: e.clientX - (r?.left ?? 0), sy: e.clientY - (r?.top ?? 0) };
  };

  const onPointerDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button === 2) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-nodrag]") || target.closest("[data-overlay]")) return;
    vp?.focus({ preventScroll: true });
    const { sx, sy } = local(e);
    const w = toWorld(view, sx, sy);
    vp?.setPointerCapture?.(e.pointerId);

    if (e.button === 1 || space.current) {
      e.preventDefault();
      session.current = { kind: "pan", sx, sy, view };
      return;
    }
    const handle = target.closest("[data-handle]");
    const only = selection.length === 1 ? selection[0] : undefined;
    const onlyTile = only ? doc.tiles.find((t) => t.id === only) : undefined;
    if (handle && onlyTile) {
      session.current = {
        kind: "resize",
        sx,
        sy,
        base: doc,
        id: onlyTile.id,
        start: tileRect(onlyTile),
        free: !(onlyTile.kind === "image" || onlyTile.kind === "video") !== e.shiftKey,
      };
      return;
    }
    const arrowEl = target.closest("[data-arrow]");
    if (arrowEl && !p.linking) {
      p.onSelect([], arrowEl.getAttribute("data-arrow"));
      return;
    }
    const id = hitTile(doc, w.x, w.y);
    if (p.linking) {
      if (id) p.onLinkPick(id);
      return;
    }
    if (id) {
      let next: string[];
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        next = selection.includes(id) ? selection.filter((s) => s !== id) : [...selection, id];
        p.onSelect(next);
        if (!next.includes(id)) return;
      } else {
        next = selection.includes(id) ? [...selection] : [id];
        if (!selection.includes(id)) p.onSelect(next);
      }
      session.current = { kind: "move", sx, sy, base: doc, ids: moveSet(doc, new Set(next)), moved: false, clicked: id, shift: e.shiftKey || e.ctrlKey || e.metaKey };
      return;
    }
    const keep = e.shiftKey ? [...selection] : [];
    if (!e.shiftKey) p.onSelect([]);
    session.current = { kind: "marquee", x0: w.x, y0: w.y, keep, shift: e.shiftKey };
  };

  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const s = session.current;
    if (!s) return;
    const { sx, sy } = local(e);
    const cur = props.current;
    switch (s.kind) {
      case "pan":
        cur.onView(panBy(s.view, sx - s.sx, sy - s.sy));
        // panBy works from the start view each time, so the drag never drifts.
        break;
      case "move": {
        if (!s.moved && Math.hypot(sx - s.sx, sy - s.sy) < DRAG_PX) return;
        s.moved = true;
        const z = cur.view.zoom;
        setDraft(moveTiles(s.base, s.ids, (sx - s.sx) / z, (sy - s.sy) / z));
        break;
      }
      case "resize": {
        const z = cur.view.zoom;
        const dx = (sx - s.sx) / z;
        const dy = (sy - s.sy) / z;
        let w = s.start.w + dx;
        let h = s.start.h + dy;
        if (!s.free) {
          const k = Math.max(w / s.start.w, h / s.start.h);
          w = s.start.w * k;
          h = s.start.h * k;
        }
        w = Math.min(MAX_SIZE, Math.max(MIN_SIZE, w));
        h = Math.min(MAX_SIZE, Math.max(MIN_SIZE, h));
        setDraft(setRect(s.base, s.id, { x: s.start.x, y: s.start.y, w, h }));
        break;
      }
      case "marquee": {
        const w = toWorld(cur.view, sx, sy);
        const r = { x: Math.min(s.x0, w.x), y: Math.min(s.y0, w.y), w: Math.abs(w.x - s.x0), h: Math.abs(w.y - s.y0) };
        setMarquee(r);
        const hit = tilesInRect(cur.doc, r);
        cur.onSelect(s.shift ? [...new Set([...s.keep, ...hit])] : hit);
        break;
      }
    }
  };

  const end = useCallback(() => {
    const s = session.current;
    session.current = null;
    setMarquee(null);
    if (!s) return;
    const cur = props.current;
    const d = draftRef.current;
    setDraft(null);
    if (d && (s.kind === "move" || s.kind === "resize") && d !== cur.doc) cur.onCommit(d);
    // A click (no drag) on one of several selected tiles narrows the selection to it.
    if (!d && s.kind === "move" && !s.moved && !s.shift && cur.selection.length > 1) cur.onSelect([s.clicked]);
  }, [setDraft]);

  const onDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-nodrag]")) return;
    const { sx, sy } = local(e);
    const w = toWorld(view, sx, sy);
    const id = hitTile(doc, w.x, w.y);
    const t = id ? doc.tiles.find((x) => x.id === id) : undefined;
    if (t && (t.kind === "text" || t.kind === "group" || t.kind === "video" || t.kind === "audio")) p.onEditing(t.id);
  };

  // Space held = pan with the left button.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === " " && (e.target as HTMLElement).tagName !== "TEXTAREA" && (e.target as HTMLElement).tagName !== "INPUT") {
      space.current = true;
      e.preventDefault();
    }
  };
  const onKeyUp = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === " ") space.current = false;
  };

  // Tiles worth drawing: those near the window (and the selected ones).
  const vr = useMemo(() => {
    const r = viewRect(view, size.width || 1200, size.height || 800);
    const m = 160 / view.zoom;
    return { x: r.x - m, y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 };
  }, [view, size.width, size.height]);
  const sel = useMemo(() => new Set(selection), [selection]);
  const visible = useMemo(() => shown.tiles.filter((t) => sel.has(t.id) || p.editingId === t.id || rectsIntersect(vr, tileRect(t))), [shown.tiles, sel, vr, p.editingId]);

  const byId = useMemo(() => new Map(shown.tiles.map((t) => [t.id, t])), [shown.tiles]);
  const arrows = useMemo(
    () =>
      shown.arrows.flatMap((a) => {
        const f = byId.get(a.from);
        const t = byId.get(a.to);
        return f && t ? [{ a, line: arrowLine(tileRect(f), tileRect(t)) }] : [];
      }),
    [shown.arrows, byId],
  );

  const grid = doc.grid;
  const step = 28 * view.zoom;
  const backdrop =
    grid === "none"
      ? undefined
      : {
          backgroundImage:
            grid === "lines"
              ? "linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px)"
              : "radial-gradient(circle, var(--line-strong) 1px, transparent 1.4px)",
          backgroundSize: `${step}px ${step}px`,
          backgroundPosition: `${-view.x * view.zoom}px ${-view.y * view.zoom}px`,
        };

  const zoomBy = (f: number) => p.onView(zoomAt(view, f, (size.width || 800) / 2, (size.height || 600) / 2));
  const fit = () => p.onView(fitView(tilesBounds(doc.tiles), size.width, size.height));
  const handle = 12 / view.zoom;

  return (
    <div
      ref={setVp}
      className={styles.viewport}
      style={backdrop}
      tabIndex={0}
      role="application"
      aria-label="Board canvas"
      data-linking={p.linking || undefined}
      data-panning={space.current || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={() => {
        space.current = false;
      }}
    >
      <div className={styles.world} style={{ transform: `translate(${-view.x * view.zoom}px, ${-view.y * view.zoom}px) scale(${view.zoom})` }}>
        {visible.filter((t) => t.kind === "group").map((t) => (
          <TileView key={t.id} tile={t} zoom={view.zoom} selected={sel.has(t.id)} editing={p.editingId === t.id} noteStamp={p.noteStamp} onPatch={p.onPatch} onEditDone={() => p.onEditing(null)} onToggleEdit={(id) => p.onEditing(p.editingId === id ? null : id)} handle={handle} linking={p.linking} linkFrom={p.linkFrom === t.id} />
        ))}
        <svg className={styles.arrows} width={1} height={1} aria-hidden="true">
          <defs>
            <marker id="boards-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" className={styles.arrowHead} />
            </marker>
          </defs>
          {arrows.map(({ a, line }) => (
            <g key={a.id} data-selected={p.arrowSel === a.id || undefined}>
              <line className={styles.arrowHit} data-arrow={a.id} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} />
              <line className={styles.arrowLine} x1={line.x1} y1={line.y1} x2={line.x2} y2={line.y2} markerEnd="url(#boards-head)" />
              {a.label ? (
                <text className={styles.arrowLabel} x={(line.x1 + line.x2) / 2} y={(line.y1 + line.y2) / 2 - 6 / view.zoom} fontSize={12 / view.zoom} textAnchor="middle">
                  {a.label}
                </text>
              ) : null}
            </g>
          ))}
        </svg>
        {visible.filter((t) => t.kind !== "group").map((t) => (
          <TileView key={t.id} tile={t} zoom={view.zoom} selected={sel.has(t.id)} editing={p.editingId === t.id} noteStamp={p.noteStamp} onPatch={p.onPatch} onEditDone={() => p.onEditing(null)} onToggleEdit={(id) => p.onEditing(p.editingId === id ? null : id)} handle={handle} linking={p.linking} linkFrom={p.linkFrom === t.id} />
        ))}
      </div>
      {marquee ? (
        <div
          className={styles.marquee}
          style={{ left: (marquee.x - view.x) * view.zoom, top: (marquee.y - view.y) * view.zoom, width: marquee.w * view.zoom, height: marquee.h * view.zoom }}
        />
      ) : null}
      <div className={styles.zoomBar} data-overlay="">
        <IconButton size="sm" icon="minus" label="Zoom out" data-tip="Zoom out (or scroll the wheel)" onClick={() => zoomBy(1 / 1.25)} />
        <button type="button" className={styles.zoomValue} data-tip="Back to 100%" onClick={() => zoomBy(1 / view.zoom)}>
          {Math.round(view.zoom * 100)}%
        </button>
        <IconButton size="sm" icon="plus" label="Zoom in" data-tip="Zoom in (or scroll the wheel)" onClick={() => zoomBy(1.25)} />
        <IconButton size="sm" icon="maximize-2" label="Fit everything" data-tip="Zoom and move so the whole board is in view" disabled={doc.tiles.length === 0} onClick={fit} />
      </div>
    </div>
  );
}
