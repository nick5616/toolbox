/**
 * The blueprint: plain lanes, bars and numbers, drawn like a technical drawing.
 * Canvas for the picture; while the pointer drags, only the canvas redraws.
 */
import * as React from "react";
import type * as Arrange from "@bindings/core/arrange";
import {
  DIAL_BLOOM, GAIN_MAX, GAIN_MIN, MIN_BARS, MOVE_NAMES, SNAPS,
  addPoint, copyBlocks, deleteBlocks, duplicateBlocks, isLocked, mapSelected, moveBlocks, movePoint, pasteBlocks,
  removePoint, setLoop, slip, snapBar, snapDelta, snapStep, splitAt, trimEnd, trimStart, valueAt,
  type Block, type Break, type Clipboard, type EditOutcome, type Snap, type Source,
} from "./model";
import {
  BLOCK_PAD, barAt, blocksIn, bloomFromY, bloomY, buildLanes, clampView, fitView, gainFromY, gainY, hitTest, panBy,
  partLabel, reveal, xOf, zoomAt, type Hit, type HitContext, type Lane, type LineMode, type View,
} from "./geometry";
import { RULER_H, oneShotBars, paint, paintOverview, paintRuler, readInk, type Ink, type Scene } from "./draw";
import { formatBpm, formatLength, formatPosition, spokenLength } from "./fmt";
import { Inspector } from "./Inspector";
import "./blueprint.css";

export interface BlueprintProps {
  score: Arrange.Score;
  bodies: Record<string, Arrange.Body | undefined>;
  selection: string[];
  onSelect(ids: string[]): void;
  /** "start" carries the blocks before an edit, "end" the blocks after it. */
  onChange(blocks: Arrange.Block[], phase: "start" | "move" | "end"): void;
  playheadBar: number;
  onSeek(bar: number): void;
  /** Block ids or source ids. */
  locked: string[];
  view: { from: number; to: number };
  onView(v: { from: number; to: number }): void;
  readOnly?: boolean;
  breaks?: Break[];
  /** Drawn over the timeline; give your own elements pointer-events if they need them. */
  overlay?: (xOf: (bar: number) => number) => React.ReactNode;
  /** The Bloom stages each source has grown (undefined: not known). */
  stagesOf?: (sourceId: string) => readonly string[] | undefined;
  /** Display names by source id, part id, effect id or stage. */
  names?: Record<string, string>;
  /** Given, the selection can be locked. */
  onLock?(ids: string[], locked: boolean): void;
  /** Moves the playhead without re-rendering (a LanePlayer's subscribePlayhead). */
  subscribePlayhead?(cb: (bar: number) => void): () => void;
}

/** Shared by every blueprint in the page, so blocks can be carried across. */
let clipboard: Clipboard | null = null;

type DragKind = "pending" | "move" | "slip" | "trimStart" | "trimEnd" | "fadeIn" | "fadeOut" | "point" | "line" | "marquee";

interface Drag {
  kind: DragKind;
  /** What it becomes once the pointer has moved. */
  into: DragKind;
  id: number;
  x: number;
  y: number;
  bar: number;
  hit: Hit;
  base: Block[];
  ids: Set<string>;
  keep: string[];
  started: boolean;
  next: Block[] | null;
}

const EMPTY: never[] = [];

function describe(lane: Lane, b: Block, names: Record<string, string> | undefined, locked: boolean): string {
  const name = names?.[b.source] ?? lane.source?.name ?? "Missing sound";
  const extra = [
    b.loop ? "looping" : "",
    b.reverse ? "reversed" : "",
    b.muted ? "muted" : "",
    locked ? "locked" : "",
    b.stage ? String(b.stage) : "",
    ...(b.moves ?? []).map((m) => MOVE_NAMES[m.kind] ?? m.kind),
    ...(b.effects ?? []).map((e) => e.effect),
  ].filter(Boolean);
  return [`${partLabel(lane.part, names)}, ${name}`, `bar ${formatPosition(b.bar)}`, spokenLength(b.bars), ...extra].join(", ");
}

