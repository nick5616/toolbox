/**
 * The press bed: every stem of every song as a lane across the print's time,
 * to compose on with the mouse. Sections and who sits in them on top, the
 * pattern and loose sounds underneath.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { factor, inkHex, rowsOf, trackIndex, type Block as Data, type Group, type Print, type Row } from "../model";
import * as E from "../edit";
import { seatOf, SEATS } from "../sections";
import { useOverprint, type Session } from "../session";
import { BedContext, HEAD, position, type BedApi, type Grab, type Item, type Lines } from "./bed";
import { Lane, type Offer } from "./Lane";
import { LaneMenu } from "./LaneMenu";
import { PatternLanes } from "./PatternLanes";
import { SectionStrip } from "./SectionStrip";
import s from "./Bed.module.css";
import o from "./Overprint.module.css";

interface Gesture {
  kind: Grab | "sweep";
  block?: Data;
  ids: string[];
  source: string;
  x: number;
  y: number;
  x2: number;
  y2: number;
  /** Where in the print the press was, in bars. */
  bar: number;
  moved: boolean;
  copy: boolean;
  add: boolean;
  free: boolean;
  stem: string;
}

let clipboard: Data[] = [];

const near = (v: number, list: number[], within: number): number => list.reduce((best, x) => (Math.abs(x - v) < within && Math.abs(x - v) < Math.abs(best - v) ? x : best), Infinity);

/** The print as a drag leaves it. */
function dragged(base: Print, g: Gesture, px: number, snap: E.Snap, lines: (source: string) => Lines, lengthOf: E.LengthOf): Print {
  const b = g.block;
  if (!b || !g.moved) return base;
  let n = 0;
  const uid = () => `${g.stem}-${n++}`;
  const d = (g.x2 - g.x) / px;
  const how: E.Snap = g.free ? "off" : snap;
  const lead = E.leadOf(b, lines(b.source));
  switch (g.kind) {
    case "move": {
      const by = E.snapBar(b.bar + d, how, lead) - b.bar;
      if (!g.copy) return E.moveBlocks(base, g.ids, by, uid, lengthOf);
      if (Math.abs(by) < E.EPS) return base;
      return E.copyBlocks(base, base.blocks.filter((x) => g.ids.includes(x.id)), by, uid, lengthOf).print;
    }
    case "slip": {
      // the block stays; the sound slides, a first word landing on the beat
      const by = how === "words" && lead > 0 ? E.snapBar(b.bar + lead + d, "beat") - b.bar - lead : E.snapBar(d, how === "words" ? "quarter" : how);
      return E.slip(base, g.ids, by);
    }
    case "trimL":
    case "trimR": {
      const edge = (g.kind === "trimL" ? b.bar : b.bar + b.bars) + d;
      // an edge catches where a line starts or ends
      const marks = how === "off" || b.loop ? [] : lines(b.source).flatMap(([a, z]) => [a, z]).map((w) => b.bar + (w - b.offset) / (b.speed || 1));
      const word = near(edge, marks, 6 / px);
      const to = word < Infinity ? word : E.snapBar(edge, how === "words" ? "beat" : how);
      return g.kind === "trimL" ? E.trimStart(base, b.id, to, uid, lengthOf) : E.trimEnd(base, b.id, to, uid, lengthOf);
    }
    case "fadeIn":
    case "fadeOut": {
      const v = Math.min(b.bars, Math.max(0, b[g.kind] + (g.kind === "fadeIn" ? d : -d)));
      return E.patch(base, [b.id], { [g.kind]: v < 1 / 32 ? 0 : v });
    }
    default:
      return base;
  }
}

