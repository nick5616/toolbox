import shaft from "../../../dsp/no-far-side/dsp";
import { fullParams } from "../../params";
import { seeded } from "../../random";
import type { EffectDef, EffectKnobProps } from "../../types";
import { useKnob } from "../../useKnob";
import { SHAFT_PRESETS } from "./presets";
import styles from "./knob.module.css";

function GaugeKnob(props: EffectKnobProps) {
  const bind = useKnob(props);
  return (
    <div {...bind} className={styles.knob} data-tip={props.tip}>
      <span className={styles.gauge} style={{ "--v": props.value } as React.CSSProperties} aria-hidden="true" />
      <span className={styles.label}>{props.label}</span>
      <span className={styles.text} data-knob-value="">
        {props.text}
      </span>
    </div>
  );
}

const def: EffectDef = {
  id: "no-far-side",
  name: "No Far Side",
  line: "A shaft with no bottom. Something down there is awake.",
  dsp: shaft,
  presets: SHAFT_PRESETS,
  big: {
    label: "Jump",
    tip: "Hold to fall: every pass drops further and comes back stronger",
    press(h) {
      h.trigger("fall", 1);
    },
    release(h) {
      h.trigger("fall", 0);
    },
  },
  surprise(seed) {
    const r = seeded(seed);
    return fullParams(shaft.params, {
      far: r.between(0.1, 1),
      sink: r.next() * r.next() * 200,
      memory: r.between(0.3, 0.95),
      dread: r.next(),
      light: r.between(0.1, 0.9),
      mix: r.between(0.35, 0.8),
      hold: 0,
    });
  },
  skin: {
    "--fx-bg": "#0a0d12",
    "--fx-ink": "#dbe6ec",
    "--fx-soft": "#8fa3b0",
    "--fx-line": "#222b35",
    "--fx-acc": "#9ad6e0",
    "--fx-acc-ink": "#071418",
  },
  Knob: GaugeKnob,
  loadScene: () => import("./scene").then((m) => m.createShaftScene),
};

export default def;
