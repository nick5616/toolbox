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
import { markWord, voteFor, type WallMode } from "../rounds/marks";
import { RoundsPeek } from "../rounds/RoundsPeek";
import { anchorAfterResize, justify, rowHeightFor, rowOf, tierFor, totalHeight, visibleRange, type Row } from "./layout";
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
  vote: (item: number, side: "left" | "right") => void;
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
  const label = mode === "keep" ? ["Keep", "Cut"] : ["Like", "Dislike"];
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
      data-liked={mode === "like" && mark === 1 ? "" : undefined}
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
      {on && mode === "like" && (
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
          <button type="button" tabIndex={-1} className={`${styles.half} ${styles.halfLeft}`} aria-label={`${label[0]} ${name}`} aria-pressed={on} onClick={() => api.vote(item, "left")}>
            <Icon name="heart" size={28} />
          </button>
          <button type="button" tabIndex={-1} className={`${styles.half} ${styles.halfRight}`} aria-label={`${label[1]} ${name}`} aria-pressed={dimmed} onClick={() => api.vote(item, "right")}>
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

export function Wall({ items, doc, marks, mode, rows, widthScale = 1, center = false, onVote, onSeen, setStarts, focusItem, onTopItemChange, sessionId, readOnly = false, keysOff = false, refused = null, onHover, onFocusItem, onZoom }: WallProps) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const { width, height } = useElementSize(el);
  const [scrollTop, setScrollTop] = useState(0);
  const [focusPos, setFocusPos] = useState(() => Math.max(0, focusItem === undefined ? 0 : items.indexOf(focusItem)));
  const [peek, setPeek] = useState<{ pos: number; sticky: boolean } | null>(null);
  const hoverPos = useRef(-1);
  const byKeys = useRef(false);

  const aspects = useMemo(() => items.map((i) => aspectOf(doc, i)), [items, doc]);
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
      vote: (item, side) => {
        const v = voteFor(modeRef.current, side, marksRef.current(item));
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
          mark={marks(item)}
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
      <div ref={setEl} className={styles.scroll} onScroll={onScroll} data-testid="wall-scroll">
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
