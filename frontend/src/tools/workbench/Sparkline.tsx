import { useId } from "react";
import { sparkline } from "./logic";
import styles from "./Workbench.module.css";

export interface SparklineProps {
  values: readonly number[];
  width?: number;
  height?: number;
  /** For screen readers: "BPM: 80 to 95 over 6 readings". */
  label: string;
}

/** A lit sparkline: an ember line with a glow, a faint fill and a bright end dot. Static light (no animation). */
export function Sparkline({ values, width = 120, height = 32, label }: SparklineProps) {
  const id = useId();
  const s = sparkline(values, width, height);
  if (!s.last) {
    return <span className={styles.sparkEmpty} role="img" aria-label={`${label}: no readings yet`} style={{ width, height }} />;
  }
  return (
    <svg className={styles.spark} width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--light-ember)" stopOpacity="0.35" />
          <stop offset="1" stopColor="var(--light-ember)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={s.area} fill={`url(#${id})`} />
      <polyline points={s.line} fill="none" className={styles.sparkLine} strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={s.last.x} cy={s.last.y} r="2.4" className={styles.sparkDot} />
    </svg>
  );
}
