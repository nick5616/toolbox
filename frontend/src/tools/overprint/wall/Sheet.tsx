/**
 * One print on the line: it hangs from a peg, sways when touched, is printed in
 * front of you (first ink, then second) and answers a hover with its sound.
 */
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { hash, seedOf } from "@/blocks/looks/common/rand";
import type { PressPrint, PressState } from "@/blocks/looks/press";
import { printOn } from "../ui/press";
import { PREVIEW_SECONDS, type Previews } from "./preview";
import { push, resting, step, still } from "./sway";
import s from "./Wall.module.css";

const INK_ONE = 0.9;
const INK_TWO = 1.1;
const HOLD_MS = 380;
const DRAG_PX = 7;

export const reducedMotion = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export interface SheetProps {
  id: string;
  pp: PressPrint;
  width: number;
  label: string;
  preview: Previews;
  previewKey: string;
  /** Where the best eight seconds are, as shares of the print. */
  from: number;
  span: number;
  torn?: boolean;
  kept?: boolean;
  /** Its turn in the printing: 0 first. Undefined = already printed. */
  inking?: number;
  onPrinted?: () => void;
  /** Dragged and let go over another print. */
  onDropOn?: (target: string) => void;
  onOpen?: () => void;
  onPoint?: (on: boolean) => void;
  onKey?: (e: ReactKeyboardEvent) => void;
  /** Another sheet is being dragged over this one. */
  onDrag?: (target: string, from: string) => void;
  over?: boolean;
  marked?: boolean;
}

/** The id of the print under a point, other than one. */
function sheetUnder(x: number, y: number, not: string): string {
  for (const el of document.elementsFromPoint(x, y)) {
    const id = el.closest<HTMLElement>("[data-sheet]")?.dataset.sheet;
    if (id && id !== not) return id;
  }
  return "";
}

