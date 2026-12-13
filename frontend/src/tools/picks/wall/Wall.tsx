/**
 * The wall (SPEC Phase 27 §4.1): your photos as justified rows that fill the window, virtualised, one thumbnail
 * tier for the whole wall. Left half likes (keeps), right half dislikes (cuts); a re-click clears. Space held (or the
 * middle button) peeks a photo at full window size.
 *
 * Votes never re-render every tile: tiles are memoised on (photo, mark, rect, tier) and their handlers are stable.
 */
import { memo, type ReactElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/components";
import { PicksService } from "@/lib/api";
import { useThumbState } from "@/lib/thumbs";
import { useElementSize } from "@/lib/useElementSize";
import { baseName, type Doc } from "../logic";
import { aspectOf, type Vote } from "../rounds";
import { markAfter, markWord, paintValue, voteFor, type WallMode } from "../rounds/marks";
import { RoundsPeek } from "../rounds/RoundsPeek";
import { anchorAfterResize, GAP, justify, rowHeightFor, rowOf, tierFor, totalHeight, visibleRange, type Row } from "./layout";
import styles from "./Wall.module.css";

export interface WallProps {
  /** Item indexes in wall order. */
  items: number[];
  doc: Doc;
  /** −1 disliked / cut, 0 undecided, 1 liked / kept (Round 2: kept is 1). */
  marks: (item: number) => -1 | 0 | 1;
  mode: WallMode;
  /** Rows per screen (1..8, may be fractional with Fit). */
  rows: number;
  /** The share of the width the rows use, centred (Fit shrinks a layout that would be too tall); default 1. */
  widthScale?: number;
  /** Centre the wall vertically when it's shorter than the screen (Fit). */
  center?: boolean;
  onVote: (item: number, v: Vote) => void;
  /**
   * A mass mark (a drag across photos, a Shift+click range): every item gets `v`, in wall order, as one batch.
   * `anchor` is the item the next Shift+click range starts from.
   */
  onVoteMany?: (items: number[], v: Vote, anchor: number) => void;
  /** The item Shift+click ranges start from (-1 = none). */
  getAnchor?: () => number;
  /** The photos at least half on screen, in wall order, whenever they change. */
  onVisible?: (items: number[]) => void;
  /** The last photo position (in `items`) whose row is fully on screen; only ever reported when it grows. */
  onSeen?: (pos: number) => void;
  /** Positions in `items` where a set begins (a 3 px accent bar). */
  setStarts?: readonly number[];
  /** Scrolled to on mount, and focused. */
  focusItem?: number;
  /** The first photo of the top row, when it changes. */
  onTopItemChange?: (item: number) => void;
  /** With it the wall warms the disk cache of its thumbnails (`PicksService.WarmThumbs`). */
  sessionId?: string;
  /** Marks only: no halves, no voting. */
  readOnly?: boolean;
  /** Dialogs open: the wall's keys step aside. */
  keysOff?: boolean;
  /** The like the cap refused: that tile shakes once. */
  refused?: { item: number; at: number } | null;
  onHover?: (item: number) => void;
  onFocusItem?: (item: number) => void;
  /** Ctrl+wheel: +1 bigger photos, −1 smaller. */
  onZoom?: (dir: 1 | -1) => void;
}

const MIN_ASPECT = 1;
const MAX_ASPECT = 2;

interface TileApi {
  vote: (item: number, side: "left" | "right", shift?: boolean) => void;
  hover: (pos: number) => void;
  focus: (pos: number) => void;
  peek: (pos: number) => void;
}

interface TileProps {
  api: TileApi;
  item: number;
  pos: number;
  path: string;
  name: string;
  left: number;
  top: number;
  width: number;
  height: number;
  mark: number;
  tier: number;
  mode: WallMode;
  readOnly: boolean;
  focused: boolean;
  setStart: boolean;
  shakeAt: number;
}

const Tile = memo(function Tile({ api, item, pos, path, name, left, top, width, height, mark, tier, mode, readOnly, focused, setStart, shakeAt }: TileProps) {
  const t = useThumbState(path, tier);
  const last = useRef("");
  if (t.status === "ok") last.current = t.src;
  const missing = t.status === "error";
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || shakeAt === 0) return;
    el.classList.remove(styles.shake as string);
    void el.offsetWidth;
    el.classList.add(styles.shake as string);
    const off = () => el.classList.remove(styles.shake as string);
    el.addEventListener("animationend", off, { once: true });
    return () => el.removeEventListener("animationend", off);
  }, [shakeAt]);
  const label = mode === "keep" ? ["Keep", "Cut"] : mode === "good" ? ["Good", "Not"] : ["Like", "Dislike"];
  const dimmed = mark === -1;
  const on = mode === "keep" ? mark !== -1 : mark === 1;
  return (
    <div
      ref={ref}
      className={styles.tile}
      style={{ left, top, width, height }}
      role="group"
      aria-label={missing ? `${name}, file not found` : `${name}, ${markWord(mode, mark)}`}
      tabIndex={focused ? 0 : -1}
      data-item={item}
      data-pos={pos}
      data-mark={mark}
      data-mode={mode}
      data-liked={mode !== "keep" && mark === 1 ? "" : undefined}
      data-dimmed={dimmed ? "" : undefined}
      data-missing={missing ? "" : undefined}
      data-setstart={setStart ? "" : undefined}
      data-focused={focused ? "" : undefined}
      data-tip={name}
      onPointerEnter={() => api.hover(pos)}
      onPointerLeave={() => api.hover(-1)}
      onFocus={() => api.focus(pos)}
      onMouseDown={(e) => {
        if (e.button !== 1) return;
        e.preventDefault();
        api.peek(pos);
      }}
      onAuxClick={(e) => e.preventDefault()}
    >
      {last.current && !missing ? <img src={last.current} alt="" draggable={false} /> : null}
      {missing && <span className={styles.missing}>File not found</span>}
      {on && mode !== "keep" && (
        <span className={styles.heart} aria-hidden="true">
          <Icon name="heart" size={14} />
        </span>
      )}
      {dimmed && (
        <span className={styles.cross} aria-hidden="true">
          <Icon name="x" size={14} />
        </span>
      )}
      {!readOnly && !missing && (
        <>
          <button type="button" tabIndex={-1} className={`${styles.half} ${styles.halfLeft}`} aria-label={`${label[0]} ${name}`} aria-pressed={on} data-half="left" onClick={(e) => api.vote(item, "left", e.shiftKey)}>
            <Icon name="heart" size={28} />
          </button>
          <button type="button" tabIndex={-1} className={`${styles.half} ${styles.halfRight}`} aria-label={`${label[1]} ${name}`} aria-pressed={dimmed} data-half="right" onClick={(e) => api.vote(item, "right", e.shiftKey)}>
            <Icon name="x" size={28} />
          </button>
        </>
      )}
    </div>
  );
});

