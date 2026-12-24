import { useState } from "react";
/** One channel: three EQ bands with their kills, the one-knob filter, mute, solo, the fader and its level. */
import { TrackName } from "@/blocks/track-name";
import { useLabel } from "@/lib/trackLabels";
import { streamOf, useMix } from "../mix/board";
import { jamBoard, useJam, type Channel } from "../store";
import { colorVar } from "../ui/palette";
import { Fader, GAIN_TICKS, Meter } from "./Fader";
import { useControl } from "./hooks";
import { Knob } from "./Knob";
import { Value } from "./Value";
import s from "./Decks.module.css";

const BANDS = [
  ["eq.high", "HI", "high"],
  ["eq.mid", "MID", "mid"],
  ["eq.low", "LOW", "low"],
] as const;

export function Kill({ target, id, label }: { target: string; id: string; label: string }) {
  const held = useControl(target, id);
  const on = held.value <= held.def.min + 0.05;
  return (
    <button
      type="button"
      className={s.kill}
      aria-pressed={on}
      aria-label={`Kill ${label}`}
      data-tip={on ? "Bring the band back" : "Cut the band out completely"}
      onClick={() => jamBoard().set(target, id, on ? 0 : held.def.min)}
    />
  );
}

export function Toggle({ target, id, label, letter }: { target: string; id: "mute" | "solo"; label: string; letter: string }) {
  const held = useControl(target, id);
  return (
    <button
      type="button"
      className={s.toggle}
      data-kind={id}
      data-waiting={held.waiting || undefined}
      aria-pressed={held.value >= 0.5}
      aria-label={`${id === "mute" ? "Mute" : "Solo"} ${label}`}
      data-tip={id === "mute" ? "Mute (follows Snap)" : "Solo (follows Snap)"}
      onClick={() => jamBoard().toggle(target, id)}
    >
      {letter}
    </button>
  );
}

export function Strip({ c, n }: { c: Channel; n: number }) {
  const color = colorVar(c.role);
  const bpm = useJam((j) => j.tempoBpm);
  const name = useLabel(c.path, c.name);
  const [naming, setNaming] = useState(false);
  // the mixer's colour for the stream it stands in, so it is the same thing everywhere
  const stream = useMix((m) => m.streams.find((x) => x.id === streamOf(c))?.color);
  return (
    <div className={s.strip} role="group" aria-label={name} style={{ "--hue": color } as React.CSSProperties} data-missing={c.missing || undefined}>
      <header className={s.stripHead} style={stream ? { boxShadow: `inset 0 3px ${stream}` } : undefined} data-tip={`${c.path}${c.bpm > 0 ? ` · ${Math.round(c.bpm * 10) / 10} BPM, played at ${bpm}` : ""}`}>
        <span className={s.num}>{n}</span>
        <span
          className={s.stripName}
          onContextMenu={(e) => {
            e.preventDefault();
            setNaming(true);
          }}
        >
          <TrackName path={c.path} own={c.name} editing={naming} onDone={() => setNaming(false)} />
          {c.missing ? " (missing)" : ""}
        </span>
      </header>
      <div className={s.eq}>
        {BANDS.map(([id, name, word]) => (
          <span key={id} className={s.band}>
            <Knob target={c.id} id={id} label={`${name} ${word}`} name={name} color={color} />
            <Kill target={c.id} id={id} label={`${name} ${word}`} />
          </span>
        ))}
        <span className={s.cfx}>
          <Knob target={c.id} id="filter" label={`${name} filter`} name="FILTER" color={color} />
        </span>
      </div>
      <div className={s.ms}>
        <Toggle target={c.id} id="mute" label={name} letter="M" />
        <Toggle target={c.id} id="solo" label={name} letter="S" />
      </div>
      <div className={s.volume}>
        <Fader target={c.id} id="gain" label={`${name} volume`} color={color} ticks={GAIN_TICKS} />
        <Meter target={c.id} label={name} />
      </div>
      <div className={s.volumeFlat}>
        <Fader target={c.id} id="gain" label={`${name} volume`} color={color} axis="x" />
        <Meter target={c.id} label={name} axis="x" />
      </div>
      <Value target={c.id} id="gain" label={`${name} volume`} />
    </div>
  );
}
