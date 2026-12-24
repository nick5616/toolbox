/** A twist's own settings: the bars it works between, over the print's sections, and its dials. */
import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { clockOf } from "../time";
import type { Print, Twist } from "../model";
import { useOverprint } from "../session";
import s from "./TwistDials.module.css";

interface Dial {
  id: string;
  name: string;
  unit: string;
  min: number;
  max: number;
  step: number;
}

const ORDINAL = ["", "every one", "every other one", "every 3rd", "every 4th", "every 5th", "every 6th"];
const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** A dial's value as a person would say it. */
export function said(d: Pick<Dial, "unit">, v: number): string {
  switch (d.unit) {
    case "bars":
      return v === 0.5 ? "half a bar" : plural(v, "bar");
    case "beats":
      return v >= 4 && v % 4 === 0 ? plural(v / 4, "bar") : plural(Math.round(v * 10) / 10, "beat");
    case "beat":
      return v % 1 ? `the & of ${Math.floor(v)}` : `beat ${v}`;
    case "times":
      return v === 1 ? "once" : `${v} times`;
    case "%":
      return `${Math.round(v)}%`;
    case "nth":
      return ORDINAL[v] ?? `every ${v}`;
    case "sections":
      return plural(v, "section");
    case "speed":
      return `1/${2 ** v} note`;
    default:
      return String(v);
  }
}

export function TwistDials({ print, twist, dials, onSet }: { print: Print; twist: Twist; dials: Dial[]; onSet(set: Record<string, number>, key: string): void }) {
  const at = useOverprint((x) => x.press?.twistAt[twist.id]);
  const set = (twist.set ?? {}) as Record<string, number>;
  const value = (id: string, fallback: number) => set[id] ?? at?.[id] ?? fallback;
  const put = (more: Record<string, number>) => onSet({ ...set, ...more }, `twist:${twist.id}:${Object.keys(more).join()}`);
  const from = Math.min(value("from", 0), print.bars);
  const to = Math.min(value("to", print.bars), print.bars);
  const moved = Object.keys(set).length > 0;
  return (
    <div className={s.dials}>
      <Between print={print} from={from} to={to} onSet={(f, t) => put({ from: f, to: t })} />
      {dials.map((d) => {
        const v = value(d.id, d.min);
        if (d.unit === "switch")
          return (
            <label key={d.id} className={s.switch}>
              <input type="checkbox" checked={v >= 0.5} onChange={(e) => put({ [d.id]: e.target.checked ? 1 : 0 })} />
              {d.name}
            </label>
          );
        return (
          <label key={d.id} className={s.dial}>
            <span>{d.name}</span>
            <input type="range" min={d.min} max={d.max} step={d.step} value={v} aria-valuetext={said(d, v)} onChange={(e) => put({ [d.id]: Number(e.target.value) })} />
            <b>{said(d, v)}</b>
          </label>
        );
      })}
      {moved && (
        <button type="button" className={s.back} onClick={() => onSet({}, "")}>
          Back to how it came
        </button>
      )}
    </div>
  );
}

/** Two ends on the print's own sections; the middle moves both. */
export function Between({ print, from, to, onSet }: { print: Print; from: number; to: number; onSet(from: number, to: number): void }) {
  const track = useRef<HTMLDivElement>(null);
  const grip = useRef<{ what: "from" | "to" | "both"; at: number; from: number; to: number } | null>(null);
  const total = Math.max(1, print.bars);
  const pct = (bar: number) => `${(100 * bar) / total}%`;
  const barOf = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.max(0, Math.min(total, ((x - r.left) / Math.max(1, r.width)) * total));
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const at = barOf(e.clientX);
    const inside = at > from + total * 0.03 && at < to - total * 0.03 && to - from < total;
    // the nearer end comes to the pointer
    const what = inside && Math.min(at - from, to - at) > total * 0.05 ? "both" : Math.abs(at - from) < Math.abs(at - to) ? "from" : "to";
    grip.current = { what, at, from, to };
    e.currentTarget.setPointerCapture(e.pointerId);
    move(e);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const g = grip.current;
    if (!g) return;
    const at = barOf(e.clientX);
    let f = g.from;
    let t = g.to;
    if (g.what === "from") f = Math.min(Math.round(at), g.to - 1);
    else if (g.what === "to") t = Math.max(Math.round(at), g.from + 1);
    else {
      const by = Math.max(-g.from, Math.min(total - g.to, Math.round(at - g.at)));
      f += by;
      t += by;
    }
    if (f !== from || t !== to) onSet(Math.max(0, f), Math.min(total, t));
  };
  const keys = (what: "from" | "to") => (e: KeyboardEvent) => {
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -4, PageUp: 4 }[e.key];
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    if (what === "from") onSet(Math.max(0, Math.min(to - 1, from + by)), to);
    else onSet(from, Math.max(from + 1, Math.min(total, to + by)));
  };
  const sec = (bar: number) => {
    const n = Math.round(clockOf(print).at(bar));
    return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
  };
  const thumb = (what: "from" | "to", bar: number) => (
    <span
      role="slider"
      tabIndex={0}
      className={s.end}
      style={{ left: pct(bar) }}
      aria-label={what === "from" ? "Starts at bar" : "Ends at bar"}
      aria-valuemin={1}
      aria-valuemax={total + 1}
      aria-valuenow={Math.round(bar) + 1}
      onKeyDown={keys(what)}
    />
  );
  return (
    <div className={s.between}>
      <div className={s.said}>
        <span>From bar {Math.round(from) + 1}</span>
        <em>
          {sec(from)} to {sec(to)}
        </em>
        <span>to bar {Math.round(to) + 1}</span>
      </div>
      <div ref={track} className={s.track} onPointerDown={down} onPointerMove={move} onPointerUp={() => (grip.current = null)} onPointerCancel={() => (grip.current = null)}>
        {print.sections.map((x, i) => (
          <i key={`${x.bar}-${i}`} title={x.name} data-lift={x.color === "pink"} style={{ left: pct(x.bar), width: pct(x.bars) } as CSSProperties} />
        ))}
        <span className={s.span} style={{ left: pct(from), width: pct(to - from) }} />
        {thumb("from", from)}
        {thumb("to", to)}
      </div>
    </div>
  );
}
