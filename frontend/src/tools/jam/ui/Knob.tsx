/** A machined knob: drag up or down, arrow keys, double-click to rest. */
import { useRef } from "react";
import s from "./knob.module.css";

export interface KnobProps {
  label: string;
  /** 0..1 */
  value: number;
  rest: number;
  text: string;
  tip: string;
  color?: string;
  onChange: (value: number) => void;
}

export function Knob({ label, value, rest, text, tip, color, onChange }: KnobProps) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const angle = -135 + value * 270;
  return (
    <div className={s.knob} style={color ? ({ "--knob-color": color } as React.CSSProperties) : undefined}>
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(value * 100)}
        aria-valuetext={text}
        data-tip={`${tip} ${text}`}
        data-moved={Math.abs(value - rest) > 0.004 || undefined}
        className={s.dial}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, v: value };
          // The touch itself is logged, so a move starts where the hand did.
          onChange(value);
        }}
        onPointerMove={(e) => {
          if (drag.current) onChange(clamp(drag.current.v + (drag.current.y - e.clientY) / (e.shiftKey ? 600 : 140)));
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onDoubleClick={() => onChange(rest)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 0.01 : 0.05;
          let v: number | null = null;
          if (e.key === "ArrowUp" || e.key === "ArrowRight") v = value + step;
          else if (e.key === "ArrowDown" || e.key === "ArrowLeft") v = value - step;
          else if (e.key === "Home") v = 0;
          else if (e.key === "End") v = 1;
          else if (e.key === "Backspace" || e.key === "Delete") v = rest;
          if (v === null) return;
          e.preventDefault();
          e.stopPropagation();
          onChange(clamp(v));
        }}
      >
        <span className={s.arc} style={{ "--from": `${Math.min(value, rest) * 270}deg`, "--to": `${Math.max(value, rest) * 270}deg` } as React.CSSProperties} />
        <span className={s.cap}>
          <span className={s.mark} style={{ transform: `rotate(${angle}deg)` }} />
        </span>
      </div>
      <span className={s.label}>{label}</span>
    </div>
  );
}