function isEditable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable || !!el.closest?.('[role="menu"],[role="listbox"]');
}

function nameOf(doc: Doc, item: number): string {
  const it = doc.items[item];
  if (!it) return "";
  return (it.camera || baseName(it.path)).replace(/\.[^.]+$/, "");
}

/** A drag in progress: pressed on a half, painting once it has moved past the threshold or onto another photo. */
interface Drag {
  id: number;
  /** Where it started (client px) and the position of the photo pressed. */
  x0: number;
  y0: number;
  pos0: number;
  /** The mark every photo crossed gets. */
  v: Vote;
  painting: boolean;
  /** Painted positions, in the order they were crossed. */
  order: number[];
  painted: Set<number>;
  /** The last point sampled, in wall (document) coordinates, and the pointer's latest client position. */
  lastX: number;
  lastY: number;
  cx: number;
  cy: number;
  raf: number;
}

/** Movement under this many px is still a click. */
const DRAG_PX = 4;
/** Auto-scroll zone at the top and bottom edge, and its top speed in px per frame. */
const EDGE_PX = 48;
const EDGE_SPEED = 28;
/** Sampling step along a sweep, so a fast move never skips a photo. */
const SAMPLE_PX = 4;

export function Wall({ items, doc, marks, mode, rows, widthScale = 1, center = false, onVote, onVoteMany, getAnchor, onVisible, onSeen, setStarts, focusItem, onTopItemChange, sessionId, readOnly = false, keysOff = false, refused = null, onHover, onFocusItem, onZoom }: WallProps) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const { width, height } = useElementSize(el);
  const [scrollTop, setScrollTop] = useState(0);
  const [focusPos, setFocusPos] = useState(() => Math.max(0, focusItem === undefined ? 0 : items.indexOf(focusItem)));
  const [peek, setPeek] = useState<{ pos: number; sticky: boolean } | null>(null);
  const hoverPos = useRef(-1);
  const byKeys = useRef(false);

  // Keyed on the pictures, not the document: a vote makes a new document, and must not lay the wall out again.
  const docItems = doc.items;
  const aspects = useMemo(() => items.map((i) => aspectOf(doc, i)), [items, docItems]); // eslint-disable-line react-hooks/exhaustive-deps
  const scaleW = Math.min(1, Math.max(0.1, widthScale));
  const rowH = rowHeightFor(rows, height) * scaleW; // Fit shrinks the whole layout: rows and width together
  const layoutW = width * scaleW;
  const offsetX = (width - layoutW) / 2;
  const layout = useMemo(() => justify(aspects, layoutW, rowH), [aspects, layoutW, rowH]);
  const total = totalHeight(layout);
  const offsetY = center ? Math.max(0, (height - total) / 2) : 0;
  const dpr = typeof window === "undefined" ? 1 : window.devicePixelRatio || 1;
  const tier = useMemo(() => {
    const longest = Math.min(width, rowH * Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, aspects.reduce((m, a) => Math.max(m, a), 1))));
    return tierFor(longest, dpr);
  }, [aspects, rowH, width, dpr]);
  const starts = useMemo(() => new Set(setStarts ?? []), [setStarts]);

  // Warm the disk cache in wall order.
  useEffect(() => {
    if (!sessionId || readOnly) return;
    void Promise.resolve()
      .then(() => PicksService.WarmThumbs(sessionId, tier, items))
      .catch(() => undefined);
  }, [sessionId, tier, items, readOnly]);

  // Layout changes keep the photo at the centre in place; the first layout scrolls to focusItem.
  const prev = useRef<Row[] | null>(null);
  const inited = useRef(false);
  useLayoutEffect(() => {
    if (!el || layout.length === 0 || height <= 0) return;
    if (!inited.current) {
      inited.current = true;
      const p = focusItem === undefined ? -1 : items.indexOf(focusItem);
      if (p > 0) {
        const r = layout[rowOf(layout, p)];
        if (r) {
          el.scrollTop = r.top;
          setScrollTop(r.top);
        }
      }
    } else if (prev.current && prev.current !== layout && prev.current.length > 0) {
      const top = anchorAfterResize(prev.current, layout, el.scrollTop, height);
      if (Math.abs(top - el.scrollTop) > 0.5) {
        el.scrollTop = top;
        setScrollTop(top);
      }
    }
    prev.current = layout;
  }, [el, layout, height, focusItem, items]);

  // Scroll: one state update per frame.
  const raf = useRef(0);
  const onScroll = useCallback(() => {
    if (raf.current) return;
    raf.current = requestAnimationFrame(() => {
      raf.current = 0;
      if (el) setScrollTop(el.scrollTop);
    });
  }, [el]);
  useEffect(
    () => () => {
      if (raf.current) cancelAnimationFrame(raf.current);
    },
    [],
  );

  // Ctrl+wheel changes the size.
  const zoomRef = useRef(onZoom);
  zoomRef.current = onZoom;
  useEffect(() => {
    if (!el) return;
    let last = 0;
    const h = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const now = e.timeStamp;
      if (now - last < 120) return;
      last = now;
      zoomRef.current?.(e.deltaY < 0 ? 1 : -1);
    };
    el.addEventListener("wheel", h, { passive: false });
    return () => el.removeEventListener("wheel", h);
  }, [el]);

  const overscan = Math.min(1.5, 5 / Math.max(1, rows));
  const [from, to] = visibleRange(layout, scrollTop, height, overscan);

  // The top photo and what has been seen.
  const topRef = useRef(-1);
  const seenRef = useRef(-1);
  const seenTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenCb = useRef(onSeen);
  seenCb.current = onSeen;
  const topCb = useRef(onTopItemChange);
  topCb.current = onTopItemChange;
  useEffect(() => {
    if (layout.length === 0 || height <= 0) return;
    let a = Math.min(from, layout.length - 1);
    while (a < layout.length - 1 && (layout[a] as Row).top + (layout[a] as Row).height <= scrollTop) a++;
    const top = items[(layout[a] as Row).tiles[0]?.index ?? 0];
    if (top !== undefined && top !== topRef.current) {
      topRef.current = top;
      topCb.current?.(top);
    }
    let z = a;
    while (z + 1 < layout.length && (layout[z + 1] as Row).top + (layout[z + 1] as Row).height <= scrollTop + height + 0.5) z++;
    const lastTile = (layout[z] as Row).tiles[(layout[z] as Row).tiles.length - 1];
    const pos = lastTile ? lastTile.index : -1;
    if (pos > seenRef.current) {
      seenRef.current = pos;
      if (seenTimer.current) clearTimeout(seenTimer.current);
      seenTimer.current = setTimeout(() => seenCb.current?.(seenRef.current), 250);
    }
  }, [layout, scrollTop, height, from, items]);
  useEffect(
    () => () => {
      if (seenTimer.current) {
        clearTimeout(seenTimer.current);
        seenCb.current?.(seenRef.current);
      }
    },
    [],
  );

  const marksRef = useRef(marks);
  marksRef.current = marks;
  const voteManyRef = useRef(onVoteMany);
  voteManyRef.current = onVoteMany;
  const anchorRef = useRef(getAnchor);
  anchorRef.current = getAnchor;
  const visibleCb = useRef(onVisible);
  visibleCb.current = onVisible;
  const voteRef = useRef(onVote);
  voteRef.current = onVote;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const hoverCb = useRef(onHover);
  hoverCb.current = onHover;
  const focusCb = useRef(onFocusItem);
  focusCb.current = onFocusItem;

  const api = useMemo<TileApi>(
    () => ({
      vote: (item, side, shift) => {
        const mark = marksRef.current(item);
        if (shift && voteManyRef.current && anchorRef.current) {
          // Shift+click: everything between the last photo marked and this one gets this half's mark.
          const list = itemsRef.current;
          const a = list.indexOf(anchorRef.current());
          const b = list.indexOf(item);
          if (a >= 0 && b >= 0 && a !== b) {
            voteManyRef.current(list.slice(Math.min(a, b), Math.max(a, b) + 1), paintValue(modeRef.current, side, mark), item);
            return;
          }
        }
        const v = voteFor(modeRef.current, side, mark);
        if (v !== null) voteRef.current(item, v);
      },
      hover: (pos) => {
        hoverPos.current = pos;
        hoverCb.current?.(pos < 0 ? -1 : (itemsRef.current[pos] ?? -1));
      },
      focus: (pos) => {
        setFocusPos(pos);
        focusCb.current?.(itemsRef.current[pos] ?? -1);
      },
      peek: (pos) => {
        setPeek({ pos, sticky: false });
      },
    }),
    [],
  );

  // ---- Drag to paint ----
  // The marks of a drag show at once (`pending`, by item) and go to the store as one batch on release.
  const [pending, setPending] = useState<ReadonlyMap<number, Vote> | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const swallowClick = useRef(false);
  const geo = useRef({ layout, offsetX, offsetY, el, height });
  geo.current = { layout, offsetX, offsetY, el, height };

  /** The photo (position in `items`) at a wall point, found from the layout math; -1 for none. */
  const hitAt = useCallback((x: number, y: number): number => {
    const g = geo.current;
    const ly = y - g.offsetY;
    const lx = x - g.offsetX;
    const rs = g.layout;
    if (ly < 0 || lx < 0 || rs.length === 0) return -1;
    let a = 0;
    let b = rs.length - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if ((rs[m] as Row).top <= ly) a = m;
      else b = m - 1;
    }
    const row = rs[a] as Row;
    if (ly >= row.top + row.height + GAP) return -1;
    for (const t of row.tiles) if (lx < t.left + t.width + GAP / 2) return t.index;
    return -1;
  }, []);

  /** Wall coordinates of a client point. */
  const docPoint = (cx: number, cy: number): [number, number] => {
    const e = geo.current.el;
    if (!e) return [cx, cy];
    const r = e.getBoundingClientRect();
    return [cx - r.left, cy - r.top + e.scrollTop];
  };

  const releaseCapture = (id: number) => {
    const e = geo.current.el;
    try {
      if (e && e.hasPointerCapture?.(id)) e.releasePointerCapture(id);
    } catch {
      // already released
    }
  };

  const endDrag = (apply: boolean) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    if (d.raf) cancelAnimationFrame(d.raf);
    releaseCapture(d.id);
    if (!d.painting) return;
    swallowClick.current = true; // the click that follows a drag isn't a vote
    setTimeout(() => {
      swallowClick.current = false;
    }, 0);
    if (apply && d.order.length > 0) {
      const list = itemsRef.current;
      const sorted = [...d.order].sort((p, q) => p - q);
      const last = list[d.order[d.order.length - 1] as number] ?? -1;
      voteManyRef.current?.(
        sorted.flatMap((p) => (list[p] === undefined ? [] : [list[p] as number])),
        d.v,
        last,
      );
    }
    setPending(null);
  };
  const endDragRef = useRef(endDrag);
  endDragRef.current = endDrag;

  /** Paints the photos on the straight line from the last sampled point to (x, y). */
  const sweep = (d: Drag, x: number, y: number) => {
    const dist = Math.hypot(x - d.lastX, y - d.lastY);
    const n = Math.max(1, Math.ceil(dist / SAMPLE_PX));
    let added = false;
    for (let k = 1; k <= n; k++) {
      const pos = hitAt(d.lastX + ((x - d.lastX) * k) / n, d.lastY + ((y - d.lastY) * k) / n);
      if (pos >= 0 && !d.painted.has(pos) && paintable(pos)) {
        d.painted.add(pos);
        d.order.push(pos);
        added = true;
      }
    }
    d.lastX = x;
    d.lastY = y;
    if (added) {
      const list = itemsRef.current;
      const m = new Map<number, Vote>();
      for (const p of d.order) {
        const it = list[p];
        if (it !== undefined) m.set(it, d.v);
      }
      setPending(m);
    }
  };
  /** A photo whose thumbnail is missing has no halves and takes no marks. */
  const paintable = (pos: number): boolean => {
    const e = geo.current.el?.querySelector(`[data-pos="${pos}"]`);
    return !e || !e.hasAttribute("data-missing");
  };

  const autoScroll = () => {
    const d = dragRef.current;
    const e = geo.current.el;
    if (!d || !d.painting || !e) return;
    const r = e.getBoundingClientRect();
    const h = e.clientHeight || geo.current.height;
    const y = d.cy - r.top;
    let speed = 0;
    if (y < EDGE_PX) speed = -EDGE_SPEED * Math.min(1, (EDGE_PX - y) / EDGE_PX);
    else if (y > h - EDGE_PX) speed = EDGE_SPEED * Math.min(1, (y - (h - EDGE_PX)) / EDGE_PX);
    if (speed !== 0) {
      const before = e.scrollTop;
      e.scrollTop = before + speed;
      if (e.scrollTop !== before) {
        const [x2, y2] = docPoint(d.cx, d.cy);
        sweep(d, x2, y2);
      }
    }
    d.raf = requestAnimationFrame(autoScroll);
  };

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragRef.current) endDrag(false);
    if (readOnly || e.button !== 0 || e.shiftKey || !voteManyRef.current) return;
    const half = (e.target as HTMLElement).closest<HTMLElement>("[data-half]");
    const tile = half?.closest<HTMLElement>("[data-pos]");
    if (!half || !tile) return;
    const pos = Number(tile.dataset.pos);
    const item = itemsRef.current[pos];
    if (item === undefined) return;
    const [x, y] = docPoint(e.clientX, e.clientY);
    dragRef.current = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      pos0: pos,
      v: paintValue(modeRef.current, half.dataset.half === "right" ? "right" : "left", marksRef.current(item)),
      painting: false,
      order: [],
      painted: new Set(),
      lastX: x,
      lastY: y,
      cx: e.clientX,
      cy: e.clientY,
      raf: 0,
    };
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    if (e.buttons === 0 && e.pointerType === "mouse") {
      endDrag(true); // the button was released where we couldn't see it
      return;
    }
    d.cx = e.clientX;
    d.cy = e.clientY;
    const [x, y] = docPoint(e.clientX, e.clientY);
    if (!d.painting) {
      const still = Math.hypot(e.clientX - d.x0, e.clientY - d.y0) <= DRAG_PX && hitAt(x, y) === d.pos0;
      if (still) return;
      d.painting = true;
      try {
        geo.current.el?.setPointerCapture?.(e.pointerId);
      } catch {
        // not capturable
      }
      d.painted.add(d.pos0);
      d.order.push(d.pos0);
      d.raf = requestAnimationFrame(autoScroll);
    }
    sweep(d, x, y);
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.id !== e.pointerId) return;
    if (d.painting) {
      d.cx = e.clientX;
      d.cy = e.clientY;
      const [x, y] = docPoint(e.clientX, e.clientY);
      sweep(d, x, y);
    }
    endDrag(true);
  };
  useEffect(() => () => endDragRef.current(false), []);

  // What is on screen (at least half of each photo), for Shift+A / D / S and the strip's menu.
  useEffect(() => {
    const cb = visibleCb.current;
    if (!cb || readOnly || height <= 0 || layout.length === 0) return;
    const [a, z] = visibleRange(layout, scrollTop - offsetY, height, 0);
    const out: number[] = [];
    for (let r = a; r < z; r++) {
      const row = layout[r] as Row;
      const top = row.top + offsetY;
      const vis = Math.min(top + row.height, scrollTop + height) - Math.max(top, scrollTop);
      if (vis < row.height / 2 - 0.5) continue;
      for (const t of row.tiles) {
        const it = items[t.index];
        if (it !== undefined) out.push(it);
      }
    }
    cb(out);
  }, [layout, scrollTop, height, items, offsetY, readOnly]);

  const focusItemNow = items[focusPos] ?? -1;
  useEffect(() => {
    onFocusItem?.(focusItemNow);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusItemNow]);

  const scrollToPos = useCallback(
    (pos: number) => {
      if (!el) return;
      const r = layout[rowOf(layout, pos)];
      if (!r) return;
      if (r.top < el.scrollTop) el.scrollTop = r.top;
      else if (r.top + r.height > el.scrollTop + height) el.scrollTop = r.top + r.height - height;
      setScrollTop(el.scrollTop);
    },
    [el, layout, height],
  );

  const moveFocus = useCallback(
    (dx: number, dy: number) => {
      const n = items.length;
      if (n === 0) return;
      let pos = Math.min(n - 1, Math.max(0, focusPos));
      if (dx !== 0) pos = Math.min(n - 1, Math.max(0, pos + dx));
      if (dy !== 0) {
        const ri = rowOf(layout, pos);
        const row = layout[ri];
        const target = layout[ri + dy];
        if (row && target) {
          const t = row.tiles.find((x) => x.index === pos);
          const cx = t ? t.left + t.width / 2 : 0;
          let best = target.tiles[0];
          let bd = Infinity;
          for (const x of target.tiles) {
            const d = Math.abs(x.left + x.width / 2 - cx);
            if (d < bd) {
              bd = d;
              best = x;
            }
          }
          if (best) pos = best.index;
        }
      }
      byKeys.current = true;
      setFocusPos(pos);
      scrollToPos(pos);
    },
    [items.length, focusPos, layout, scrollToPos],
  );

  // After a keyboard move, the focus ring's tile takes DOM focus.
  useEffect(() => {
    if (!byKeys.current || !el) return;
    byKeys.current = false;
    const t = el.querySelector<HTMLElement>(`[data-pos="${focusPos}"]`);
    t?.focus({ preventScroll: true });
  }, [focusPos, el, from, to]);

  const peekRef = useRef(peek);
  peekRef.current = peek;
  const keysState = useRef({ moveFocus, keysOff, height, rowH, el, focusPos, layoutLen: items.length });
  keysState.current = { moveFocus, keysOff, height, rowH, el, focusPos, layoutLen: items.length };
  const setFocusTo = useCallback((pos: number) => {
    setFocusPos(pos);
    scrollToPos(pos);
  }, [scrollToPos]);
  const stepRef = useRef(setFocusTo);
  stepRef.current = setFocusTo;

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const k = keysState.current;
      if (e.key === "Escape" && dragRef.current?.painting) {
        // Escape drops the marks being painted (and never leaves Rounds).
        e.preventDefault();
        e.stopImmediatePropagation();
        endDragRef.current(false);
        return;
      }
      if (k.keysOff || isEditable(e.target)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const pk = peekRef.current;
      if (pk) {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
          setPeek(null);
          return;
        }
        if (e.key === " " || e.code === "Space") {
          e.preventDefault();
          if (e.repeat) return;
          if (e.shiftKey) setPeek(null);
          return;
        }
        if (pk.sticky && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          const p = Math.min(k.layoutLen - 1, Math.max(0, pk.pos + (e.key === "ArrowRight" ? 1 : -1)));
          setPeek({ pos: p, sticky: true });
          stepRef.current(p);
        }
        return;
      }
      const t = e.target instanceof HTMLElement ? e.target : null;
      switch (e.key) {
        case " ": {
          if (t?.closest("button, a") && !k.el?.contains(t)) return;
          e.preventDefault();
          if (e.repeat) return;
          const pos = hoverPos.current >= 0 ? hoverPos.current : k.focusPos;
          if (pos >= 0 && pos < k.layoutLen) {
            hoverCb.current?.(-1);
            focusCb.current?.(itemsRef.current[pos] ?? -1);
            setPeek({ pos, sticky: e.shiftKey });
          }
          return;
        }
        case "ArrowLeft":
          e.preventDefault();
          k.moveFocus(-1, 0);
          return;
        case "ArrowRight":
          e.preventDefault();
          k.moveFocus(1, 0);
          return;
        case "ArrowUp":
          e.preventDefault();
          k.moveFocus(0, -1);
          return;
        case "ArrowDown":
          e.preventDefault();
          k.moveFocus(0, 1);
          return;
        case "PageDown":
        case "PageUp": {
          if (!k.el) return;
          e.preventDefault();
          const d = Math.max(1, k.height - k.rowH) * (e.key === "PageDown" ? 1 : -1);
          k.el.scrollTop += d;
          setScrollTop(k.el.scrollTop);
          return;
        }
        default:
      }
    };
    const up = (e: KeyboardEvent) => {
      if ((e.key === " " || e.code === "Space") && peekRef.current && !peekRef.current.sticky) {
        e.preventDefault();
        setPeek(null);
      }
    };
    const mouseUp = (e: MouseEvent) => {
      if (e.button === 1 && peekRef.current && !peekRef.current.sticky) setPeek(null);
    };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("mouseup", mouseUp);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("mouseup", mouseUp);
    };
  }, []);

  const tiles: ReactElement[] = [];
  for (let r = from; r < to; r++) {
    const row = layout[r];
    if (!row) continue;
    for (const t of row.tiles) {
      const item = items[t.index];
      const it = item === undefined ? undefined : doc.items[item];
      if (item === undefined || !it) continue;
      tiles.push(
        <Tile
          key={item}
          api={api}
          item={item}
          pos={t.index}
          path={it.path}
          name={nameOf(doc, item)}
          left={t.left + offsetX}
          top={row.top + offsetY}
          width={t.width}
          height={row.height}
          mark={pending?.has(item) ? markAfter(mode, pending.get(item) as Vote) : marks(item)}
          tier={tier}
          mode={mode}
          readOnly={readOnly}
          focused={t.index === focusPos}
          setStart={starts.has(t.index)}
          shakeAt={refused && refused.item === item ? refused.at : 0}
        />,
      );
    }
  }

  const peekItem = peek ? items[peek.pos] : undefined;
  const peekIt = peekItem === undefined ? undefined : doc.items[peekItem];
  return (
    <div className={styles.wall} data-testid="wall" data-tier={tier} data-rows={rows}>
      <div
        ref={setEl}
        className={styles.scroll}
        onScroll={onScroll}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => endDrag(false)}
        onClickCapture={(e) => {
          if (swallowClick.current) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
        data-testid="wall-scroll"
      >
        <div className={styles.canvas} style={{ height: total + offsetY }}>
          {tiles}
        </div>
      </div>
      {peek && peekItem !== undefined && peekIt && (
        <RoundsPeek
          path={peekIt.path}
          name={nameOf(doc, peekItem)}
          aspect={aspectOf(doc, peekItem)}
          mark={marks(peekItem)}
          mode={mode}
          readOnly={readOnly}
          sticky={peek.sticky}
          onHalf={(side) => api.vote(peekItem, side)}
          onClose={() => setPeek(null)}
        />
      )}
    </div>
  );
}
