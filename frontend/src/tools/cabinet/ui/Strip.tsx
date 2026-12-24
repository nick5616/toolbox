/**
 * The song at a glance: its loudness from end to end, where you are, and the
 * stretch that repeats. Click to jump, drag to repeat a stretch.
 */
import { frames, useSeen } from "@/desktop/window/frames";
import { useEffect, useMemo, useRef, useState } from "react";
import s from "./Strip.module.css";

const BINS = 480;
const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

export interface StripProps {
  seconds: number;
  loop: [number, number] | null;
  overview(n: number): Float32Array;
  position(): number;
  onSeek(sec: number): void;
  onLoop(range: [number, number] | null): void;
}

export function Strip({ seconds, loop, overview, position, onSeek, onLoop }: StripProps) {
  const box = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const at = useRef(position);
  at.current = position;
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const shape = useMemo(() => {
    const v = overview(BINS);
    let top = 0;
    for (const x of v) top = Math.max(top, x);
    let d = "M0 20";
    v.forEach((x, i) => (d += `L${i} ${20 - (x / (top || 1)) * 19}`));
    for (let i = v.length - 1; i >= 0; i--) d += `L${i} ${20 + (v[i]! / (top || 1)) * 19}`;
    return `${d}Z`;
  }, [overview]);

  const seen = useSeen();
  useEffect(() => {
    const tick = () => {
      const x = at.current();
      const left = `${((x / seconds) * 100).toFixed(1)}%`;
      if (head.current && head.current.style.left !== left) head.current.style.left = left;
      const said = `${clock(x)} / ${clock(seconds)}`;
      if (time.current && time.current.textContent !== said) time.current.textContent = said;
    };
    return frames(tick, seen);
  }, [seconds]);

  const where = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * seconds;
  };
  const shown = drag ? ([Math.min(...drag), Math.max(...drag)] as const) : loop;
  const pct = (x: number) => `${(x / seconds) * 100}%`;

  return (
    <div className={s.wrap}>
      <div
        ref={box}
        className={s.strip}
        role="slider"
        tabIndex={0}
        aria-label="Where in the song"
        aria-valuemin={0}
        aria-valuemax={Math.round(seconds)}
        aria-valuenow={Math.round(position())}
        data-tip="Click to jump. Drag to repeat a stretch. Arrows move 5 s, [ and ] mark a stretch, Escape lets go of it"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.currentTarget.setPointerCapture?.(e.pointerId);
          const x = where(e.clientX);
          setDrag([x, x]);
        }}
        onPointerMove={(e) => {
          if (drag) setDrag([drag[0], where(e.clientX)]);
        }}
        onPointerUp={(e) => {
          if (!drag) return;
          const x = where(e.clientX);
          const moved = (Math.abs(x - drag[0]) / seconds) * box.current!.clientWidth;
          setDrag(null);
          if (moved < 5) onSeek(x);
          else onLoop([drag[0], x]);
        }}
        onPointerCancel={() => setDrag(null)}
        onKeyDown={(e) => {
          const x = position();
          if (e.key === "ArrowLeft") onSeek(x - 5);
          else if (e.key === "ArrowRight") onSeek(x + 5);
          else if (e.key === "Home") onSeek(0);
          else if (e.key === "[") onLoop([x, loop && loop[1] > x ? loop[1] : seconds]);
          else if (e.key === "]") onLoop([loop && loop[0] < x ? loop[0] : 0, x]);
          else if (e.key === "Escape" && loop) onLoop(null);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <svg viewBox={`0 0 ${BINS} 40`} preserveAspectRatio="none" aria-hidden="true">
          <path d={shape} />
        </svg>
        {shown ? <div className={s.loop} style={{ left: pct(shown[0]), width: pct(shown[1] - shown[0]) }} /> : null}
        <div ref={head} className={s.head} />
      </div>
      <span ref={time} className={s.time} />
      {loop ? (
        <button type="button" className={s.unloop} data-tip="Play the whole song again (Escape on the strip)" onClick={() => onLoop(null)}>
          Repeating {clock(loop[0])}–{clock(loop[1])} ✕
        </button>
      ) : null}
    </div>
  );
}
