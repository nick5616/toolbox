/**
 * A small light in the app bar while the graphics card is doing the work: a
 * card with its fan turning. It follows what the AI engine reports about the
 * work in hand, not whether a card is fitted.
 */
import { useDeps } from "@/state/deps";
import styles from "./CardLight.module.css";

export function CardLight() {
  const { busy, name } = useDeps((s) => s.card);
  if (!busy) return null;
  const tip = `Your ${/nvidia/i.test(name) ? name : `NVIDIA ${name}`.trim()} is doing this work`;
  return (
    <span className={styles.light} role="status" aria-label={tip} data-tip={tip} data-testid="card-light">
      <svg width="18" height="14" viewBox="0 0 18 14" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M1 1v12M1 2.5h15.4v8H1M4 10.5V13h6v-2.5" />
        <g className={styles.fan}>
          <circle cx="10.5" cy="6.5" r="2.7" />
          <path d="M10.5 3.8v5.4M7.8 6.5h5.4" />
        </g>
      </svg>
      NVIDIA
    </span>
  );
}
