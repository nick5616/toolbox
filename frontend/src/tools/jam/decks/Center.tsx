/** What both sides share: the crossfader, the tempo fader, echo out and the whole board's filter. */
import { jamBoard, useJam } from "../store";
import { Fader, Meter } from "./Fader";
import { useControl } from "./hooks";
import { Knob } from "./Knob";
import { Value } from "./Value";
import s from "./Decks.module.css";

const TEMPO = { toPos: (v: number) => Math.max(0, Math.min(1, (v - 0.84) / 0.32)), toValue: (p: number) => 0.84 + p * 0.32 };

export function Center() {
  const bpm = useJam((j) => j.tempoBpm);
  const tempo = useControl("master", "tempo");
  const out = useControl("master", "gain").value <= -59;
  const playingBpm = (bpm * tempo.value).toFixed(1);
  const pct = (tempo.value - 1) * 100;
  return (
    <div className={s.center} role="group" aria-label="Both sides">
      <div className={s.cross}>
        <span className={s.end} data-side="a" aria-hidden="true">
          A
        </span>
        <span className={s.crossBody}>
          <Fader target="master" id="xfade" label="Crossfader, side A to side B" axis="x" detent={0.035} ticks={[[0, "0"], [-0.5, "a"], [0.5, "b"]]} />
          <span className={s.groupName}>CROSSFADER</span>
        </span>
        <span className={s.end} data-side="b" aria-hidden="true">
          B
        </span>
      </div>
      <div className={s.tempo}>
        <span className={s.crossBody}>
          <Fader target="master" id="tempo" label="Tempo, speed and pitch together" axis="x" taper={TEMPO} detent={0.025} ticks={[[1, "0"], [0.92, "-8"], [1.08, "+8"]]} />
          <span className={s.groupName}>
            TEMPO <Value target="master" id="tempo" label="Tempo" text={`${playingBpm} BPM`} />
            <span className={s.pct}>
              {pct > 0.05 ? "+" : ""}
              {pct.toFixed(1)}%
            </span>
          </span>
        </span>
      </div>
      <button type="button" className={s.echoOut} aria-pressed={out} data-tip="Throws everything into the echo and cuts it on the beat. Again to come back" onClick={() => jamBoard().echoOut(!out)}>
        ECHO OUT
      </button>
      <div className={s.master}>
        <Knob target="master" id="filter" label="Master filter" name="FILTER" />
        <span className={s.masterMeter}>
          <Meter target="master" label="Master" />
        </span>
      </div>
    </div>
  );
}
