/** The same instrument as ordinary controls. */
import { control } from "../controls";
import { useControl } from "../decks/hooks";
import { jamBoard, useJam } from "../store";
import type { Instrument } from "./instruments";
import s from "./deep.module.css";

const CHANNEL_PICKS = new Set(["couples.a", "couples.b", "skin.body", "skin.skin", "phone.who", "line.who"]);

function Row({ id }: { id: string }) {
  const def = control(id)!;
  const held = useControl("master", id);
  const channels = useJam((j) => j.channels);
  const set = (v: number) => jamBoard().set("master", id, v);
  if (def.kind === "jump")
    return (
      <button type="button" className={s.moment} data-tip={def.tip} onClick={() => set(1)}>
        {def.label}
      </button>
    );
  const choices = CHANNEL_PICKS.has(id)
    ? [["-1", "Nobody"], ...channels.slice(0, 8).map((c, i) => [String(i), c.name])]
    : def.kind === "step" && def.unit !== "onoff"
      ? Array.from({ length: def.max - def.min + 1 }, (_, i) => [String(def.min + i), def.format?.(def.min + i) ?? String(def.min + i)])
      : null;
  return (
    <label className={s.row} data-tip={def.tip}>
      <span>{def.label}</span>
      {choices ? (
        <select value={String(Math.round(held.value))} onChange={(e) => set(Number(e.target.value))}>
          {choices.map(([v, name]) => (
            <option key={v} value={v}>
              {name}
            </option>
          ))}
        </select>
      ) : def.unit === "onoff" ? (
        <input type="checkbox" checked={held.value >= 0.5} onChange={(e) => set(e.target.checked ? 1 : 0)} />
      ) : (
        <input type="range" min={def.min} max={def.max} step={(def.max - def.min) / 200} value={held.value} aria-valuetext={held.text} onChange={(e) => set(Number(e.target.value))} />
      )}
      <output>{choices || def.unit === "onoff" ? "" : held.text}</output>
    </label>
  );
}

export function PlainInstrument({ inst }: { inst: Instrument }) {
  return (
    <div className={s.plain}>
      {inst.plain.map((id) => (
        <Row key={id} id={id} />
      ))}
    </div>
  );
}
