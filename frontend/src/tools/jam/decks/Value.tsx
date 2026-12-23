/** A control's number under its knob: press it to type one. */
import { useState } from "react";
import { jamBoard, useJam } from "../store";
import { parseValue, useControl } from "./hooks";
import s from "./metal.module.css";

export function Value({ target, id, label, text }: { target: string; id: string; label: string; text?: string }) {
  const held = useControl(target, id);
  const bpm = useJam((j) => j.tempoBpm);
  const [typing, setTyping] = useState(false);
  const shown = text ?? held.text;
  if (!typing) {
    return (
      <button type="button" className={s.value} aria-label={`${label}: ${shown}. Type a value`} data-tip="Type a value" onClick={() => setTyping(true)}>
        {shown}
      </button>
    );
  }
  return (
    <input
      className={s.typing}
      aria-label={`${label} value`}
      autoFocus
      defaultValue={shown}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={(e) => {
        const v = e.currentTarget.value === e.currentTarget.defaultValue ? null : parseValue(held.def, e.currentTarget.value, bpm);
        if (v !== null) jamBoard().set(target, id, v);
        setTyping(false);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") setTyping(false);
      }}
    />
  );
}
