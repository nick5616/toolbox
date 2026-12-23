/** A milled knob: knurled edge, turned face, one index line, an arc from rest. */
import { useAdjust } from "./hooks";
import { Value } from "./Value";
import s from "./metal.module.css";

export interface KnobProps {
  target: string;
  id: string;
  /** Spoken name ("Drums low"). */
  label: string;
  /** Printed name ("LOW"). */
  name?: string;
  color?: string;
  size?: "s" | "m" | "l";
  /** Print the number (press to type). */
  value?: boolean;
  text?: (v: number) => string;
}

export function Knob({ target, id, label, name, color, size = "m", value = false, text }: KnobProps) {
  const { held, pos, restPos, props } = useAdjust(label, target, id);
  const lo = Math.min(pos, restPos) * 270;
  const hi = Math.max(pos, restPos) * 270;
  const shown = text ? text(held.value) : held.text;
  return (
    <div className={s.knob} data-size={size} style={color ? ({ "--hue": color } as React.CSSProperties) : undefined}>
      <div {...props} className={s.dial} data-tip={`${held.def.tip} ${shown}. Double-click resets; Shift for fine.`}>
        <span className={s.scale} style={{ "--from": `${lo}deg`, "--to": `${hi}deg` } as React.CSSProperties} />
        <span className={s.body} />
        <span className={s.face}>
          <span className={s.mark} style={{ transform: `rotate(${-135 + pos * 270}deg)` }} />
        </span>
      </div>
      {name && <span className={s.name}>{name}</span>}
      {value && <Value target={target} id={id} label={label} text={shown} />}
    </div>
  );
}
