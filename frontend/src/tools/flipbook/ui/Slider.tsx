/** A labelled range slider (ghost opacity, gain, steady). Phase 22 SPEC §3.1. */
import { useId } from "react";
import { cx } from "@/components/cx";
import styles from "./ui.module.css";

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange(v: number): void;
  /** The text shown beside the label ("40%", "-6 dB"). */
  format?(v: number): string;
  /** The tooltip (default: the label). */
  tip?: string;
  className?: string;
}

export function Slider({ label, value, min, max, step = 1, onChange, format = (v) => String(v), tip, className }: SliderProps) {
  const id = useId();
  return (
    <div className={cx(styles.slider, className)} data-tip={tip ?? label}>
      <div className={styles.sliderHead}>
        <label htmlFor={id}>{label}</label>
        <span aria-hidden="true">{format(value)}</span>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={format(value)} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}
