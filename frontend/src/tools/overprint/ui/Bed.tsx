/**
 * The press bed: every stem of every song as a lane across the print's time,
 * to compose on with the mouse. Sections and who sits in them on top, the
 * pattern and loose sounds underneath.
 */
import { frames, useSeen } from "@/desktop/window/frames";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { useWindowKey } from "@/lib/shortcuts";
import { clockOf } from "../time";
import { factor, inkHex, roleLabel, rowsOf, trackIndex, type Block as Data, type Print, type Row } from "../model";
import * as E from "../edit";
import type { SungLine } from "../words";
import { useWords } from "./useWords";
import { openPrint, useOverprint, type Session } from "../session";
import { BedContext, HEAD, position, type BedApi, type Item, type Lines } from "./bedState";
import { dragged, near, type Gesture } from "./drag";
import { Lane } from "./Lane";
import { Legend } from "./Legend";
import { useChoruses } from "./choruses";
import type { Heard } from "./loud";
import { washOf } from "./loud";
import { MiniMap } from "./MiniMap";
import { Pill, type PillAsk } from "./Pill";
import { labelOf } from "@/lib/trackLabels";
import { LaneMenu } from "./LaneMenu";
import { PatternLanes } from "./PatternLanes";
import { BeatStrip } from "./BeatStrip";
import { SongRow, TuneRows } from "./TuneStrip";
import { SectionStrip } from "./SectionStrip";
import { SongHead } from "./SongHead";
import { Ruler } from "./SectionMarks";
import { closeNext, openNext, useNext } from "../next";
import s from "./Bed.module.css";
import o from "./Overprint.module.css";

let clipboard: Data[] = [];
/** Room after the last bar for the "+". */
const PLUS = 30;
const NO_LINES: readonly SungLine[] = [];

