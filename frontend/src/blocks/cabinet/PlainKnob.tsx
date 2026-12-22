import type { EffectKnobProps } from "./types";
import { useKnob } from "./useKnob";
import styles from "./EffectPanel.module.css";

/** The knob an effect gets if it brings none of its own. */
export function PlainKnob(props: EffectKnobProps) {
  const bind = useKnob(props);
  return (
    <div {...bind} className={styles.plainKnob} data-tip={props.tip}>
      <span className={styles.dial} style={{ "--v": props.value } as React.CSSProperties} aria-hidden="true" />
      <span className={styles.knobLabel}>{props.label}</span>
      <span className={styles.knobText} data-knob-value="">
        {props.text}
      </span>
    </div>
  );
}
