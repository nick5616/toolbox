/**
 * A channel fader in a milled slot, with the level beside it: the bar is the
 * loudness now, the line the loudest of the last second and a half.
 */
import { useRef } from "react";
import { jamBoard } from "../store";
import { faderTaper, linearTaper, useAdjust, useControl, useFrame, type Taper } from "./hooks";
import s from "./metal.module.css";

export interface FaderProps {
  target: string;
  id: string;
  label: string;
  axis?: "x" | "y";
  color?: string;
  taper?: Taper;
  /** Marks along the slot, as real values with their names. */
  ticks?: ReadonlyArray<readonly [number, string]>;
  detent?: number;
}

export const GAIN_TICKS: ReadonlyArray<readonly [number, string]> = [[6, "+6"], [0, "0"], [-6, "6"], [-15, "15"], [-30, "30"], [-60, "∞"]];

export function Fader({ target, id, label, axis = "y", color, taper, ticks, detent }: FaderProps) {
  const track = useRef<HTMLSpanElement>(null);
  const def = useControl(target, id).def;
  const t = taper ?? (id === "gain" ? faderTaper : linearTaper(def));
  const { held, pos, props } = useAdjust(label, target, id, { axis, taper: t, detent, travel: axis === "y" ? (track.current?.clientHeight || 160) : (track.current?.clientWidth || 200) });
  const at = axis === "y" ? { bottom: `${pos * 100}%` } : { left: `${pos * 100}%` };
  return (
    <div {...props} className={s.fader} data-axis={axis} style={color ? ({ "--hue": color } as React.CSSProperties) : undefined} data-tip={`${label} ${held.text}. Double-click resets; Shift for fine.`}>
      <span ref={track} className={s.track}>
        {ticks?.map(([v, name]) => (
          <span key={name} className={s.tick} style={axis === "y" ? { bottom: `${t.toPos(v) * 100}%` } : { left: `${t.toPos(v) * 100}%` }} aria-hidden="true">
            <i>{name}</i>
          </span>
        ))}
        <span className={s.slot} />
        <span className={s.cap} style={at} />
      </span>
    </div>
  );
}

/** A true level: what is leaving this channel, side or the whole board. */
export function Meter({ target, axis = "y", label }: { target: string; axis?: "x" | "y"; label: string }) {
  const bar = useRef<HTMLSpanElement>(null);
  const line = useRef<HTMLSpanElement>(null);
  const root = useRef<HTMLSpanElement>(null);
  const peak = useRef({ v: 0, t: 0, last: -1 });
  useFrame((now) => {
    const l = jamBoard().engine?.levels(target);
    // -48 dB to +3 dB.
    const pos = (g: number) => (g > 1e-4 ? Math.max(0, Math.min(1, (20 * Math.log10(g) + 48) / 51)) : 0);
    const playing = jamBoard().engine?.state().playing;
    const rms = l && playing ? pos(l.rms * Math.SQRT2) : 0;
    const top = l && playing ? pos(l.peak) : 0;
    const p = peak.current;
    if (top >= p.v || now - p.t > 1500) {
      p.v = top;
      p.t = now;
    }
    const key = Math.round(rms * 200) * 1000 + Math.round(p.v * 200);
    if (key === p.last) return;
    p.last = key;
    const cut = `${((1 - rms) * 100).toFixed(1)}%`;
    if (bar.current) bar.current.style.clipPath = axis === "y" ? `inset(${cut} 0 0 0)` : `inset(0 ${cut} 0 0)`;
    if (line.current) {
      line.current.style[axis === "y" ? "bottom" : "left"] = `${p.v * 100}%`;
      line.current.style.opacity = p.v > 0.01 ? "1" : "0";
    }
    root.current?.toggleAttribute("data-hot", p.v > (48 - 1) / 51);
  });
  return (
    <span ref={root} className={s.meter} data-axis={axis} role="img" aria-label={`${label} level`}>
      <span ref={bar} className={s.level} />
      <span ref={line} className={s.peak} />
    </span>
  );
}