export function Blueprint(props: BlueprintProps) {
  const { score, selection, locked, readOnly, names, stagesOf, overlay } = props;
  const blocks = (score.blocks ?? EMPTY) as Block[];
  const [mode, setMode] = React.useState<LineMode>("level");
  const [snap, setSnap] = React.useState<Snap>("beat");
  const [cursor, setCursor] = React.useState("");
  const [note, setNote] = React.useState("");
  const [focused, setFocused] = React.useState(false);
  const [box, setBox] = React.useState({ w: 800, h: 300, bar: 0 });

  const root = React.useRef<HTMLDivElement>(null);
  const scroller = React.useRef<HTMLDivElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const ruler = React.useRef<HTMLCanvasElement>(null);
  const overview = React.useRef<HTMLCanvasElement>(null);
  const head = React.useRef<HTMLDivElement>(null);
  const inspector = React.useRef<HTMLDivElement>(null);
  const uid = React.useId();

  const sources = React.useMemo(() => new Map<string, Source>((score.sources ?? []).map((s) => [s.id, s])), [score.sources]);
  const lanes = React.useMemo(() => buildLanes(score, blocks), [score.sources, blocks]);
  const total = React.useMemo(() => Math.max(1, score.bars, ...blocks.map((b) => b.bar + b.bars)), [score.bars, blocks]);
  const lockedSet = React.useMemo(() => new Set(locked), [locked]);
  const selected = React.useMemo(() => new Set(selection), [selection]);
  const picked = React.useMemo(() => blocks.filter((b) => selected.has(b.id)), [blocks, selected]);
  const laneH = lanes.length ? Math.round(Math.min(88, Math.max(48, box.h / lanes.length))) : 56;

  const view = React.useRef<View>(props.view);
  const seen = React.useRef(props.view);
  if (seen.current.from !== props.view.from || seen.current.to !== props.view.to) {
    seen.current = props.view;
    view.current = props.view.to > props.view.from ? props.view : fitView(total);
  }

  const drag = React.useRef<Drag | null>(null);
  const preview = React.useRef<{ lanes: Lane[] } | null>(null);
  const marquee = React.useRef<Scene["marquee"]>(null);
  const selectionNow = React.useRef(selected);
  selectionNow.current = selected;
  const ink = React.useRef<Ink | null>(null);
  const frame = React.useRef(0);
  const playhead = React.useRef(props.playheadBar);
  const pointerBar = React.useRef<number | null>(null);
  const latest = React.useRef({ props, lanes, sources, total, lockedSet, selected, laneH, mode, snap, cursor, focused, box, blocks });
  latest.current = { props, lanes, sources, total, lockedSet, selected, laneH, mode, snap, cursor, focused, box, blocks };

  const osb = React.useCallback((id: string) => oneShotBars(latest.current.sources.get(id), latest.current.props.bodies[id], latest.current.props.score.tempoBpm), []);

  const placeHead = React.useCallback(() => {
    const el = head.current;
    if (!el) return;
    const x = xOf(view.current, latest.current.box.w, playhead.current);
    el.style.transform = `translateX(${Math.round(x * 2) / 2}px)`;
    el.style.visibility = x < -1 || x > latest.current.box.w + 1 ? "hidden" : "visible";
  }, []);

  const drawNow = React.useCallback(() => {
    frame.current = 0;
    const s = latest.current;
    const el = root.current;
    if (!el) return;
    ink.current ??= readInk(el);
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const prepare = (c: HTMLCanvasElement | null, w: number, h: number) => {
      const ctx = c?.getContext("2d");
      if (!c || !ctx || w <= 0 || h <= 0) return null;
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (c.width !== pw || c.height !== ph) {
        c.width = pw;
        c.height = ph;
        c.style.width = `${w}px`;
        c.style.height = `${h}px`;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return ctx;
    };
    const shown = preview.current?.lanes ?? s.lanes;
    const width = s.box.w;
    const main = prepare(canvas.current, width, s.box.h);
    if (main) {
      paint(main, {
        lanes: shown,
        sources: s.sources,
        bodies: s.props.bodies,
        tempo: s.props.score.tempoBpm,
        bars: s.props.score.bars,
        view: view.current,
        width,
        laneH: s.laneH,
        top: scroller.current?.scrollTop ?? 0,
        height: s.box.h,
        selected: selectionNow.current,
        locked: s.lockedSet,
        cursor: s.cursor,
        focused: s.focused,
        mode: s.mode,
        breaks: s.props.breaks ?? EMPTY,
        stagesOf: s.props.stagesOf,
        names: s.props.names,
        marquee: marquee.current,
        dpr,
        keep: !!preview.current,
      }, ink.current);
    }
    const rc = prepare(ruler.current, width, RULER_H);
    if (rc) paintRuler(rc, { view: view.current, width, bars: s.props.score.bars, breaks: s.props.breaks ?? EMPTY, sections: s.props.score.sections ?? EMPTY }, ink.current);
    const ow = overview.current?.parentElement?.clientWidth ?? 0;
    const oc = prepare(overview.current, ow, 22);
    if (oc) paintOverview(oc, shown, Math.max(s.total, view.current.to), view.current, ow, 22, ink.current, playhead.current);
    placeHead();
  }, [placeHead]);

  const redraw = React.useCallback(() => {
    if (!frame.current) frame.current = requestAnimationFrame(drawNow);
  }, [drawNow]);
  React.useEffect(() => () => cancelAnimationFrame(frame.current), []);
  React.useLayoutEffect(() => {
    redraw();
  });

  React.useEffect(() => {
    playhead.current = props.playheadBar;
    placeHead();
  }, [props.playheadBar, placeHead]);
  const subscribe = props.subscribePlayhead;
  React.useEffect(
    () =>
      subscribe?.((bar) => {
        playhead.current = bar;
        placeHead();
      }),
    [subscribe, placeHead],
  );

  // Size, theme and fonts.
  React.useEffect(() => {
    const sc = scroller.current;
    const g = grid.current;
    if (!sc || !g) return;
    const measure = () => {
      const w = g.clientWidth || 800;
      const h = sc.clientHeight || 300;
      const bar = sc.offsetWidth - sc.clientWidth;
      setBox((b) => (b.w === w && b.h === h && b.bar === bar ? b : { w, h, bar }));
      redraw();
    };
    measure();
    const restyle = () => {
      ink.current = null;
      redraw();
    };
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    ro?.observe(sc);
    ro?.observe(g);
    const mo = new MutationObserver(restyle);
    for (let el: Element | null = root.current; el; el = el.parentElement) mo.observe(el, { attributes: true, attributeFilter: ["data-theme", "data-design", "class", "style"] });
    void document.fonts?.ready.then(restyle);
    return () => {
      ro?.disconnect();
      mo.disconnect();
    };
  }, [redraw]);

  const emitted = React.useRef(0);
  const setView = React.useCallback(
    (v: View) => {
      view.current = v;
      redraw();
      // The parent hears at most once per frame (the drawing doesn't wait for it).
      if (!emitted.current) {
        emitted.current = requestAnimationFrame(() => {
          emitted.current = 0;
          latest.current.props.onView({ ...view.current });
        });
      }
    },
    [redraw],
  );
  React.useEffect(() => () => cancelAnimationFrame(emitted.current), []);

  // A view that makes no sense yet (0..0) shows the whole piece.
  React.useEffect(() => {
    if (!(props.view.to > props.view.from)) setView(fitView(total));
  }, [props.view.from, props.view.to, total, setView]);

  // Wheel: Ctrl zooms (a pinch arrives that way), sideways pans, up and down scroll the lanes.
  React.useEffect(() => {
    const el = root.current?.querySelector<HTMLElement>(".bp-time");
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const g = grid.current;
      const sc = scroller.current;
      if (!g || !sc || (e.target instanceof Element && e.target.closest(".bp-names"))) return;
      const w = latest.current.box.w;
      const unit = e.deltaMode === 1 ? 24 : 1;
      const dx = e.deltaX * unit;
      const dy = e.deltaY * unit;
      const v = view.current;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const x = e.clientX - g.getBoundingClientRect().left;
        setView(zoomAt(v, barAt(v, w, x), Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.006), latest.current.total));
        return;
      }
      const sideways = e.shiftKey || Math.abs(dx) > Math.abs(dy);
      if (sideways || sc.scrollHeight <= sc.clientHeight) {
        e.preventDefault();
        setView(panBy(v, ((Math.abs(dx) > Math.abs(dy) ? dx : dy) / w) * (v.to - v.from), latest.current.total));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [setView]);

  // ---------- edits ----------

  const select = (ids: string[]) => {
    selectionNow.current = new Set(ids);
    latest.current.props.onSelect(ids);
    redraw();
  };

  const emit = (next: Block[]) => {
    const { props: p, blocks: now } = latest.current;
    if (p.readOnly) return;
    if (next.length === now.length && next.every((b, i) => b === now[i])) return;
    p.onChange(now, "start");
    p.onChange(next, "end");
  };

  const apply = (o: EditOutcome) => {
    if (latest.current.props.readOnly) return;
    emit(o.blocks);
    if (o.selection.length) select(o.selection);
    setNote(o.reason ?? "");
  };

  const edit = (fn: (b: Block) => Block) => emit(mapSelected(latest.current.blocks, selectionNow.current, latest.current.lockedSet, fn));

  const split = (at: number) => {
    const s = latest.current;
    apply(splitAt(s.blocks, selectionNow.current, at, s.sources, s.lockedSet, osb));
  };
  const duplicate = () => apply(duplicateBlocks(latest.current.blocks, selectionNow.current));
  const remove = () => {
    const s = latest.current;
    emit(deleteBlocks(s.blocks, selectionNow.current, s.lockedSet));
    select([...selectionNow.current].filter((id) => s.blocks.some((b) => b.id === id && isLocked(b, s.lockedSet))));
  };
  const allOf = (get: (b: Block) => boolean) => {
    const list = latest.current.blocks.filter((b) => selectionNow.current.has(b.id));
    return list.length > 0 && list.every(get);
  };
  const toggleMute = () => {
    const on = !allOf((b) => b.muted);
    edit((b) => ({ ...b, muted: on }));
  };
  const toggleLoop = () => {
    const on = !allOf((b) => b.loop);
    edit((b) => setLoop(b, latest.current.sources.get(b.source), on));
  };
  const toggleReverse = () => {
    const on = !allOf((b) => b.reverse);
    edit((b) => ({ ...b, reverse: on }));
  };
  const toggleLock = () => {
    const s = latest.current;
    if (!s.props.onLock || s.props.readOnly || !selectionNow.current.size) return;
    s.props.onLock([...selectionNow.current], !allOf((b) => isLocked(b, s.lockedSet)));
  };
  const zoom = (factor: number) => {
    const v = view.current;
    const head = playhead.current;
    const at = head > v.from && head < v.to ? head : (v.from + v.to) / 2;
    setView(zoomAt(v, at, factor, latest.current.total));
  };

  // ---------- pointer ----------

  const context = (): HitContext => {
    const s = latest.current;
    return { lanes: preview.current?.lanes ?? s.lanes, laneH: s.laneH, view: view.current, width: s.box.w, mode: s.mode, selected: selectionNow.current };
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = grid.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const touches = React.useRef(new Map<number, number>());

  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const { x, y } = local(e);
    if (e.pointerType === "touch") {
      touches.current.set(e.pointerId, x);
      if (touches.current.size > 1) {
        finish(true);
        return;
      }
    }
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const s = latest.current;
    const c = context();
    const hit = hitTest(c, x, y);
    const base: Drag = { kind: "pending", into: "marquee", id: e.pointerId, x, y, bar: barAt(view.current, s.box.w, x), hit, base: s.blocks, ids: new Set(), keep: [], started: false, next: null };
    setNote("");
    const b = hit.block;
    if (!b) {
      const keep = e.shiftKey ? [...selectionNow.current] : [];
      drag.current = { ...base, keep };
      if (!e.shiftKey && selectionNow.current.size) select([]);
      return;
    }
    setCursor(b.id);
    const frozen = s.props.readOnly || isLocked(b, s.lockedSet);
    if (e.shiftKey) {
      const next = new Set(selectionNow.current);
      if (next.has(b.id)) next.delete(b.id);
      else next.add(b.id);
      select([...next]);
      return;
    }
    if (hit.zone === "point" && e.altKey && !frozen) {
      const key = s.mode === "level" ? "gain" : "bloom";
      emit(s.blocks.map((q) => (q.id === b.id ? { ...q, [key]: removePoint(q[key], hit.point) } : q)));
      select([b.id]);
      return;
    }
    const wasSelected = selectionNow.current.has(b.id);
    if (!wasSelected) select([b.id]);
    const ids = new Set([...selectionNow.current].filter((id) => !s.blocks.some((q) => q.id === id && isLocked(q, s.lockedSet))));
    if (frozen) return;
    const into: DragKind = hit.zone === "body" ? (e.ctrlKey || e.metaKey ? "slip" : "move") : hit.zone;
    drag.current = { ...base, into, ids, keep: wasSelected ? [b.id] : [] };
  };

  const dragged = (d: Drag, x: number, y: number, free: boolean): Block[] => {
    const s = latest.current;
    const snapping: Snap = free ? "off" : s.snap;
    const b = d.hit.block!;
    const delta = barAt(view.current, s.box.w, x) - d.bar;
    const each = (fn: (q: Block) => Block) => d.base.map((q) => (d.ids.has(q.id) ? fn(q) : q));
    const src = (q: Block) => s.sources.get(q.source);
    const h = s.laneH - BLOCK_PAD * 2;
    const top = d.hit.lane * s.laneH + BLOCK_PAD - 0;
    switch (d.kind) {
      case "move":
        return moveBlocks(d.base, d.ids, snapDelta(b.bar, delta, snapping));
      case "slip":
        return each((q) => slip(q, src(q), snapBar(delta, snapping)));
      case "trimStart": {
        const by = snapDelta(b.bar, delta, snapping);
        return each((q) => trimStart(q, src(q), q.bar + by, osb(q.source)));
      }
      case "trimEnd": {
        const by = snapDelta(b.bar + b.bars, delta, snapping);
        return each((q) => trimEnd(q, src(q), q.bar + Math.max(snapping === "off" ? MIN_BARS : Math.min(q.bars, snapStep(snapping)), q.bars + by), osb(q.source)));
      }
      case "fadeIn":
      case "fadeOut": {
        const key = d.kind;
        const sign = key === "fadeIn" ? 1 : -1;
        const to = snapBar(Math.max(0, b[key] + sign * delta), snapping);
        return each((q) => ({ ...q, [key]: Math.min(q.bars, to) }));
      }
      case "point": {
        const key = s.mode === "level" ? "gain" : "bloom";
        const at = snapBar(b.bar + (b[key]![d.hit.point]!.at + delta), snapping) - b.bar;
        const v = s.mode === "level"
          ? Math.min(GAIN_MAX, Math.max(GAIN_MIN, Math.round((gainFromY(y - top, h) - b.gainDb) * 2) / 2))
          : free ? bloomFromY(y - top, h) : Math.round(bloomFromY(y - top, h) * 4) / 4;
        return d.base.map((q) => (q.id === b.id ? { ...q, [key]: movePoint(q[key], d.hit.point, at, v, q.bars) } : q));
      }
      case "line": {
        if (s.mode === "level") {
          const before = gainY(b.gainDb, h);
          const by = gainFromY(before + (y - d.y), h) - b.gainDb;
          return each((q) => ({ ...q, gainDb: Math.min(GAIN_MAX, Math.max(GAIN_MIN, Math.round((q.gainDb + by) * 2) / 2)) }));
        }
        const at = d.bar - b.bar;
        const by = bloomFromY(bloomY(valueAt(b.bloom, at, DIAL_BLOOM), h) + (y - d.y), h) - valueAt(b.bloom, at, DIAL_BLOOM);
        const q4 = (v: number) => Math.round(Math.min(4, Math.max(0, v)) * 4) / 4;
        return each((q) => ({ ...q, bloom: q.bloom?.length ? q.bloom.map((p) => ({ at: p.at, v: q4(p.v + by) })) : [{ at: 0, v: q4(DIAL_BLOOM + by) }] }));
      }
      default:
        return d.base;
    }
  };

  const pending = React.useRef<{ x: number; y: number; alt: boolean } | null>(null);
  const moving = React.useRef(0);

  /** The drag, once a frame. */
  const step = () => {
    moving.current = 0;
    const d = drag.current;
    const at = pending.current;
    if (!d || !at || !d.started) return;
    const s = latest.current;
    if (d.kind === "marquee") {
      marquee.current = { x0: d.x, y0: d.y, x1: at.x, y1: at.y };
      selectionNow.current = new Set([...d.keep, ...blocksIn(context(), d.x, d.y, at.x, at.y)]);
    } else {
      d.next = dragged(d, at.x, at.y, at.alt);
      preview.current = { lanes: buildLanes(s.props.score, d.next) };
      s.props.onChange(d.next, "move");
    }
    // Next frame, so a parent that re-renders on "move" costs one drawing, not two.
    redraw();
  };

  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!grid.current) return;
    const { x, y } = local(e);
    const s = latest.current;
    pointerBar.current = barAt(view.current, s.box.w, x);
    if (e.pointerType === "touch" && touches.current.size > 1 && touches.current.has(e.pointerId)) {
      const [a0, b0] = [...touches.current.values()] as [number, number];
      touches.current.set(e.pointerId, x);
      const [a1, b1] = [...touches.current.values()] as [number, number];
      const v = view.current;
      const mid = barAt(v, s.box.w, (a0 + b0) / 2);
      const zoomed = zoomAt(v, mid, Math.max(8, Math.abs(a1 - b1)) / Math.max(8, Math.abs(a0 - b0)), s.total);
      setView(panBy(zoomed, (((a0 + b0 - a1 - b1) / 2) / s.box.w) * (zoomed.to - zoomed.from), s.total));
      return;
    }
    const d = drag.current;
    if (!d) {
      const hit = hitTest(context(), x, y);
      const cur = !hit.block ? "default"
        : hit.zone === "trimStart" || hit.zone === "trimEnd" || hit.zone === "fadeIn" || hit.zone === "fadeOut" ? "ew-resize"
        : hit.zone === "point" ? "move" : hit.zone === "line" ? "ns-resize" : "grab";
      if (grid.current.style.cursor !== cur) grid.current.style.cursor = s.props.readOnly ? "default" : cur;
      return;
    }
    if (e.pointerId !== d.id) return;
    if (!d.started) {
      if (Math.abs(x - d.x) < 3 && Math.abs(y - d.y) < 3) return;
      d.started = true;
      d.kind = d.into;
      if (d.kind !== "marquee") {
        s.props.onChange(d.base, "start");
        grid.current.style.cursor = d.kind === "move" || d.kind === "slip" ? "grabbing" : grid.current.style.cursor;
      }
    }
    pending.current = { x, y, alt: e.altKey };
    moving.current ||= requestAnimationFrame(step);
  };

  const finish = (cancel: boolean) => {
    const d = drag.current;
    if (!d) return;
    if (moving.current) {
      cancelAnimationFrame(moving.current);
      if (!cancel) step();
    }
    moving.current = 0;
    drag.current = null;
    pending.current = null;
    preview.current = null;
    marquee.current = null;
    const p = latest.current.props;
    if (!d.started) {
      // A plain click on one of several keeps just that one.
      if (!cancel && d.keep.length === 1 && d.into !== "marquee" && selectionNow.current.size > 1) select(d.keep);
    } else if (d.kind === "marquee") {
      select([...selectionNow.current]);
    } else {
      p.onChange(cancel ? d.base : (d.next ?? d.base), "end");
    }
    redraw();
  };

  const onUp = (e: React.PointerEvent) => {
    touches.current.delete(e.pointerId);
    if (drag.current?.id === e.pointerId) finish(e.type === "pointercancel");
  };

  const onDouble = (e: React.MouseEvent) => {
    const { x, y } = local(e);
    const s = latest.current;
    const hit = hitTest(context(), x, y);
    const b = hit.block;
    const bar = barAt(view.current, s.box.w, x);
    if (!b) {
      s.props.onSeek(Math.max(0, snapBar(bar, s.snap)));
      return;
    }
    if (s.props.readOnly || isLocked(b, s.lockedSet) || hit.zone === "point") return;
    const at = Math.min(b.bars, Math.max(0, snapBar(bar, e.altKey ? "off" : s.snap) - b.bar));
    const h = s.laneH - BLOCK_PAD * 2;
    const yy = y - hit.lane * s.laneH - BLOCK_PAD;
    const key = s.mode === "level" ? "gain" : "bloom";
    const v = s.mode === "level" ? Math.round((gainFromY(yy, h) - b.gainDb) * 2) / 2 : Math.round(bloomFromY(yy, h) * 4) / 4;
    emit(s.blocks.map((q) => (q.id === b.id ? { ...q, [key]: addPoint(q[key], at, v) } : q)));
  };

  // Ruler: click or drag to move the playhead.
  const scrub = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const s = latest.current;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    s.props.onSeek(Math.max(0, snapBar(barAt(view.current, s.box.w, x), e.altKey ? "off" : s.snap)));
  };

  // Overview: the window on the whole piece.
  const pan = (e: React.PointerEvent<HTMLCanvasElement>, grab: boolean) => {
    const s = latest.current;
    const r = e.currentTarget.getBoundingClientRect();
    const v = view.current;
    const all = Math.max(s.total, v.to);
    const bar = ((e.clientX - r.left) / Math.max(1, r.width)) * all;
    const span = v.to - v.from;
    if (grab) grabbed.current = bar >= v.from && bar <= v.to ? bar - v.from : span / 2;
    setView(clampView({ from: bar - grabbed.current, to: bar - grabbed.current + span }, s.total));
  };
  const grabbed = React.useRef(0);

  // ---------- keyboard ----------

  const where = (id: string): [number, number] => {
    for (let i = 0; i < lanes.length; i++) {
      const k = lanes[i]!.blocks.findIndex((b) => b.id === id);
      if (k >= 0) return [i, k];
    }
    return [-1, -1];
  };
  const goTo = (lane: number, block: Block, extend: boolean) => {
    setCursor(block.id);
    select(extend ? [...new Set([...selectionNow.current, block.id])] : [block.id]);
    const v = view.current;
    if (block.bar < v.from || block.bar >= v.to) setView(reveal(v, block.bar, total));
    const sc = scroller.current;
    if (sc) {
      if (lane * laneH < sc.scrollTop) sc.scrollTop = lane * laneH;
      else if ((lane + 1) * laneH > sc.scrollTop + sc.clientHeight) sc.scrollTop = (lane + 1) * laneH - sc.clientHeight;
    }
  };
  const navigate = (dx: number, dy: number, extend: boolean) => {
    const [li, bi] = where(cursor);
    if (li < 0) {
      const i = lanes.findIndex((l) => l.blocks.length);
      if (i >= 0) goTo(i, lanes[i]!.blocks[0]!, extend);
      return;
    }
    if (dx) {
      const next = lanes[li]!.blocks[bi + dx];
      if (next) goTo(li, next, extend);
      return;
    }
    const now = lanes[li]!.blocks[bi]!;
    for (let i = li + dy; i >= 0 && i < lanes.length; i += dy) {
      const list = lanes[i]!.blocks;
      if (!list.length) continue;
      const near = list.reduce((a, b) => (Math.abs(b.bar - now.bar) < Math.abs(a.bar - now.bar) ? b : a));
      goTo(i, near, extend);
      return;
    }
  };

  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const by = e.altKey ? 1 / 64 : snapStep(snap);
    const ids = selectionNow.current;
    const used = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const src = (b: Block) => sources.get(b.source);
    const move = (d: number) => {
      const next = moveBlocks(blocks, new Set([...ids].filter((id) => !blocks.some((b) => b.id === id && isLocked(b, lockedSet)))), d);
      emit(next);
      const b = next.find((q) => ids.has(q.id));
      if (b) setNote(`Bar ${formatPosition(b.bar)}`);
    };
    if (k === "Escape") {
      if (drag.current) finish(true);
      else if (ids.size) select([]);
      else return;
      return used();
    }
    if (mod) {
      if (k === "ArrowLeft" || k === "ArrowRight") {
        const d = (k === "ArrowRight" ? 1 : -1) * by;
        if (e.shiftKey) edit((b) => trimEnd(b, src(b), b.bar + Math.max(MIN_BARS, b.bars + d), osb(b.source)));
        else move(d);
      } else if (k === "a") select(blocks.map((b) => b.id));
      else if (k === "c" || k === "x") {
        const c = copyBlocks(blocks, ids);
        if (!c) return;
        clipboard = c;
        setNote(`Copied ${c.blocks.length === 1 ? "1 block" : `${c.blocks.length} blocks`}`);
        if (k === "x") remove();
      } else if (k === "v") {
        if (clipboard) apply(pasteBlocks(blocks, clipboard, snapBar(playhead.current, snap)));
      } else if (k === "d") duplicate();
      else return;
      return used();
    }
    switch (k) {
      case "ArrowLeft": navigate(-1, 0, e.shiftKey); break;
      case "ArrowRight": navigate(1, 0, e.shiftKey); break;
      case "ArrowUp": navigate(0, -1, e.shiftKey); break;
      case "ArrowDown": navigate(0, 1, e.shiftKey); break;
      case "Home":
      case "End": {
        const li = Math.max(0, where(cursor)[0]);
        const list = lanes[li]?.blocks;
        if (list?.length) goTo(li, list[k === "Home" ? 0 : list.length - 1]!, e.shiftKey);
        break;
      }
      case "PageUp":
      case "PageDown": setView(panBy(view.current, (k === "PageDown" ? 0.8 : -0.8) * (view.current.to - view.current.from), total)); break;
      case "Delete":
      case "Backspace": remove(); break;
      case "Enter": inspector.current?.querySelector("input")?.focus(); break;
      case "s": split(e.shiftKey ? snapBar(pointerBar.current ?? playhead.current, snap) : playhead.current); break;
      case "d": duplicate(); break;
      case "l": toggleLoop(); break;
      case "r": toggleReverse(); break;
      case "m": toggleMute(); break;
      case "k": toggleLock(); break;
      case "e": setMode((m) => (m === "level" ? "bloom" : "level")); break;
      case "n": setSnap((s) => SNAPS[(SNAPS.indexOf(s) + 1) % SNAPS.length]!); break;
      case ",": edit((b) => slip(b, src(b), -by)); break;
      case ".": edit((b) => slip(b, src(b), by)); break;
      case "[": edit((b) => (playhead.current < b.bar + b.bars ? trimStart(b, src(b), playhead.current, osb(b.source)) : b)); break;
      case "]": edit((b) => (playhead.current > b.bar ? trimEnd(b, src(b), playhead.current, osb(b.source)) : b)); break;
      case "=":
      case "+": zoom(1.4); break;
      case "-": zoom(1 / 1.4); break;
      case "0":
      case "\\": setView(fitView(total)); break;
      default: return;
    }
    used();
  };

  // ---------- render ----------

  const breaks = props.breaks ?? EMPTY;
  const cursorAt = where(cursor);
  const cursorLane = lanes[cursorAt[0]];
  const spoken = cursorLane ? cursorLane.blocks.slice(Math.max(0, cursorAt[1] - 20), cursorAt[1] + 21) : [];
  const optionId = (id: string) => `${uid}-${id}`;
  const none = !picked.length;
  const frozen = readOnly || none;
  const tool = (label: string, tip: string, kbd: string, run: () => void, disabled: boolean, pressed?: boolean) => (
    <button type="button" className="bp-btn" data-tip={tip} data-tip-kbd={kbd} aria-pressed={pressed} disabled={disabled} onClick={run}>
      {label}
    </button>
  );
  const choice = <T extends string>(label: string, value: T, set: (v: T) => void, options: ReadonlyArray<[T, string]>, tip: string) => (
    <div className="bp-choice" role="group" aria-label={label} data-tip={tip}>
      <span>{label}</span>
      {options.map(([v, text]) => (
        <button key={v} type="button" className="bp-btn" aria-pressed={value === v} onClick={() => set(v)}>{text}</button>
      ))}
    </div>
  );
  const xNow = (bar: number) => xOf(view.current, box.w, bar);

  return (
    <div className="bp" ref={root}>
      <div className="bp-tools" role="toolbar" aria-label="Blueprint">
        {choice("Line", mode, setMode, [["level", "Level"], ["bloom", "Bloom"]], "Which line the pointer draws (E)")}
        {choice("Snap", snap, setSnap, [["bar", "Bar"], ["beat", "Beat"], ["off", "Off"]], "Hold Alt to ignore it (N)")}
        {!readOnly && (
          <div className="bp-choice">
            {tool("Split", "Cut at the playhead", "S", () => split(playhead.current), !blocks.length)}
            {tool("Duplicate", "Copy the selection after itself", "D", duplicate, frozen)}
            {tool("Delete", "Remove the selection", "Delete", remove, frozen)}
          </div>
        )}
        <span className="bp-grow" />
        <div className="bp-choice" role="group" aria-label="Zoom">
          {tool("−", "Zoom out (Ctrl+wheel)", "-", () => zoom(1 / 1.4), false)}
          {tool("Fit", "Show the whole piece", "0", () => setView(fitView(total)), false)}
          {tool("+", "Zoom in (Ctrl+wheel)", "=", () => zoom(1.4), false)}
        </div>
      </div>

      <div className="bp-time">
        <div className="bp-head" style={{ paddingRight: box.bar }}>
          <div className="bp-corner">BAR</div>
          <canvas ref={ruler} className="bp-ruler" aria-label="Ruler: click to move the playhead"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              scrub(e);
            }}
            onPointerMove={(e) => e.buttons === 1 && scrub(e)} />
        </div>
        <div className="bp-scroll" ref={scroller} onScroll={() => {
          cancelAnimationFrame(frame.current);
          drawNow();
        }}>
          <div className="bp-names">
            {lanes.map((l) => {
              const name = (l.source && (names?.[l.sourceId] ?? l.source.name)) || "Missing sound";
              const muted = l.blocks.length > 0 && l.blocks.every((b) => b.muted);
              const free = l.blocks.filter((b) => !isLocked(b, lockedSet));
              const lock = lockedSet.has(l.sourceId) || (l.blocks.length > 0 && !free.length);
              return (
                <div key={l.key} className="bp-lane" style={{ height: laneH }} data-first={l.first || undefined} data-muted={muted || undefined}>
                  <span className="bp-lane-part">{l.first ? partLabel(l.part, names) : ""}</span>
                  <span className="bp-lane-name" title={name}>{name}</span>
                  <span className="bp-lane-keys">
                    <button type="button" className="bp-key" aria-pressed={muted} aria-label={`Mute ${name}`} data-tip="Mute every block in this lane" disabled={readOnly || !free.length}
                      onClick={() => emit(blocks.map((b) => (free.includes(b) ? { ...b, muted: !muted } : b)))}>M</button>
                    {props.onLock && (
                      <button type="button" className="bp-key" aria-pressed={lock} aria-label={`Lock ${name}`} data-tip="Lock every block in this lane" disabled={readOnly || !l.blocks.length}
                        onClick={() => props.onLock?.(l.blocks.map((b) => b.id), !lock)}>L</button>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="bp-grid" ref={grid} style={{ height: Math.max(box.h, lanes.length * laneH + 1) }}
            tabIndex={0} role="listbox" aria-multiselectable="true"
            aria-label="Lanes. Arrows move between blocks, Ctrl and arrows move them, S splits, Enter types numbers."
            aria-activedescendant={cursorLane ? optionId(cursor) : undefined}
            onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
            onKeyDown={onKey} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onDoubleClick={onDouble}
            onPointerLeave={() => (pointerBar.current = null)}>
            <canvas ref={canvas} className="bp-canvas" aria-hidden="true" />
            <div className="bp-sr">
              {spoken.map((b) => (
                <div key={b.id} id={optionId(b.id)} role="option" aria-selected={selected.has(b.id)}>
                  {describe(cursorLane!, b, names, isLocked(b, lockedSet))}
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="bp-over" style={{ width: box.w }}>
          <div className="bp-playhead" ref={head} />
          {overlay && <div className="bp-overlay">{overlay(xNow)}</div>}
        </div>
      </div>

      <div className="bp-foot-row">
        <div className="bp-corner">ALL</div>
        <div className="bp-overview">
          <canvas ref={overview} role="scrollbar" tabIndex={0} aria-label="Scroll the piece" aria-controls={uid} aria-orientation="horizontal"
            aria-valuemin={1} aria-valuemax={Math.round(total) + 1} aria-valuenow={Math.round(view.current.from) + 1}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture?.(e.pointerId);
              pan(e, true);
            }}
            onPointerMove={(e) => e.buttons === 1 && pan(e, false)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              e.stopPropagation();
              setView(panBy(view.current, (e.key === "ArrowRight" ? 0.25 : -0.25) * (view.current.to - view.current.from), total));
            }} />
        </div>
      </div>

      {breaks.length > 0 && (
        <ol className="bp-breaks" aria-label="Broken promises">
          {breaks.map((b, i) => (
            <li key={i}>
              <button type="button" onClick={() => {
                setView(reveal(view.current, b.bar, total));
                if (b.blocks?.length) select(b.blocks);
                props.onSeek(b.bar);
              }}>
                <b aria-hidden="true">△{i + 1}</b> {b.message} <span>bar {formatPosition(b.bar)}</span>
              </button>
            </li>
          ))}
        </ol>
      )}

      <div className="bp-foot" id={uid} ref={inspector}>
        {picked.length > 0 ? (
          <Inspector selected={picked} all={blocks} sources={sources} mode={mode} locked={lockedSet} readOnly={readOnly} names={names} stagesOf={stagesOf} oneShotBars={osb} edit={edit} onLock={props.onLock} />
        ) : (
          <dl className="bp-title">
            <div><dt>Tempo</dt><dd>{formatBpm(score.tempoBpm)}</dd></div>
            <div><dt>Key</dt><dd>{score.key || "none"}</dd></div>
            <div><dt>Length</dt><dd>{formatLength(score.bars)} bars</dd></div>
            <div><dt>Blocks</dt><dd>{blocks.length}</dd></div>
            <div className="bp-title-note"><dt>Note</dt><dd>{blocks.length ? "Pick a block to read its numbers." : "Nothing drawn yet."}</dd></div>
          </dl>
        )}
      </div>
      <div className="bp-note" role="status" aria-live="polite">{note}</div>
    </div>
  );
}
