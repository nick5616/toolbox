import weather from "../../../dsp/weather/dsp";
import { fullParams } from "../../params";
import { seeded } from "../../random";
import type { EffectDef, EffectKnobProps } from "../../types";
import { useKnob } from "../../useKnob";
import { WEATHER_PRESETS } from "./presets";
import styles from "./knob.module.css";

function StoneKnob(props: EffectKnobProps) {
  const bind = useKnob(props);
  return (
    <div {...bind} className={styles.knob} data-tip={props.tip}>
      <span className={styles.stone} style={{ "--v": props.value } as React.CSSProperties} aria-hidden="true">
        <span className={styles.mark} />
      </span>
      <span className={styles.label}>{props.label}</span>
      <span className={styles.text} data-knob-value="">
        {props.text}
      </span>
    </div>
  );
}

let strikes = 0;

const def: EffectDef = {
  id: "weather",
  name: "Weather",
  line: "An ink landscape your sound draws, with its own climate.",
  dsp: weather,
  presets: WEATHER_PRESETS,
  big: {
    label: "Call lightning",
    tip: "A burst of high grains over thunder",
    press(h) {
      h.trigger("bolt", seeded(h.seed * 71 + ++strikes).between(0.12, 0.88));
    },
  },
  surprise(seed) {
    const r = seeded(seed);
    return fullParams(weather.params, {
      wind: r.next(),
      rain: r.next() * 0.95,
      fog: r.next() * r.next(),
      press: r.between(0.2, 0.85),
      storm: r.next(),
      lean: r.between(-1, 1),
      front: r.between(0.15, 1),
      bar: 0,
    });
  },
  skin: {
    "--fx-bg": "#e4e2d7",
    "--fx-ink": "#14232b",
    "--fx-soft": "#47565a",
    "--fx-line": "#c4c6b8",
    "--fx-acc": "#b92d1d",
    "--fx-acc-ink": "#fff4ea",
  },
  Knob: StoneKnob,
  loadScene: () => import("./scene").then((m) => m.createWeatherScene),
};

export default def;
