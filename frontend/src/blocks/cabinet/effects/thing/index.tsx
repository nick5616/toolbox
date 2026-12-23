import thing from "../../../dsp/thing/dsp";
import { fullParams } from "../../params";
import { seeded } from "../../random";
import type { EffectDef, EffectKnobProps } from "../../types";
import { useKnob } from "../../useKnob";
import { THING_PRESETS } from "./presets";
import styles from "./knob.module.css";

/** An eye that opens as you turn it up. */
function EyeKnob(props: EffectKnobProps) {
  const bind = useKnob(props);
  return (
    <div {...bind} className={styles.knob} data-tip={props.tip}>
      <span className={styles.eye} style={{ "--v": props.value } as React.CSSProperties} aria-hidden="true">
        <span className={styles.ball} />
        <span className={styles.lid} />
        <span className={styles.lid2} />
      </span>
      <span className={styles.label}>{props.label}</span>
      <span className={styles.text} data-knob-value="">
        {props.text}
      </span>
    </div>
  );
}

const def: EffectDef = {
  id: "thing",
  name: "The Thing in the Well",
  line: "It eats your sound and says it back wrong.",
  dsp: thing,
  presets: THING_PRESETS,
  big: {
    label: "Poke it",
    tip: "Loud: it screams back the last thing it swallowed (held under a ceiling)",
    press(h) {
      h.trigger("poke");
    },
  },
  surprise(seed) {
    const r = seeded(seed);
    // two or three throats lead; the rest only murmur
    const ids = ["weight", "growl", "gurgle", "whisper", "shriek", "choir"];
    const lead = new Set([r.pick(ids), r.pick(ids), r.pick(ids)]);
    const out: Record<string, number> = {};
    for (const id of ids) out[id] = lead.has(id) ? r.between(0.55, 1) : r.between(0, 0.25);
    out.hunger = r.between(0.2, 0.95);
    out.well = r.between(0.1, 0.8);
    return fullParams(thing.params, out);
  },
  skin: {
    "--fx-bg": "#060706",
    "--fx-ink": "#d9d4c4",
    "--fx-soft": "#8c887b",
    "--fx-line": "#1f211c",
    "--fx-acc": "#a8382a",
    "--fx-acc-ink": "#f4e9dc",
  },
  Knob: EyeKnob,
  loadScene: () => import("./scene").then((m) => m.createThingScene),
};

export default def;
