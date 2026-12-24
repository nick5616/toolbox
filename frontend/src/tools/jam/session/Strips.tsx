import { TrackName } from "@/blocks/track-name";
import { useLabel } from "@/lib/trackLabels";
/** A plain strip for each channel: enough to play, until the trays arrive. */
import { Icon, IconButton } from "@/components";
import { control, format, toNorm, toReal } from "../controls";
import { jamBoard, useJam, type Channel } from "../store";
import { Knob } from "../ui/Knob";
import { colorVar } from "../ui/palette";
import s from "./session.module.css";

const KNOBS = ["eq.high", "eq.mid", "eq.low", "filter", "echo"];

function Dial({ target, id, color }: { target: string; id: string; color?: string }) {
  useJam((j) => j.values[`${target}/${id}`]);
  const def = control(id)!;
  const board = jamBoard();
  const v = board.value(target, id);
  return <Knob label={def.label} value={toNorm(def, v)} rest={toNorm(def, board.rest(target, id))} text={format(def, v)} tip={def.tip} color={color} onChange={(n) => board.set(target, id, toReal(def, n))} />;
}

function Fader({ target, label, color }: { target: string; label: string; color?: string }) {
  useJam((j) => j.values[`${target}/gain`]);
  const def = control("gain")!;
  const board = jamBoard();
  const v = board.value(target, "gain");
  return (
    <input
      type="range"
      className={s.fader}
      style={color ? ({ "--strip": color } as React.CSSProperties) : undefined}
      aria-label={`${label} volume`}
      aria-valuetext={format(def, v)}
      data-tip={`Volume ${format(def, v)}`}
      min={def.min}
      max={def.max}
      step={0.5}
      value={v}
      onChange={(e) => board.set(target, "gain", Number(e.target.value))}
      onDoubleClick={() => board.set(target, "gain", board.rest(target, "gain"))}
    />
  );
}

function Toggle({ target, id, label, letter }: { target: string; id: "mute" | "solo"; label: string; letter: string }) {
  const on = useJam((j) => (j.values[`${target}/${id}`] ?? 0) >= 0.5);
  return (
    <button type="button" className={s.toggle} aria-pressed={on} aria-label={`${id === "mute" ? "Mute" : "Solo"} ${label}`} data-kind={id} data-tip={id === "mute" ? "Mute (follows Snap)" : "Solo (follows Snap)"} onClick={() => jamBoard().toggle(target, id)}>
      {letter}
    </button>
  );
}

function Strip({ c }: { c: Channel }) {
  const color = colorVar(c.role);
  const name = useLabel(c.path, c.name);
  return (
    <div className={s.strip} role="group" aria-label={name} style={{ "--strip": color } as React.CSSProperties} data-missing={c.missing || undefined}>
      <div className={s.stripHead}>
        <span className={s.stripName} data-tip={c.path}>
          <TrackName path={c.path} own={c.name} />
        </span>
        <IconButton icon="x" size="sm" variant="ghost" label={`Take ${name} off the stage`} onClick={() => void jamBoard().removeChannel(c.id)} />
      </div>
      {c.missing && (
        <p className={s.missing}>
          <Icon name="triangle-alert" size={12} /> File missing
        </p>
      )}
      <div className={s.knobs}>
        {KNOBS.map((id) => (
          <Dial key={id} target={c.id} id={id} color={color} />
        ))}
      </div>
      <div className={s.stripFoot}>
        <Toggle target={c.id} id="mute" label={name} letter="M" />
        <Toggle target={c.id} id="solo" label={name} letter="S" />
        <button type="button" className={s.side} aria-label={`${name} is on side ${c.side.toUpperCase()}. Move it to the other`} data-tip="Which side of the crossfader (ends the take)" onClick={() => void jamBoard().setSide(c.id, c.side === "a" ? "b" : "a")}>
          {c.side.toUpperCase()}
        </button>
      </div>
      <Fader target={c.id} label={name} color={color} />
    </div>
  );
}

const LOOPS = [1, 2, 4, 8];
const JUMPS = [-16, -4, 4, 16];

function Deck({ side }: { side: "a" | "b" }) {
  const loop = useJam((j) => j.values[`${side}/loop`] ?? 0);
  const bpm = useJam((j) => j.tempoBpm);
  const board = jamBoard();
  return (
    <div className={s.deck} role="group" aria-label={`Side ${side.toUpperCase()}`}>
      <span className={s.deckName}>Side {side.toUpperCase()}</span>
      <span className={s.deckRow}>
        {LOOPS.map((bars) => (
          <button key={bars} type="button" aria-pressed={Math.abs(loop - (bars * 240) / bpm) < 1e-6} aria-label={`Loop ${bars} bar${bars > 1 ? "s" : ""} on side ${side.toUpperCase()}`} data-tip="Loop (follows Snap)" onClick={() => board.loop(side, bars)}>
            {bars}
          </button>
        ))}
      </span>
      <span className={s.deckRow}>
        {JUMPS.map((n) => (
          <button key={n} type="button" aria-label={`Jump side ${side.toUpperCase()} ${n > 0 ? "forward" : "back"} ${Math.abs(n)} beats`} data-tip="Beat jump (follows Snap)" onClick={() => board.jump(side, n)}>
            {n > 0 ? `+${n}` : n}
          </button>
        ))}
      </span>
      <Fader target={side} label={`Side ${side.toUpperCase()}`} />
    </div>
  );
}

function Master() {
  useJam((j) => j.values["master/xfade"]);
  useJam((j) => j.values["master/tempo"]);
  const board = jamBoard();
  const x = board.value("master", "xfade");
  const tempo = board.value("master", "tempo");
  const bpm = useJam((j) => j.tempoBpm);
  return (
    <div className={s.master} role="group" aria-label="Everything">
      <label>
        <span>A</span>
        <input type="range" min={-1} max={1} step={0.02} value={x} aria-label="Crossfader, side A to side B" onChange={(e) => board.set("master", "xfade", Number(e.target.value))} onDoubleClick={() => board.set("master", "xfade", 0)} />
        <span>B</span>
      </label>
      <label>
        <span>{(bpm * tempo).toFixed(1)} BPM</span>
        <input type="range" min={0.84} max={1.16} step={0.002} value={tempo} aria-label="Tempo, speed and pitch together" aria-valuetext={`${(bpm * tempo).toFixed(1)} beats a minute`} onChange={(e) => board.set("master", "tempo", Number(e.target.value))} onDoubleClick={() => board.set("master", "tempo", 1)} />
      </label>
      <Dial target="master" id="filter" />
    </div>
  );
}

export function Strips() {
  const channels = useJam((j) => j.channels);
  return (
    <div className={s.desk}>
      <div className={s.strips}>
        {channels.map((c) => (
          <Strip key={c.id} c={c} />
        ))}
      </div>
      <div className={s.shared}>
        <Deck side="a" />
        <Master />
        <Deck side="b" />
      </div>
    </div>
  );
}