export function Bed({ print: base, session, at, goTo }: { print: Print; session: Session; at: number; goTo(bar: number): void }) {
  const doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const selection = useOverprint((x) => x.selection);
  const [zoom, setZoom] = useState(0); // px per bar; 0 = fit
  const [width, setWidth] = useState(800);
  const [snap, setSnap] = useState<E.Snap>("words");
  const [blade, setBlade] = useState(false);
  const [sel, setSel] = useState<string[]>([]);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: () => Item[]; title?: string } | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [asking, setAsking] = useState("");
  const [justCut, setCutLines] = useState<string[]>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const hover = useRef({ bar: 0, block: "" });
  const anchor = useRef<{ bar: number; x: number } | null>(null);
  const live = useRef<Gesture | null>(null);

  const barSec = 240 / (base.bpm || 120);
  const fit = Math.max(2, (width - HEAD - 4) / Math.max(1, base.bars));
  const px = zoom ? Math.max(fit, zoom) : fit;
  const selected = useMemo(() => new Set(sel.filter((id) => base.blocks.some((b) => b.id === id))), [sel, base]);

  const places = useMemo(() => trackIndex(doc), [doc]);
  const lineMap = useMemo(() => {
    const out = new Map<string, Lines>();
    for (const [id, p] of places) {
      const f = factor(p.group.grid.bpm, base.bpm);
      out.set(id, E.phrasesOf(studies.get(id)).map(([a, z]) => [a * f, z * f] as const));
    }
    return out;
  }, [places, studies, base.bpm]);
  const lines = useCallback((source: string): Lines => lineMap.get(source) ?? [], [lineMap]);
  const lengthOf = useCallback<E.LengthOf>((source) => (studies.get(source)?.bars ?? 0) * factor(places.get(source)?.group.grid.bpm ?? 0, base.bpm), [studies, places, base.bpm]);

  const print = useMemo(() => (gesture ? dragged(base, gesture, px, snap, lines, lengthOf) : base), [base, gesture, px, snap, lines, lengthOf]);
  const rows = useMemo(() => rowsOf(doc, print), [doc, print]);
  const held = selection?.trackId ?? "";

  const hold = (source: string) => {
    const now = useOverprint.getState().selection;
    if (places.has(source) && now?.trackId !== source) useOverprint.setState({ selection: { trackId: source, from: 0, bars: now?.bars ?? 8 } });
  };
  /** What her hands make is meant: the craft floor doesn't argue with it. */
  const edit = (fn: (p: Print) => Print, key?: string) =>
    session.editPrint((p) => {
      const next = fn(p);
      if (next === p) return p;
      const was = new Set(p.blocks);
      return { ...next, blocks: next.blocks.map((b) => (was.has(b) || !places.has(b.source) ? b : { ...b, onPurpose: ["*"] as Data["onPurpose"] })) };
    }, key);
  const chosen = (p: Print, ids: readonly string[]) => p.blocks.filter((b) => ids.includes(b.id));

  // ---------- zoom ----------

  useLayoutEffect(() => {
    const el = scroll.current!;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  useLayoutEffect(() => {
    const a = anchor.current;
    if (a && scroll.current) scroll.current.scrollLeft = a.bar * px - (a.x - HEAD);
    anchor.current = null;
  }, [px]);

  const zoomTo = useCallback(
    (next: number, atX?: number) => {
      const el = scroll.current!;
      const x = atX ?? HEAD + (el.clientWidth - HEAD) / 2;
      const value = Math.min(1600, Math.max(fit, next));
      anchor.current = { bar: (el.scrollLeft + x - HEAD) / px, x };
      setZoom(value <= fit + 0.01 ? 0 : value);
    },
    [fit, px],
  );

  useEffect(() => {
    const el = scroll.current!;
    const wheel = (e: WheelEvent) => {
      const t = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomTo(px * Math.exp(-e.deltaY * 0.0025), e.clientX - el.getBoundingClientRect().left);
        return;
      }
      const level = t.closest("[data-level]")?.querySelector("input");
      if (level) {
        e.preventDefault();
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        set.call(level, String(Number(level.value) + (e.deltaY < 0 ? 0.5 : -0.5)));
        level.dispatchEvent(new Event("input", { bubbles: true }));
        return;
      }
      const id = t.closest<HTMLElement>("[data-block]")?.dataset.block;
      if (e.altKey && id) {
        e.preventDefault();
        session.editPrint((p) => ({ ...p, blocks: p.blocks.map((b) => (b.id === id ? { ...b, gainDb: Math.max(-24, Math.min(12, b.gainDb + (e.deltaY < 0 ? 1 : -1))) } : b)) }), `gain:${id}`);
      }
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [px, zoomTo, session]);

  // the playhead follows the sound, and the bed follows the playhead
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const on = useOverprint.getState().playing;
      const bar = on ? session.now() / barSec : at;
      const el = scroll.current;
      if (head.current) {
        const x = Math.min(base.bars, bar) * px;
        head.current.style.transform = `translateX(${HEAD + x}px)`;
        head.current.hidden = !!el && x < el.scrollLeft - 1;
      }
      if (el && on && zoom && !live.current) {
        const x = bar * px - el.scrollLeft;
        if (x > el.clientWidth - HEAD - 30 || x < 0) el.scrollLeft = bar * px - 40;
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [session, at, barSec, px, zoom, base.bars]);

  // ---------- dragging ----------

  const barUnder = (clientX: number) => (clientX - scroll.current!.getBoundingClientRect().left + scroll.current!.scrollLeft - HEAD) / px;

  const start = (e: ReactPointerEvent, g: Partial<Gesture> & Pick<Gesture, "kind" | "source" | "ids">) => {
    e.preventDefault();
    e.stopPropagation();
    root.current?.focus({ preventScroll: true });
    const next: Gesture = { x: e.clientX, y: e.clientY, x2: e.clientX, y2: e.clientY, bar: barUnder(e.clientX), moved: false, copy: e.ctrlKey || e.metaKey, add: e.shiftKey || e.ctrlKey || e.metaKey, free: false, stem: `${base.id}-g${Date.now().toString(36)}`, ...g };
    live.current = next;
    setGesture(next);
  };

  const dragging = !!gesture;
  const done = useRef<(g: Gesture) => void>(() => {});
  done.current = (g: Gesture) => {
    const b = g.block;
    if (g.kind === "sweep") {
      const a = Math.min(g.bar, barUnder(g.x2));
      const z = Math.max(g.bar, barUnder(g.x2));
      const step = E.stepOf(snap) >= 1 || snap === "words" ? 1 : E.stepOf(snap) || 1 / 16;
      const from = Math.max(0, Math.floor(a / step) * step);
      const bars = Math.min(base.bars, Math.ceil(z / step) * step) - from;
      if (!g.moved) {
        setSel([]);
        setOffer(null);
        goTo(Math.floor(g.bar));
      } else if (asking === g.source && bars > 0) {
        setAsking("");
        void ask(g.source, "shuffle", from, bars);
      } else if (!g.ids.length && bars > 0) setOffer({ source: g.source, from, bars });
      return;
    }
    if (!b) return;
    if (!g.moved) {
      if (g.add) setSel(selected.has(b.id) ? [...selected].filter((x) => x !== b.id) : [...selected, b.id]);
      else setSel([b.id]);
      return;
    }
    const next = dragged(base, g, px, snap, lines, lengthOf);
    if (next !== base) edit(() => next);
    setSel(g.copy && g.kind === "move" ? next.blocks.filter((x) => x.id.startsWith(g.stem)).map((x) => x.id) : g.ids);
    setOffer(null);
  };

  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      const g = live.current;
      if (!g) return;
      const moved = g.moved || Math.abs(e.clientX - g.x) > 3 || (g.kind === "sweep" && Math.abs(e.clientY - g.y) > 3);
      let ids = g.ids;
      if (g.kind === "sweep" && moved) {
        const [l, r] = [Math.min(g.x, e.clientX), Math.max(g.x, e.clientX)];
        const [t, u] = [Math.min(g.y, e.clientY), Math.max(g.y, e.clientY)];
        ids = [...scroll.current!.querySelectorAll<HTMLElement>("[data-block]")]
          .filter((el) => {
            const q = el.getBoundingClientRect();
            return q.right > l && q.left < r && q.bottom > t && q.top < u;
          })
          .map((el) => el.dataset.block!);
        setSel(ids);
      }
      live.current = { ...g, x2: e.clientX, y2: e.clientY, moved, ids, free: e.shiftKey };
      setGesture(live.current);
    };
    const up = () => {
      const g = live.current;
      live.current = null;
      setGesture(null);
      if (g) done.current(g);
    };
    const cancel = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      live.current = null;
      setGesture(null);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", cancel);
    };
  }, [dragging]);

  // ---------- what can be done to blocks ----------

  const splitAt = (bar: number, ids: string[]) => {
    const list = chosen(base, ids);
    const b = list.find((x) => bar > x.bar && bar < x.bar + x.bars);
    if (!b) return;
    const words = lines(b.source).map(([a]) => b.bar + (a - b.offset) / (b.speed || 1));
    const word = snap === "off" ? Infinity : near(bar, words, 8 / px);
    const where = word < Infinity ? word : E.snapBar(bar, snap === "words" || snap === "bar" ? "beat" : snap);
    edit((p) => E.splitAt(p, ids, where, E.uidFor(p), lengthOf));
  };
  const cut = (ids: string[]) => {
    const made: string[] = [];
    edit((p) =>
      ids.reduce((q, id) => {
        const b = q.blocks.find((x) => x.id === id);
        if (!b) return q;
        const got = E.cutLines(q, id, lines(b.source), E.uidFor(q), lengthOf);
        made.push(...got.ids);
        return got.print;
      }, p),
    );
    // nothing stays selected: each line is dragged on its own
    if (made.length) {
      setSel([]);
      setCutLines(made);
    }
  };
  const tighten = (ids: string[], step: number) => edit((p) => E.tighten(p, ids, step, (b) => E.leadOf(b, lines(b.source)), E.uidFor(p), lengthOf));
  const remove = (ids: string[]) => {
    edit((p) => E.removeBlocks(p, ids));
    setSel([]);
  };
  const copy = (ids: string[]) => {
    clipboard = chosen(base, ids);
  };
  const put = (list: Data[], by: number) => {
    const got = E.copyBlocks(base, list.filter((b) => places.has(b.source) || doc.sounds.some((x) => x.id === b.source)), by, E.uidFor(base), lengthOf);
    if (!got.ids.length) return;
    edit(() => got.print);
    setSel(got.ids);
  };
  const paste = (bar: number) => {
    if (clipboard.length) put(clipboard, E.snapBar(bar, snap === "words" ? "beat" : snap) - Math.min(...clipboard.map((b) => b.bar)));
  };
  const duplicate = (ids: string[]) => {
    const list = chosen(base, ids);
    if (list.length) put(list, Math.max(...list.map((b) => b.bar + b.bars)) - Math.min(...list.map((b) => b.bar)));
  };
  const mute = (ids: string[]) => {
    const on = chosen(base, ids).some((b) => !b.muted);
    edit((p) => E.patch(p, ids, { muted: on }));
  };
  const playFrom = (bar: number) => {
    const to = Math.max(0, Math.floor(bar * 4) / 4);
    goTo(Math.floor(to));
    void session.play(to * barSec);
  };

  const blockMenu = (e: { clientX: number; clientY: number }, b: Data) => {
    const ids = selected.has(b.id) ? [...selected] : [b.id];
    setSel(ids);
    const bar = barUnder(e.clientX);
    const words = lines(b.source).length > 0;
    setMenu({
      at: { x: e.clientX, y: e.clientY },
      title: ids.length > 1 ? `${ids.length} blocks` : `Block at ${position(b.bar)}`,
      items: () => [
        { label: "Play from here", run: () => playFrom(bar) },
        { label: "Split here (S)", run: () => splitAt(bar, [b.id]) },
        ...(words
          ? [
              { label: "Cut into lines", run: () => cut(ids) },
              { label: "Tighten: starts on the beat", run: () => tighten(ids, 1 / 4) },
              { label: "Tighten: starts on the half beat", run: () => tighten(ids, 1 / 8) },
            ]
          : [{ label: "Tighten to the beat", run: () => tighten(ids, 1 / 4) }]),
        { label: "Duplicate (Ctrl+D)", run: () => duplicate(ids) },
        { label: "Copy (Ctrl+C)", run: () => copy(ids) },
        { label: b.muted ? "Unmute (M)" : "Mute (M)", run: () => mute(ids) },
        { label: "Level", sub: [-12, -6, -3, 0, 3, 6].map((db) => ({ label: `${db > 0 ? "+" : ""}${db} dB`, checked: b.gainDb === db, run: () => edit((p) => E.patch(p, ids, { gainDb: db })) })) },
        { label: "Lock: reprinting keeps it", checked: base.locked.includes(b.id), run: () => session.toggleLock(b.id) },
        { label: "Delete", run: () => remove(ids) },
      ],
    });
  };

  const keys = (e: ReactKeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, select")) return;
    const k = e.key.toLowerCase();
    const h = hover.current;
    const ids = selected.size ? [...selected] : h.block ? [h.block] : [];
    const step = E.stepOf(snap) || 1 / 16;
    if (e.ctrlKey || e.metaKey) {
      if (k === "c") copy(ids);
      else if (k === "x") {
        copy(ids);
        remove(ids);
      } else if (k === "v") paste(h.bar);
      else if (k === "d") duplicate(ids);
      else if (k === "a") setSel(base.blocks.filter((b) => places.has(b.source)).map((b) => b.id));
      else return;
    } else if (k === "delete" || k === "backspace") remove(ids);
    else if (k === "s") splitAt(h.bar, selected.size && chosen(base, ids).some((b) => h.bar > b.bar && h.bar < b.bar + b.bars && b.id === h.block) ? ids : h.block ? [h.block] : ids);
    else if (k === "m") mute(ids);
    else if (k === "l") ids.forEach((id) => session.toggleLock(id));
    else if (k === "escape") {
      setSel([]);
      setOffer(null);
      setAsking("");
      setBlade(false);
    } else if (k === "arrowleft" || k === "arrowright") {
      const by = (k === "arrowleft" ? -1 : 1) * step;
      if (e.shiftKey) edit((p) => chosen(p, ids).reduce((q, b) => E.trimEnd(q, b.id, b.bar + b.bars + by, E.uidFor(q), lengthOf), p), `size:${ids.join()}`);
      else edit((p) => E.moveBlocks(p, ids, by, E.uidFor(p), lengthOf), `move:${ids.join()}`);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  // ---------- asking the engine ----------

  const ask = async (source: string, how: "fill" | "shuffle", from = 0, bars = 0) => {
    const before = offer?.source === source && offer.before ? offer.before : base.blocks.filter((b) => b.source === source);
    const got = await session.lane(source, how, from, bars);
    if (got) setOffer({ source, from: bars ? from : got.from, bars: bars || got.bars || base.bars, before });
  };
  const takeOut = (x: Offer) => {
    edit((p) => ({ ...p, blocks: [...p.blocks.filter((b) => b.source !== x.source), ...(x.before ?? [])] }));
    setOffer(null);
  };
  const setInk = (trackId: string, ink: string, key?: string) => {
    const d = session.doc;
    session.commit({ ...d, groups: d.groups.map((g) => (g.tracks.some((t) => t.id === trackId) ? { ...g, tracks: g.tracks.map((t) => (t.id === trackId ? { ...t, ink } : t)) } : g)) }, key ? `ink:${trackId}` : "");
  };

  const api: BedApi = {
    session,
    doc,
    print,
    px,
    snap,
    blade,
    selected,
    studies,
    lines,
    playFrom,
    blockMenu,
    menu: (where, items, title) => setMenu({ at: where, items, title }),
    hover: (bar, block) => (hover.current = { bar, block }),
    sweep: (e, source) => {
      if (e.button !== 0) return;
      setOffer(null);
      start(e, { kind: "sweep", source, ids: [] });
    },
    grab: (e, b, how) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      hold(b.source);
      if (blade && (how === "move" || how === "slip")) return splitAt(barUnder(e.clientX), [b.id]);
      const ids = selected.has(b.id) ? [...selected] : [b.id];
      if (!selected.has(b.id) && !(e.ctrlKey || e.metaKey || e.shiftKey)) setSel([b.id]);
      start(e, { kind: how, block: b, source: b.source, ids });
    },
  };

  // ---------- drawing ----------

  const words = [...selected].some((id) => lines(base.blocks.find((b) => b.id === id)?.source ?? "").length > 0);
  const every = px > 60 ? 1 : px > 22 ? 4 : 8;
  const gridKind = px >= 260 ? "sixteenth" : px >= 40 ? "beat" : px >= 12 ? "bar" : "four";
  const moving = gesture?.moved && gesture.block ? (print.blocks.find((b) => b.id === (gesture.copy ? `${gesture.stem}-0` : gesture.block!.id)) ?? print.blocks.find((b) => b.id.startsWith(gesture.stem))) : undefined;
  const readout = moving ? `${position(moving.bar)}${E.leadOf(moving, lines(moving.source)) > 0.01 ? ` · word at ${position(moving.bar + E.leadOf(moving, lines(moving.source)))}` : ""} · ${Math.round(moving.bars * 100) / 100} bars` : "";

  const groups = doc.groups.map((g) => ({ g, rows: rows.filter((r) => r.groupId === g.id) })).filter((x) => x.rows.length);
  const lane = (r: Row) => <Lane key={r.trackId} row={r} held={held === r.trackId} offer={offer} ask={(a, b, c, d) => void ask(a, b, c, d)} takeOut={takeOut} askSpan={setAsking} setInk={setInk} />;

  return (
    <BedContext.Provider value={api}>
      <div ref={root} className={`${o.paper} ${s.bed}`} role="group" aria-label="Separations on the press bed" tabIndex={-1} onKeyDown={keys}>
        <div className={s.tools}>
          <button type="button" className={s.tool} title="Blocks by number (B)" onClick={() => useOverprint.setState({ blueprint: true })}>
            Blueprint
          </button>
          <label className={s.snap} title="What blocks line up to. Hold Shift while dragging to place freely">
            Snap
            <select value={snap} onChange={(e) => setSnap(e.target.value as E.Snap)}>
              {E.SNAPS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className={s.tool} aria-pressed={blade} title="Blade: click a block to split it (or press S over it)" onClick={() => setBlade(!blade)}>
            ✂ Blade
          </button>
          <div className={s.picked} aria-live="polite">
            {asking ? (
              <b>Drag across the stretch you want something else in</b>
            ) : readout ? (
              <b>{readout}</b>
            ) : selected.size ? (
              <>
                <b>{selected.size > 1 ? `${selected.size} blocks` : "1 block"}</b>
                {words && (
                  <button type="button" className={s.tool} title="Every sung line becomes its own block" onClick={() => cut([...selected])}>
                    Cut into lines
                  </button>
                )}
                <button type="button" className={s.tool} title="Each one's first word (or start) goes to the nearest beat" onClick={() => tighten([...selected], 1 / 4)}>
                  Tighten
                </button>
                <button type="button" className={s.tool} onClick={() => duplicate([...selected])}>
                  Duplicate
                </button>
                <button type="button" className={s.tool} onClick={() => remove([...selected])}>
                  Delete
                </button>
              </>
            ) : justCut.some((id) => base.blocks.some((b) => b.id === id)) ? (
              <>
                <b>{justCut.length} lines</b>
                <button type="button" className={s.tool} title="Every line's first word goes to the nearest beat" onClick={() => tighten(justCut, 1 / 4)}>
                  Put them all on the beat
                </button>
                <span>or drag them one by one</span>
              </>
            ) : (
              <span>Drag to move · edges trim · Alt-drag slides the sound · S splits</span>
            )}
          </div>
          <div className={s.zoom} role="group" aria-label="Zoom">
            <button type="button" className={s.tool} aria-label="Zoom out" onClick={() => zoomTo(px / 1.6)}>
              −
            </button>
            <button type="button" className={s.tool} title="The whole print (Ctrl-wheel zooms)" onClick={() => setZoom(0)}>
              Fit
            </button>
            <button type="button" className={s.tool} aria-label="Zoom in" onClick={() => zoomTo(px * 1.6)}>
              +
            </button>
          </div>
        </div>
        <div ref={scroll} className={s.scroll}>
          <div className={s.content} data-grid={gridKind} style={{ width: HEAD + print.bars * px, ["--bar" as string]: `${px}px`, ["--head" as string]: `${HEAD}px` }}>
            <div className={s.top}>
              <div className={`${s.row} ${s.ruler}`}>
                <div className={s.seatName}>Bar</div>
                <div
                  className={s.marks}
                  role="slider"
                  tabIndex={0}
                  aria-label="Position"
                  aria-valuemin={1}
                  aria-valuemax={print.bars}
                  aria-valuenow={at + 1}
                  style={{ width: print.bars * px }}
                  onPointerDown={(e) => goTo(Math.floor(barUnder(e.clientX)))}
                  onDoubleClick={(e) => playFrom(Math.floor(barUnder(e.clientX)))}
                  onKeyDown={(e) => {
                    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                    if (!d) return;
                    e.preventDefault();
                    e.stopPropagation();
                    goTo(at + d * (e.shiftKey ? 8 : 1));
                  }}
                >
                  {print.sections.map((sec) => (
                    <span key={sec.id} className={s.section} style={{ left: sec.bar * px, width: sec.bars * px }}>
                      {sec.name}
                    </span>
                  ))}
                  {Array.from({ length: Math.ceil(print.bars / every) }, (_, i) => (
                    <i key={i} style={{ left: i * every * px }}>
                      {i * every + 1}
                    </i>
                  ))}
                </div>
              </div>
              <SectionStrip />
            </div>
            {groups.map(({ g, rows: mine }) => (
              <section key={g.id} aria-label={g.name}>
                <SongHead group={g} session={session} />
                {mine.map(lane)}
              </section>
            ))}
            <PatternLanes />
            <div ref={head} className={s.playhead} />
            {gesture?.kind === "sweep" && gesture.moved && <Marquee g={gesture} el={scroll.current!} />}
          </div>
        </div>
        {menu && root.current && <LaneMenu at={menu.at} items={menu.items()} title={menu.title} root={root.current.closest<HTMLElement>("[data-design]") ?? root.current} onClose={() => setMenu(null)} />}
      </div>
    </BedContext.Provider>
  );
}

function Marquee({ g, el }: { g: Gesture; el: HTMLElement }) {
  const r = el.getBoundingClientRect();
  const x = (v: number) => v - r.left + el.scrollLeft;
  const y = (v: number) => v - r.top + el.scrollTop;
  return <div className={s.marquee} style={{ left: x(Math.min(g.x, g.x2)), top: y(Math.min(g.y, g.y2)), width: Math.abs(g.x2 - g.x), height: Math.abs(g.y2 - g.y) }} />;
}

/** The song over its lanes: bring its parts in, and pin what every new print must use. */
function SongHead({ group, session }: { group: Group; session: Session }) {
  const thinking = useOverprint((x) => x.thinking === `song:${group.id}`);
  const parts = SEATS.filter((p) => group.tracks.some((t) => seatOf(t.role) === p.id));
  const pinned = parts.length > 0 && parts.every((p) => group.must.includes(p.id));
  return (
    <div className={s.songHead} style={{ ["--ink" as string]: inkHex(group.ink) }}>
      <b title={group.name}>{group.name}</b>
      <span>
        {thinking ? "Bringing it in…" : "Bring in the"}
        {parts.map((p) => (
          <button key={p.id} type="button" className={s.tool} disabled={thinking} aria-label={`Bring in the ${p.label.toLowerCase()} of ${group.name}`} onClick={() => void session.bringSong(group.id, [p.id])}>
            {p.label.toLowerCase()}
          </button>
        ))}
      </span>
      <button type="button" className={s.pin} aria-pressed={pinned} title="Every new print has to use this song" onClick={() => session.editGroup(group.id, { must: pinned ? [] : parts.map((p) => p.id) })}>
        {pinned ? "📌 Always used" : "Always use"}
      </button>
    </div>
  );
}
