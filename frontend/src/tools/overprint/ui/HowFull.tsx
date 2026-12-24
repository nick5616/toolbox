/** "How full": how much is going on across the whole print. One change when she lets go. */
import { useState } from "react";
import type { Print } from "../model";
import type { Session } from "../session";
import s from "./Sheet.module.css";

export function HowFull({ print, session }: { print: Print; session: Session }) {
  const [dragging, setDragging] = useState<number | null>(null);
  const value = dragging ?? (print.density || 0.5);
  const done = () => {
    if (dragging !== null) void session.setDensity(dragging);
    setDragging(null);
  };
  return (
    <label className={s.full} data-tip="How much is going on at once, across the whole print">
      <b>How full</b>
      <input type="range" aria-label="How full the print is" min={0.05} max={1} step={0.05} value={value} onChange={(e) => setDragging(Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} />
      <span>{dragging === null && !print.density ? "as made" : `${Math.round(value * 100)}%`}</span>
    </label>
  );
}