export function Bed({ print: base, session, at, goTo }: { print: Print; session: Session; at: number; goTo(bar: number): void }) {
  const doc = useOverprint((x) => x.history.present);
  const studies = useOverprint((x) => x.studies);
  const selection = useOverprint((x) => x.selection);
  const [zoom, setZoom] = useState(() => Number(localStorage.getItem(`overprint.zoom.${base.id}`)) || 0); // px per bar; 0 = fit
  useEffect(() => localStorage.setItem(`overprint.zoom.${base.id}`, String(zoom)), [zoom, base.id]);
  const press = useOverprint((x) => x.press);
  const solo = useOverprint((x) => x.solo);
  const thinking = useOverprint((x) => x.thinking);
  const [width, setWidth] = useState(800);
  const [snap, setSnap] = useState<E.Snap>("words");
  const [blade, setBlade] = useState(false);
  const wordsOn = useOverprint((x) => x.wordsOn);
  const [sel, setSel] = useState<string[]>([]);
  const [gesture, setGesture] = useState<Gesture | null>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; items: () => Item[]; title?: string } | null>(null);
  const [pill, setPill] = useState<PillAsk | null>(null);
  const [racks, setRacks] = useState<ReadonlySet<string>>(() => new Set());
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set());
  const [hideEmpty, setHideEmpty] = useState(false);
  const [key, setKey] = useState(false);
  /** Which screenfuls are in sight, counted in half screens: blocks outside aren't drawn. */
  const [screen, setScreen] = useState(0);
  const [asking, setAsking] = useState("");
  const [justCut, setCutLines] = useState<string[]>([]);
  const scroll = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const hover = useRef({ bar: 0, block: "" });
  const anchor = useRef<{ bar: number; x: number } | null>(null);
  const live = useRef<Gesture | null>(null);

  const when = clockOf(base);
  const next = useNext((x) => x.ask);
  const join = useNext((x) => (x.ask ? x.data?.at : undefined));
  const fit = Math.max(2, (width - HEAD - 4 - PLUS) / Math.max(1, base.bars));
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
  const wordMap = useWords(doc, base.bpm);
  const sungBy = useCallback((source: string) => wordMap.get(source) ?? NO_LINES, [wordMap]);
  const lengthOf = useCallback<E.LengthOf>((source) => (studies.get(source)?.bars ?? 0) * factor(places.get(source)?.group.grid.bpm ?? 0, base.bpm), [studies, places, base.bpm]);

  const print = useMemo(() => (gesture ? dragged(base, gesture, px, snap, lines, lengthOf) : base), [base, gesture, px, snap, lines, lengthOf]);
  const rows = useMemo(() => rowsOf(doc, print), [doc, print]);
  const choruses = useChoruses(doc, base);
  // the print as it is played: a drag changes nothing in it until she lets go, so no other wave is drawn again
  const heard = useMemo<Heard>(() => ({ print: base, loud: press?.loud, quiet: press?.quiet, solo }), [base, press, solo]);
  const homes = useMemo(() => new Map(base.blocks.map((b) => [b.id, b.bar])), [base]);
  const half = Math.max(200, width / 2);
  const from = ((screen - 1) * half) / px;
  const to = from + (width + 3 * half) / px;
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

  /** Where the bed is rolled to, kept from its own events: asking the page every frame would lay it out again. */
  const rolled = useRef({ left: 0, width: 0 });
  useLayoutEffect(() => {
    const el = scroll.current!;
    const measure = () => {
      rolled.current.width = el.clientWidth;
      setWidth(el.clientWidth);
    };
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

  useEffect(() => {
    const el = scroll.current!;
    const moved = () => {
      rolled.current.left = el.scrollLeft;
      setScreen(Math.floor(el.scrollLeft / half));
    };
    moved();
    el.addEventListener("scroll", moved, { passive: true });
    return () => el.removeEventListener("scroll", moved);
  }, [half, px]);

  const offerAt = (source: string, start: number, bars: number, at: { clientX: number; clientY: number }) => {
    const el = scroll.current!;
    const r = el.getBoundingClientRect();
    // asked from a menu or a key: put it by the lane itself
    let { clientX, clientY } = at;
    if (clientX < 0 || (!clientX && !clientY)) {
      const lane = el.querySelector(`[data-lane="${CSS.escape(source)}"]`)?.getBoundingClientRect();
      clientX = r.left + HEAD + 60;
      clientY = lane ? lane.top + lane.height / 2 : r.top + 80;
    }
    setPill({ source, from: start, bars, x: clientX - r.left + el.scrollLeft, y: clientY - r.top + el.scrollTop });
  };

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

  const seen = useSeen();
  // the playhead follows the sound, and the bed follows the playhead
  useEffect(() => {
    const tick = () => {
      const on = useOverprint.getState().playing && !useOverprint.getState().previewing;
      const bar = on ? when.bar(session.now()) : at;
      const el = scroll.current;
      if (head.current) {
        const x = Math.min(base.bars, bar) * px;
        // written only when it moves: a write every frame repaints the whole bed
        const move = `translateX(${Math.round((HEAD + x) * 4) / 4}px)`;
        if (head.current.style.transform !== move) head.current.style.transform = move;
        const gone = x < rolled.current.left - 1;
        if (head.current.hidden !== gone) head.current.hidden = gone;
      }
      if (el && on && zoom && !live.current) {
        const x = bar * px - rolled.current.left;
        if (x > rolled.current.width - HEAD - 30 || x < 0) el.scrollLeft = bar * px - 40;
      }
    };
    tick();
    return frames(tick, seen);
  }, [session, at, when, px, zoom, base.bars]);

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
      const start = Math.max(0, Math.floor(a / step) * step);
      const bars = Math.min(base.bars, Math.ceil(z / step) * step) - start;
      if (!g.moved) {
        setSel([]);
        goTo(Math.floor(g.bar));
      } else if (asking === g.source && bars > 0) {
        setAsking("");
        void ask(g.source, "shuffle", start, bars);
      } else if (bars > 0 && places.has(g.source)) offerAt(g.source, start, bars, { clientX: g.x2, clientY: g.y2 });
      return;
    }
    if (!b) return;
    if (!g.moved) {
      if (g.add) setSel(selected.has(b.id) ? [...selected].filter((x) => x !== b.id) : [...selected, b.id]);
      else {
        setSel([b.id]);
        if (places.has(b.source)) offerAt(b.source, b.bar, b.bars, { clientX: g.x, clientY: g.y });
      }
      return;
    }
    const next = dragged(base, g, px, snap, lines, lengthOf);
    if (next !== base) edit(() => next);
    setSel(g.copy && g.kind === "move" ? next.blocks.filter((x) => x.id.startsWith(g.stem)).map((x) => x.id) : g.ids);
  };

  useEffect(() => {
    if (!dragging) return;
    let waiting = 0;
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
      // a mouse can speak a thousand times a second: once a frame is all that shows
      waiting ||= requestAnimationFrame(() => {
        waiting = 0;
        if (live.current) setGesture(live.current);
      });
    };
    const up = () => {
      const g = live.current;
      live.current = null;
      setGesture(null);
      if (g) done.current(g);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      cancelAnimationFrame(waiting);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [dragging]);
  const cancel = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    live.current = null;
    setGesture(null);
  };
  useWindowKey("keydown", cancel, { when: dragging });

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
    root.current?.focus({ preventScroll: true });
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
    void session.play(when.at(to));
  };

  const kinds = useOverprint((x) => x.menu?.twists);
  const twistsOn = base.twists.filter((t) => !t.off);
  /** Ticked = the twist works on these clips. Read fresh: the menu stays open. */
  const twistItems = (id: string, ids: string[]): Item[] => {
    const now = () => openPrint(session.doc)?.blocks.find((b) => b.id === id)?.without ?? [];
    const has = (t: string) => !now().includes("*") && !now().includes(t);
    const set = (without: string[]) => edit((p) => E.patch(p, ids, { without }));
    return [
      { label: "No twists here", checked: twistsOn.every((t) => !has(t.id)), stay: true, run: () => set(twistsOn.every((t) => !has(t.id)) ? [] : ["*"]) },
      ...twistsOn.map((t) => ({
        label: kinds?.find((k) => k.id === t.id)?.name ?? t.id,
        checked: has(t.id),
        stay: true,
        run: () => {
          const off = twistsOn.map((x) => x.id).filter((x) => (x === t.id ? has(x) : !has(x)));
          set(off.length === twistsOn.length ? ["*"] : off);
        },
      })),
    ];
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
        ...(twistsOn.length ? [{ label: "Twists on this clip", sub: twistItems(b.id, ids) }] : []),
        { label: "Lock: reprinting keeps it", checked: base.locked.includes(b.id), run: () => session.toggleLock(b.id) },
        { label: "Delete", run: () => remove(ids) },
      ],
    });
  };

  // the keys work over the bed without having to click into it first
  useWindowKey("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t !== document.body && (!root.current?.contains(t) || t.closest("input, select"))) return;
    const k = e.key.toLowerCase();
    const h = hover.current;
    const ids = selected.size ? [...selected] : h.block ? [h.block] : [];
    if (!ids.length && !["escape", "v", "a"].includes(k)) return;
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
      setPill(null);
      setAsking("");
      setBlade(false);
    } else if (k === "arrowleft" || k === "arrowright") {
      const by = (k === "arrowleft" ? -1 : 1) * step;
      if (e.shiftKey) edit((p) => chosen(p, ids).reduce((q, b) => E.trimEnd(q, b.id, b.bar + b.bars + by, E.uidFor(q), lengthOf), p), `size:${ids.join()}`);
      else edit((p) => E.moveBlocks(p, ids, by, E.uidFor(p), lengthOf), `move:${ids.join()}`);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  });

  // ---------- asking the engine ----------

  const ask = async (source: string, how: "fill" | "shuffle", start = 0, bars = 0) => {
    const got = await session.lane(source, how, start, bars);
    if (got) void session.hearFrom(Math.floor(got.from));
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
    words: sungBy,
    home: (id) => homes.get(id),
    playFrom,
    blockMenu,
    menu: (where, items, title) => setMenu({ at: where, items, title }),
    hover: (bar, block) => (hover.current = { bar, block }),
    sweep: (e, source) => {
      if (e.button !== 0) return;
      setPill(null);
      start(e, { kind: "sweep", source, ids: [] });
    },
    grab: (e, b, how) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      setPill(null);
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

  const groups = doc.groups.map((g) => ({ g, rows: rows.filter((r) => r.groupId === g.id && (!hideEmpty || r.blocks.length > 0)) }));
  const unused = rows.filter((r) => !r.blocks.length).length;
  const flip = (set: ReadonlySet<string>, id: string, on = !set.has(id)) => {
    const next = new Set(set);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  };
  const lane = (r: Row) => <Lane key={r.trackId} row={r} held={held === r.trackId} heard={heard} choruses={choruses.get(r.trackId)} from={from} to={to} rack={racks.has(r.trackId)} setRack={(on) => setRacks(flip(racks, r.trackId, on))} ask={(a, b, c, d) => void ask(a, b, c, d)} offer={offerAt} askSpan={setAsking} setInk={setInk} />;
  const pillName = () => {
    const p = places.get(pill!.source);
    return p ? labelOf(p.track.path, roleLabel(p.track.role)) : "";
  };
  const minutes = Math.round(when.seconds / 6) / 10;
  const longer = (e: { clientX: number; clientY: number }) =>
    setMenu({
      at: { x: e.clientX, y: e.clientY },
      title: `Make it longer (now ${minutes} min)`,
      items: () => [5, 10, 20, 30].map((m) => ({ label: `${m} minutes`, disabled: m <= minutes, run: () => void session.extend(m) })),
    });

  return (
    <BedContext.Provider value={api}>
      <div ref={root} className={`${o.paper} ${s.bed}`} role="group" aria-label="Separations on the press bed" tabIndex={-1}>
        <div className={s.tools}>
          <button type="button" className={s.tool} title="Blocks by number (B)" onClick={() => useOverprint.setState({ blueprint: true })}>
            Blueprint
          </button>
          <button type="button" className={s.nextKey} aria-pressed={!!next} title="Ready-made ways to carry on, to hear before you choose" onClick={() => (next ? closeNext(session) : openNext(session))}>
            + What’s next
          </button>
          <button type="button" className={s.tool} aria-haspopup="menu" disabled={thinking === "extend"} title="A longer set, using more of every song" onClick={longer}>
            {thinking === "extend" ? "Planning…" : "Make it longer"}
          </button>
          <button type="button" className={s.tool} aria-pressed={hideEmpty} title="Hide the tracks this print doesn’t use" disabled={!hideEmpty && !unused} onClick={() => setHideEmpty(!hideEmpty)}>
            Hide unused{unused ? ` (${unused})` : ""}
          </button>
          <label className={s.snap} title="What blocks line up to. Hold Shift while dragging to place freely">
            <span className={s.snapWord}>Snap</span>
            <select aria-label="Snap" value={snap} onChange={(e) => setSnap(e.target.value as E.Snap)}>
              {E.SNAPS.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className={s.tool} aria-pressed={wordsOn} title="What the voices sing, written on their clips" onClick={() => session.showWords(!wordsOn)}>
            Words
          </button>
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
              <span title="Drag to move · edges trim · Alt-drag slides the sound · S splits">Click to take out or mix in · drag to move</span>
            )}
          </div>
          <button type="button" className={s.tool} aria-pressed={key} title="What the colours mean" onClick={() => setKey(!key)}>
            Key
          </button>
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
        {key && <Legend />}
        <MiniMap print={print} rows={rows} heard={heard} scroll={scroll} px={px} />
        <div ref={scroll} className={s.scroll} id="overprint-bed" data-scroll>
          <div className={s.content} data-grid={gridKind} style={{ width: HEAD + print.bars * px + PLUS, ["--bar" as string]: `${px}px`, ["--head" as string]: `${HEAD}px`, ["--wash" as string]: washOf(print.sections, px) }}>
            <div className={s.top}>
              <Ruler print={print} session={session} px={px} at={at} every={every} goTo={goTo} playFrom={playFrom} barUnder={barUnder} menu={(where, items, title) => setMenu({ at: where, items, title })} />
              <SongRow />
              <SectionStrip />
              <TuneRows />
              <BeatStrip />
            </div>
            {groups.map(({ g, rows: mine }) =>
              mine.length ? (
                <section key={g.id} aria-label={g.name} className={s.song}>
                  <SongHead group={g} session={session} folded={folded.has(g.id)} onFold={() => setFolded(flip(folded, g.id))} />
                  {folded.has(g.id) ? (
                    <button type="button" className={s.folded} aria-label={`Open ${g.name}`} style={{ ["--ink" as string]: inkHex(g.ink) }} onClick={() => setFolded(flip(folded, g.id))}>
                      {mine.flatMap((r) => r.blocks).map((b) => (
                        <i key={b.id} style={{ left: HEAD + b.bar * px, width: Math.max(1, b.bars * px - 1) }} />
                      ))}
                    </button>
                  ) : (
                    mine.map(lane)
                  )}
                </section>
              ) : null,
            )}
            <PatternLanes />
            <div ref={head} className={s.playhead} />
            {join !== undefined && <div className={s.join} style={{ left: HEAD + join * px }} aria-hidden />}
            {gesture?.kind === "sweep" && gesture.moved && <Marquee g={gesture} el={scroll.current!} />}
            {pill && <Pill key={`${pill.source}/${pill.from}/${pill.x}`} ask={pill} print={base} session={session} name={pillName()} onClose={() => setPill(null)} />}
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
