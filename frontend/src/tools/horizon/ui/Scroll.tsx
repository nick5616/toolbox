/**
 * The scroll: the song as one painting, and the hand that shapes it. A drag
 * before there is a horizon draws one; after, it grabs a part's stretch and
 * moves, stretches, copies or levels it. A tap walks from there.
 */
import { frames, useSeen } from "@/desktop/window/frames";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createInk, hitInk, type InkHit, type InkRenderer, type InkScene } from "@/blocks/looks/ink";
import { effect } from "@/blocks/cabinet/registry";
import { toast } from "@/components";
import { cx } from "@/components/cx";
import { Plots, Stones } from "../crossings";
import { Tracing } from "../ghosts";
import { openForks } from "../forks/open";
import { useArt, useSongArt } from "../art";
import { activePath, blockLocked, copyBlock, editBlock, gathering, moveBlock, snap, songBars, stretchBlock, type Block } from "../model";
import { knock, preview, stopPreview } from "../preview";
import { bodiesByPath, tone } from "../pictures";
import { inkScene, partOfInk } from "../scene";
import { GROW_MS, type Session } from "../session";
import { useHorizon, type HorizonState, type View } from "../store";
import { horizonFrom, type Sample } from "../stroke";
import { barOfX, clampView, heightOfY, sceneView, xOfBar, zoomView } from "./geometry";
import s from "./horizon.module.css";

export interface Geometry {
  view: View;
  w: number;
  h: number;
  x(bar: number): number;
  bar(x: number): number;
}

interface Drag {
  kind: "stroke" | "part" | "move" | "start" | "end" | "level" | "pan" | "tap" | "pin";
  x0: number;
  y0: number;
  view: View;
  block: Block | null;
  part: string | null;
  bar: number;
  moved: boolean;
  samples: Sample[];
  t0: number;
  alt: boolean;
}

const reducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Scroll({ session, children, onZoomIn }: { session: Session; children?(g: Geometry): ReactNode; onZoomIn?(): void }) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const brush = useRef<HTMLCanvasElement>(null);
  const ink = useRef<InkRenderer | null>(null);
  const scene = useRef<InkScene | null>(null);
  const size = useRef({ w: 1, h: 1, dpr: 1 });
  const drag = useRef<Drag | null>(null);
  const hover = useRef<string | undefined>(undefined);
  const hoverTimer = useRef(0);
  const held = useRef<{ id: string; bar: number; bars: number; v: number } | null>(null);
  const shown = useRef<View>(useHorizon.getState().view);
  const dirty = useRef(true);
  const [geo, setGeo] = useState<{ view: View; w: number; h: number }>({ view: shown.current, w: 1, h: 1 });
  const [title, setTitle] = useState("");
  const state = useHorizon();

  const current = useRef({ scene: null as unknown as HorizonState["doc"], bodies: null as unknown as HorizonState["bodies"], solo: null as unknown as string[], art: null as unknown });
  useSongArt(state.doc.parts);

  const redraw = useCallback(() => {
    dirty.current = true;
  }, []);

  const seen = useSeen();
  // the picture: one renderer, redrawn only when something in it moved
  useEffect(() => {
    const el = box.current;
    const c = canvas.current;
    if (!el || !c) return;
    const r = createInk(c, { tone: tone(), reducedMotion: reducedMotion() });
    ink.current = r;
    const resize = () => {
      const w = Math.max(1, el.clientWidth);
      const h = Math.max(1, el.clientHeight);
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      size.current = { w, h, dpr };
      r.resize(w, h, dpr);
      const b = brush.current;
      if (b) {
        b.width = Math.round(w * dpr);
        b.height = Math.round(h * dpr);
      }
      dirty.current = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    const themes = new MutationObserver(() => {
      r.setTone(tone());
      dirty.current = true;
    });
    themes.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    let last = performance.now();
    let wasPlaying = false;
    let lastHover: string | undefined;
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      const st = useHorizon.getState();
      const bars = songBars(st.doc);
      const playing = st.playing;
      const bar = session.barNow();

      // the camera walks with you
      let target = st.view;
      const span = target.to - target.from;
      if (playing && !drag.current && span < bars - 2 && (bar > target.from + span * 0.75 || bar < target.from)) {
        target = clampView({ from: bar - span * 0.2, to: bar + span * 0.8 }, bars);
        st.set({ view: target });
      }
      const v = shown.current;
      const k = reducedMotion() ? 1 : 1 - Math.exp(-dt * 11);
      let moved = false;
      if (Math.abs(v.from - target.from) + Math.abs(v.to - target.to) > 0.01) {
        shown.current = { from: v.from + (target.from - v.from) * k, to: v.to + (target.to - v.to) * k };
        moved = true;
      } else if (v.from !== target.from || v.to !== target.to) {
        shown.current = target;
        moved = true;
      }

      // a held stretch follows the hand with its weight, then settles
      const h = held.current;
      let weight = false;
      if (h) {
        const block = activePath(st.doc).blocks.find((b) => b.id === h.id);
        if (!block) held.current = null;
        else {
          h.v = (h.v + (block.bar - h.bar) * 140 * dt) * Math.exp(-dt * 13);
          h.bar += h.v * dt;
          h.bars += (block.bars - h.bars) * Math.min(1, dt * 18);
          weight = true;
          if (!drag.current && Math.abs(block.bar - h.bar) < 0.02 && Math.abs(h.v) < 0.1) held.current = null;
        }
      }

      const growing = st.grewAt === null || reducedMotion() ? undefined : (now - st.grewAt) / GROW_MS;
      if (growing !== undefined && growing >= 1) st.set({ grewAt: null });

      const stale = current.current.scene !== st.doc || current.current.bodies !== st.bodies || current.current.solo !== st.solo || current.current.art !== useArt.getState().by || weight || growing !== undefined || !scene.current;
      if (stale) {
        current.current = { scene: st.doc, bodies: st.bodies, solo: st.solo, art: useArt.getState().by };
        scene.current = inkScene(st.doc, bodiesByPath(st.bodies), {
          solo: st.solo,
          art: useArt.getState().by,
          ...(growing !== undefined && growing < 1 ? { growing, growingFrom: st.grewFrom } : {}),
          held: held.current,
        });
        r.setScene(scene.current);
      }
      if (moved) r.setView(shown.current);
      if (stale || moved || dirty.current || playing || wasPlaying || lastHover !== hover.current) {
        r.setView(shown.current);
        const light = playing || st.bar > 0 ? bar : undefined;
        r.render({ ...(light === undefined ? {} : { playhead: light }), time: now / 1000, ...(hover.current ? { hover: hover.current } : {}) });
        dirty.current = false;
      }
      wasPlaying = playing;
      lastHover = hover.current;
      if (moved || size.current.w !== geoRef.current.w || size.current.h !== geoRef.current.h) {
        geoRef.current = { view: shown.current, w: size.current.w, h: size.current.h };
        setGeo(geoRef.current);
      }
    };
    const stop = frames(frame, seen);
    return () => {
      stop();
      ro.disconnect();
      themes.disconnect();
      r.dispose();
      ink.current = null;
      scene.current = null;
      window.clearTimeout(hoverTimer.current);
      stopPreview();
    };
  }, [session]);
  const geoRef = useRef(geo);

  // wheel: closer and farther around the pointer; sideways travels
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest("[data-scrolls]")) return;
      e.preventDefault();
      const st = useHorizon.getState();
      const bars = songBars(st.doc);
      const rect = el.getBoundingClientRect();
      const span = st.view.to - st.view.from;
      if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        const d = (e.deltaX / rect.width) * span;
        st.set({ view: clampView({ from: st.view.from + d, to: st.view.to + d }, bars) });
      } else st.set({ view: zoomView(st.view, barOfX(st.view, rect.width, e.clientX - rect.left), Math.exp(e.deltaY * 0.0016), bars) });
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const local = (e: { clientX: number; clientY: number }) => {
    const rect = box.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const hitAt = (x: number, y: number): InkHit => {
    const r = ink.current!;
    return scene.current ? hitInk(r.layout(), scene.current, x, y) : { kind: "sky", bar: r.barAt(x) };
  };

  const partAt = (h: InkHit): { part: string; block: Block | null } | null => {
    if (h.kind !== "part") return null;
    const part = partOfInk(h.part);
    const blockId = h.block?.split("#")[0];
    const blocks = activePath(useHorizon.getState().doc).blocks;
    const block = blocks.find((b) => b.id === blockId) ?? blocks.find((b) => b.source === part && h.bar >= b.bar && h.bar < b.bar + b.bars) ?? null;
    return { part, block };
  };

  const paintStroke = (samples: Sample[]) => {
    const b = brush.current;
    const g = b?.getContext("2d");
    if (!b || !g) return;
    const { w, h, dpr } = size.current;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (samples.length < 2) return;
    const v = shown.current;
    // one wet brush stroke: a filled ribbon as wide as the hand pressed, not a chain of dots
    const top: Array<[number, number]> = [];
    const under: Array<[number, number]> = [];
    let width = 12;
    for (let i = 0; i < samples.length; i++) {
      const z = samples[i]!;
      const a = samples[Math.max(0, i - 1)]!;
      const speed = Math.abs(z.bar - a.bar) / Math.max(1, z.t - a.t);
      const want = z.pressure !== 0.5 && z.pressure > 0 ? z.pressure * 22 : Math.max(5, 17 - speed * 160);
      width += (want - width) * 0.25;
      const x = xOfBar(v, w, z.bar);
      const y = h * 0.8 - z.height * h * 0.7;
      const tip = Math.min(1, (i + 1) / 4);
      top.push([x, y - (width / 2) * tip]);
      under.push([x, y + (width / 2) * tip]);
    }
    g.fillStyle = "rgba(22,29,32,.8)";
    g.beginPath();
    top.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    under.reverse().forEach(([x, y]) => g.lineTo(x, y));
    g.closePath();
    g.fill();
    // the dry edge of the brush
    g.strokeStyle = "rgba(22,29,32,.3)";
    g.lineWidth = 1;
    g.beginPath();
    top.forEach(([x, y], i) => (i ? g.lineTo(x, y - 4) : g.moveTo(x, y - 4)));
    g.stroke();
  };
  const clearStroke = () => {
    const b = brush.current;
    b?.getContext("2d")?.clearRect(0, 0, b.width, b.height);
  };

  const sampleOf = (e: React.PointerEvent, t0: number): Sample => {
    const p = local(e);
    return { bar: barOfX(shown.current, size.current.w, p.x), height: heightOfY(p.y, size.current.h), t: e.timeStamp - t0, pressure: e.pointerType === "pen" ? e.pressure : 0.5 };
  };

  const down = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    session.wake();
    stopPreview();
    window.clearTimeout(hoverTimer.current);
    const st = useHorizon.getState();
    const p = local(e);
    const hit = hitAt(p.x, p.y);
    const base: Drag = { kind: "tap", x0: p.x, y0: p.y, view: shown.current, block: null, part: null, bar: hit.bar, moved: false, samples: [], t0: e.timeStamp, alt: e.altKey };
    const drawing = st.redraw || gathering(st.doc);
    if (drawing && !st.growing) {
      base.kind = "stroke";
      base.samples = [sampleOf(e, e.timeStamp)];
    } else {
      const on = partAt(hit);
      if (on?.block) {
        const x = (b: number) => xOfBar(shown.current, size.current.w, b);
        const edge = Math.abs(p.x - x(on.block.bar)) < 12 ? "start" : Math.abs(p.x - x(on.block.bar + on.block.bars)) < 12 ? "end" : null;
        base.kind = edge ?? "part";
        base.block = on.block;
        base.part = on.part;
      } else base.kind = "pan";
    }
    drag.current = base;
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };

  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    const p = local(e);
    if (!d) return point(p.x, p.y);
    const dx = p.x - d.x0;
    const dy = p.y - d.y0;
    if (!d.moved && Math.hypot(dx, dy) < 5) return;
    const st = useHorizon.getState();
    if (!d.moved) {
      d.moved = true;
      if (d.kind === "part") d.kind = Math.abs(dx) >= Math.abs(dy) ? "move" : "level";
      if (d.block && d.kind !== "tap") {
        if (blockLocked(st.doc, d.block) && !(d.alt && d.kind === "move")) {
          toast({ title: "That stretch is locked", tone: "warn" });
          knock(1);
          drag.current = null;
          return;
        }
        st.select({ part: d.part!, block: d.block.id });
        st.begin();
        if (d.alt && d.kind === "move") {
          const c = copyBlock(st.doc, d.block.id, d.block.bar);
          st.edit(() => c.doc);
          d.block = activePath(useHorizon.getState().doc).blocks.find((b) => b.id === c.id) ?? d.block;
          st.select({ part: d.part!, block: c.id });
        }
        const info = useHorizon.getState().bodies[st.doc.parts.find((x) => x.id === d.part)?.path ?? ""];
        if (info?.body) void preview(info.path, info.body.bestMs);
        if (d.kind !== "level") held.current = { id: d.block.id, bar: d.block.bar, bars: d.block.bars, v: 0 };
      }
    }
    const perPx = (d.view.to - d.view.from) / size.current.w;
    const bars = songBars(st.doc);
    switch (d.kind) {
      case "stroke":
        d.samples.push(sampleOf(e, d.t0));
        paintStroke(d.samples);
        break;
      case "pan":
        st.set({ view: clampView({ from: d.view.from - dx * perPx, to: d.view.to - dx * perPx }, bars) });
        break;
      case "move":
        st.edit((doc) => moveBlock(doc, d.block!.id, snap(d.block!.bar + dx * perPx, e.shiftKey)));
        break;
      case "start":
        st.edit((doc) => stretchBlock(doc, d.block!.id, "start", snap(d.block!.bar + dx * perPx, e.shiftKey)));
        break;
      case "end":
        st.edit((doc) => stretchBlock(doc, d.block!.id, "end", snap(d.block!.bar + d.block!.bars + dx * perPx, e.shiftKey)));
        break;
      case "level": {
        const db = Math.round(Math.max(-30, Math.min(6, d.block!.gainDb - dy / 9)) * 2) / 2;
        st.edit((doc) => editBlock(doc, d.block!.id, (b) => ({ ...b, gainDb: db })));
        setTitle(`${db > 0 ? "+" : ""}${db} dB`);
        break;
      }
      default:
        break;
    }
  };

  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    stopPreview();
    if (!d) return;
    const st = useHorizon.getState();
    if (d.kind === "stroke") {
      const points = d.moved ? horizonFrom(d.samples) : null;
      if (points) {
        void session.grow(points).finally(clearStroke);
        return;
      }
      clearStroke();
      if (!d.moved) session.walk(d.bar);
      else toast({ title: "Draw it longer: left to right, at least a few bars", tone: "warn" });
      return;
    }
    if (d.moved) {
      if (d.kind === "move" || d.kind === "start" || d.kind === "end" || d.kind === "level") {
        st.end();
        knock(0.6);
      }
      setTitle("");
      return;
    }
    // a tap: choose what's under it and walk from there
    const p = local(e);
    const on = partAt(hitAt(p.x, p.y));
    st.select(on ? { part: on.part, block: on.block?.id ?? null } : null);
    session.walk(Math.max(0, Math.floor(d.bar)));
  };

  const cancel = () => {
    drag.current = null;
    held.current = null;
    useHorizon.getState().cancel();
    clearStroke();
    redraw();
  };

  /** Hovering: what's there, its outline, and after a moment its best second. */
  const point = (x: number, y: number) => {
    const st = useHorizon.getState();
    const hit = hitAt(x, y);
    const on = hit.kind === "part" ? hit.part : undefined;
    const el = box.current!;
    const drawing = st.redraw || gathering(st.doc);
    const block = partAt(hit)?.block;
    const edge = block && !drawing && [block.bar, block.bar + block.bars].some((b) => Math.abs(x - xOfBar(shown.current, size.current.w, b)) < 12);
    el.style.cursor = drawing ? "crosshair" : edge ? "ew-resize" : on ? "grab" : "default";
    if (on === hover.current) return;
    hover.current = on;
    window.clearTimeout(hoverTimer.current);
    stopPreview();
    const part = on ? st.doc.parts.find((p) => p.id === partOfInk(on)) : undefined;
    setTitle(part ? part.name : hit.kind === "plot" ? (st.doc.plots.find((p) => p.id === hit.plot)?.note ?? "") : "");
    if (part && !st.playing) {
      hoverTimer.current = window.setTimeout(() => {
        const info = useHorizon.getState().bodies[part.path];
        if (info?.body) void preview(part.path, info.body.bestMs);
      }, 500);
    }
  };

  // a name under the pointer belongs to what was there: it goes when the
  // picture changes under a still hand (a new view, sheet, card or walk)
  useEffect(() => {
    if (drag.current) return;
    hover.current = undefined;
    window.clearTimeout(hoverTimer.current);
    setTitle("");
  }, [state.doc, state.view, state.sel, state.dare, state.forking, state.overlay, state.playing]);

  const g: Geometry = { view: geo.view, w: geo.w, h: geo.h, x: (bar) => xOfBar(geo.view, geo.w, bar), bar: (x) => barOfX(geo.view, geo.w, x) };
  const doc = state.doc;
  const blocks = activePath(doc).blocks;
  const sel = state.sel;
  const chosen = sel ? blocks.filter((b) => b.source === sel.part).sort((a, b) => a.bar - b.bar) : [];
  const bars = songBars(doc);
  const zoomed = geo.view.to - geo.view.from < Math.min(bars, 48);

  const railDown = (e: React.PointerEvent, block: Block, kind: "part" | "start" | "end") => {
    if (e.button !== 0) return;
    e.stopPropagation();
    session.wake();
    const p = local(e);
    drag.current = { kind, x0: p.x, y0: p.y, view: shown.current, block, part: block.source, bar: barOfX(shown.current, size.current.w, p.x), moved: false, samples: [], t0: e.timeStamp, alt: e.altKey };
    state.select({ part: block.source, block: block.id });
    box.current?.setPointerCapture?.(e.pointerId);
  };

  return (
    <div
      ref={box}
      className={s.scroll}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      onPointerLeave={() => {
        if (drag.current) return;
        hover.current = undefined;
        window.clearTimeout(hoverTimer.current);
        stopPreview();
        setTitle("");
      }}
      onDoubleClick={(e) => {
        const st = useHorizon.getState();
        if (gathering(st.doc) || (e.target as HTMLElement).closest("button")) return;
        st.set({ view: sceneView(barOfX(shown.current, size.current.w, local(e).x), songBars(st.doc), 16) });
        onZoomIn?.();
      }}
    >
      <canvas ref={canvas} className={s.painting} data-tip-off="" role="img" aria-label={describe(state)} />
      <canvas ref={brush} className={s.brush} aria-hidden="true" />

      {/* effects laid over stretches, in their own material */}
      {blocks.flatMap((b) =>
        b.effects.map((fx) => {
          const def = effect(fx.effect);
          const from = b.bar + fx.at;
          const len = fx.bars > 0 ? Math.min(fx.bars, b.bars - fx.at) : b.bars - fx.at;
          return (
            <button
              key={`${b.id}:${fx.id}`}
              type="button"
              className={s.fxBand}
              data-effect={fx.effect}
              style={{ ...(def?.skin as React.CSSProperties), left: g.x(from), width: Math.max(8, g.x(from + len) - g.x(from)) }}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => state.select({ part: b.source, block: b.id })}
              data-tip={`${def?.name ?? fx.effect} over bars ${Math.floor(from) + 1} to ${Math.ceil(from + len)}`}
            >
              <span>{def?.name ?? fx.effect}</span>
            </button>
          );
        }),
      )}

      {/* section names along the top, like notes on a mount */}
      {!zoomed &&
        !gathering(doc) &&
        activePath(doc).sections.map((sec) => {
          const room = Math.max(0, g.x(sec.bar + sec.bars) - g.x(sec.bar));
          // a stub of a name ("W…") says nothing; the tick alone marks the place
          return (
            <span key={sec.id} className={s.section} style={{ left: g.x(sec.bar), maxWidth: room }}>
              {room >= sec.name.length * 6 + 8 ? sec.name : ""}
            </span>
          );
        })}

      {zoomed && <Ruler g={g} bars={bars} />}

      {!gathering(doc) && !state.redraw && !sel && !state.dare && blocks.length > 0 && g.x(bars) < geo.w + 2 && g.x(bars) > geo.w * 0.3 && (
        <button
          type="button"
          className={s.whereNext}
          style={{ left: Math.min(geo.w - 112, g.x(bars) - 56), top: geo.h * 0.62 }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => openForks(session, null)}
          data-tip="The path splits into three next stretches (F)"
        >
          <span aria-hidden="true">⑃</span> Where next?
        </button>
      )}

      {/* the chosen part's stretches, as brass rods with weights */}
      {sel && !state.redraw && (
        <div className={s.rail} role="group" aria-label={`Stretches of ${doc.parts.find((p) => p.id === sel.part)?.name ?? "the part"}`}>
          {chosen.map((b) => {
            const left = g.x(held.current?.id === b.id ? held.current.bar : b.bar);
            const right = g.x((held.current?.id === b.id ? held.current.bar : b.bar) + b.bars);
            const lock = blockLocked(doc, b);
            return (
              <div key={b.id} className={cx(s.rod, sel.block === b.id && s.rodOn, b.muted && s.rodMuted)} style={{ left, width: Math.max(14, right - left) }}>
                <span className={s.weight} onPointerDown={(e) => railDown(e, b, "start")} aria-hidden="true" />
                <button
                  type="button"
                  className={s.rodBody}
                  aria-pressed={sel.block === b.id}
                  aria-label={`Bars ${b.bar + 1} to ${b.bar + b.bars}${lock ? ", locked" : ""}${b.muted ? ", muted" : ""}`}
                  data-tip="Drag to move (Shift: half bars, Alt: copy). Arrows nudge."
                  onPointerDown={(e) => railDown(e, b, "part")}
                  onClick={() => state.select({ part: b.source, block: b.id })}
                  onFocus={() => state.select({ part: b.source, block: b.id })}
                >
                  {lock ? "🔒" : ""}
                </button>
                <span className={s.weight} onPointerDown={(e) => railDown(e, b, "end")} aria-hidden="true" />
              </div>
            );
          })}
        </div>
      )}

      <Tracing g={g} />
      <Plots g={g} session={session} />
      <Stones g={g} />

      {children?.(g)}
      {title && (
        <div className={s.hoverName} role="status">
          {title}
        </div>
      )}
    </div>
  );
}

function Ruler({ g, bars }: { g: Geometry; bars: number }) {
  const step = g.view.to - g.view.from > 24 ? 4 : 2;
  const marks: number[] = [];
  for (let b = Math.max(0, Math.ceil(g.view.from / step) * step); b <= Math.min(bars, g.view.to); b += step) marks.push(b);
  return (
    <div className={s.ruler} aria-hidden="true">
      {marks.map((b) => (
        <span key={b} style={{ left: g.x(b) }}>
          {b + 1}
        </span>
      ))}
    </div>
  );
}

function describe(st: HorizonState): string {
  const d = st.doc;
  if (!d.parts.length && !d.horizon.length) return "Bare silk. Drop sounds on it, or drag to draw a horizon.";
  const names = d.parts.map((p) => p.name).join(", ");
  if (gathering(d)) return `Your sounds as a landscape: ${names}. Drag from left to right to draw the horizon.`;
  return `The song as a landscape, ${songBars(d)} bars: ${names || "a sketch with no sounds yet"}. ${activePath(d)
    .sections.map((x) => `${x.name} at bar ${x.bar + 1}`)
    .join(", ")}`;
}