export function Sheet(p: SheetProps) {
  const hanger = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const rest = (hash(seedOf(p.id), 7) - 0.5) * 0.036;
  const swing = useRef(still(rest));
  const frame = useRef(0);
  const last = useRef({ x: 0, at: 0 });
  const press = useRef<{ x: number; y: number; timer: number; drag: boolean; held: boolean } | null>(null);
  const moved = useRef(false);
  const playing = p.preview.playing?.id === p.id;
  const { pp, width, torn, inking, onPrinted, from, span } = p;
  const done = useRef(onPrinted);
  done.current = onPrinted;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const px = Math.max(48, Math.round(width * dpr));

  const move = () => {
    const el = hanger.current;
    if (el) el.style.transform = `rotate(${swing.current.angle.toFixed(4)}rad)`;
  };
  const sway = (impulse: number) => {
    if (reducedMotion()) return;
    swing.current = push(swing.current, impulse);
    if (frame.current) return;
    let at = performance.now();
    const tick = (now: number) => {
      swing.current = step(swing.current, rest, (now - at) / 1000);
      at = now;
      move();
      frame.current = resting(swing.current, rest) ? 0 : requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  };
  useLayoutEffect(move);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // The picture: printed now, being printed, or carrying a playhead.
  useEffect(() => {
    const c = canvas.current;
    if (!c || !pp.groups.length) return;
    const draw = (state: PressState) => printOn(c, pp, px, { torn: !!torn, ...state });
    if (inking !== undefined && !reducedMotion()) {
      const one: PressPrint = { ...pp, groups: pp.groups.slice(0, 1), registration: pp.registration?.slice(0, 1) };
      const start = performance.now() + inking * 420;
      let raf = 0;
      let drawn = "";
      const paper = () => {
        c.width = px;
        c.height = Math.round(px * 1.2);
        c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
      };
      paper();
      const tick = (now: number) => {
        const t = (now - start) / 1000;
        if (t >= 0) {
          if (t < INK_ONE) {
            // the first plate comes down the sheet
            const k = Math.round((t / INK_ONE) * 24) / 24;
            if (drawn !== `1:${k}`) {
              drawn = `1:${k}`;
              printOn(c, one, px);
              const g = c.getContext("2d");
              g?.clearRect(0, c.height * k, c.width, c.height);
            }
          } else {
            const k = Math.min(1, Math.round(((t - INK_ONE) / INK_TWO) * 24) / 24);
            if (drawn !== `2:${k}`) {
              drawn = `2:${k}`;
              draw(k < 1 ? { progress: k } : {});
              if (k >= 1) {
                sway(0.35);
                done.current?.();
                return;
              }
            }
          }
        }
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }
    if (inking !== undefined) done.current?.();
    if (!playing) {
      draw({});
      return;
    }
    let raf = 0;
    let drawn = -1;
    const tick = () => {
      const t = p.preview.progress(p.id);
      const at = t < 0 ? -1 : Math.round((from + Math.min(1, t) * span) * 160) / 160;
      if (at !== drawn) {
        drawn = at;
        draw(at < 0 ? {} : { playhead: at });
      }
      raf = requestAnimationFrame(tick);
    };
    draw({});
    tick();
    return () => cancelAnimationFrame(raf);
  }, [pp, px, torn, inking, playing, from, span, p.preview, p.id]);

  const down = (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    p.preview.unlock();
    e.currentTarget.setPointerCapture(e.pointerId);
    moved.current = false;
    press.current = {
      x: e.clientX,
      y: e.clientY,
      drag: false,
      held: false,
      timer: window.setTimeout(() => {
        if (press.current && !press.current.drag) {
          press.current.held = true;
          moved.current = true;
          void p.preview.hold(p.previewKey, p.id);
        }
      }, HOLD_MS),
    };
  };

  const track = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const now = performance.now();
    const dx = e.clientX - last.current.x;
    if (now - last.current.at < 120) sway((dx / Math.max(1, width)) * 0.9);
    last.current = { x: e.clientX, at: now };
    const d = press.current;
    if (!d || !p.onDropOn) return;
    if (!d.drag && Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_PX) {
      d.drag = true;
      moved.current = true;
      window.clearTimeout(d.timer);
      p.preview.stop();
    }
    if (d.drag && hanger.current) {
      hanger.current.style.translate = `${e.clientX - d.x}px ${e.clientY - d.y}px`;
      hanger.current.dataset.dragging = "true";
      p.onDrag?.(sheetUnder(e.clientX, e.clientY, p.id), p.id);
    }
  };

  const up = (e: ReactPointerEvent<HTMLButtonElement>, cancelled = false) => {
    const d = press.current;
    press.current = null;
    if (!d) return;
    window.clearTimeout(d.timer);
    if (!d.drag) return;
    const el = hanger.current;
    if (el) {
      el.style.translate = "";
      delete el.dataset.dragging;
    }
    p.onDrag?.("", "");
    const target = cancelled ? "" : sheetUnder(e.clientX, e.clientY, p.id);
    if (target) p.onDropOn?.(target);
    else sway(0.9);
  };

  return (
    <div ref={hanger} className={s.hanger} data-sheet={p.id} data-kept={p.kept} data-over={p.over} data-marked={p.marked} data-playing={playing}>
      <span className={p.kept ? s.tack : s.peg} aria-hidden />
      <button
        type="button"
        className={s.sheet}
        style={{ width, height: width * 1.2 }}
        aria-label={p.label}
        data-tip-off
        onPointerEnter={(e) => {
          if (e.pointerType === "touch") return;
          last.current = { x: e.clientX, at: performance.now() };
          p.onPoint?.(true);
          void p.preview.play(p.previewKey, p.id);
        }}
        onPointerLeave={() => {
          p.onPoint?.(false);
          p.preview.leave(p.id);
        }}
        onFocus={(e) => {
          p.onPoint?.(true);
          if (e.currentTarget.matches(":focus-visible")) {
            p.preview.unlock();
            void p.preview.play(p.previewKey, p.id);
          }
        }}
        onBlur={() => {
          p.onPoint?.(false);
          p.preview.leave(p.id);
        }}
        onPointerDown={down}
        onPointerMove={track}
        onPointerUp={up}
        onPointerCancel={(e) => up(e, true)}
        onClick={() => {
          if (moved.current) {
            moved.current = false;
            return;
          }
          p.onOpen?.();
        }}
        onKeyDown={(e) => {
          p.preview.unlock();
          if (e.key === " ") {
            e.preventDefault();
            if (p.preview.playing?.held) p.preview.stop();
            else void p.preview.hold(p.previewKey, p.id);
          } else if (e.key === "Escape") p.preview.stop();
          else p.onKey?.(e);
        }}
        onKeyUp={(e) => e.key === " " && e.preventDefault()}
      >
        <canvas ref={canvas} />
      </button>
      {playing && (
        <span className={s.sounding} data-held={p.preview.playing?.held} style={{ ["--secs" as string]: `${PREVIEW_SECONDS}s` }} aria-hidden>
          <i />
          <i />
          <i />
        </span>
      )}
    </div>
  );
}
