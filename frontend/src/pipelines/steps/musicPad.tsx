import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import styles from "./music.module.css";

export const PAD_POINTS = 24;

/** Reads "0.2 0.6 0.9" as PAD_POINTS heights (empty = flat at `empty`). */
export function toPoints(values: readonly number[], empty = 0.5): number[] {
  return Array.from({ length: PAD_POINTS }, (_, i) => {
    if (values.length === 0) return empty;
    const at = (i / (PAD_POINTS - 1)) * (values.length - 1);
    const a = values[Math.floor(at)] ?? empty;
    const b = values[Math.ceil(at)] ?? a;
    return a + (b - a) * (at - Math.floor(at));
  });
}

const round = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 100) / 100;

/** Draw a line, left to right over the length of the piece. Arrow keys work too. */
export function Pad({ points, onChange, label }: { points: number[]; onChange: (next: number[]) => void; label: string }) {
  const ref = useRef<SVGSVGElement>(null);
  const last = useRef<{ i: number; v: number } | null>(null);
  const live = useRef(points);
  live.current = points;
  const [cursor, setCursor] = useState(0);

  const draw = (e: PointerEvent<SVGSVGElement>) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || box.width === 0) return;
    const i = Math.round(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width)) * (PAD_POINTS - 1));
    const v = round(1 - (e.clientY - box.top) / box.height);
    const from = last.current ?? { i, v };
    const next = [...live.current];
    for (let k = Math.min(from.i, i); k <= Math.max(from.i, i); k++) {
      next[k] = i === from.i ? v : round(from.v + ((v - from.v) * (k - from.i)) / (i - from.i));
    }
    last.current = { i, v };
    live.current = next;
    onChange(next);
  };

  const key = (e: KeyboardEvent) => {
    const step = e.key === "ArrowUp" ? 0.1 : e.key === "ArrowDown" ? -0.1 : 0;
    const move = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step && !move) return;
    e.preventDefault();
    if (move) setCursor((c) => Math.min(PAD_POINTS - 1, Math.max(0, c + move)));
    else onChange(points.map((v, i) => (i === cursor ? round(v + step) : v)));
  };

  const xy = points.map((v, i) => `${(i / (PAD_POINTS - 1)) * 240},${66 - v * 62}`).join(" ");
  return (
    <svg
      ref={ref}
      className={styles.pad}
      viewBox="0 0 240 70"
      preserveAspectRatio="none"
      role="application"
      aria-label={`${label}. Drag to draw; arrow keys move and raise.`}
      tabIndex={0}
      onKeyDown={key}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        last.current = null;
        draw(e);
      }}
      onPointerMove={(e) => {
        if (e.buttons & 1) draw(e);
      }}
    >
      <polygon className={styles.padFill} points={`0,70 ${xy} 240,70`} />
      <polyline className={styles.padLine} points={xy} />
      <line className={styles.padCursor} x1={(cursor / (PAD_POINTS - 1)) * 240} x2={(cursor / (PAD_POINTS - 1)) * 240} y1="0" y2="70" />
    </svg>
  );
}
