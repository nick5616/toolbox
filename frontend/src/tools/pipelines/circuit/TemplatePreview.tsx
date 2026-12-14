import { Fragment } from "react";
import { Icon, cx } from "@/components";
import { LIGHT } from "@/forge/light";
import { useLightActive } from "./useLightActive";
import styles from "./Circuit.module.css";

/** The most tools a preview shows; the rest are summed up in a "+n". */
export const PREVIEW_MAX = 7;

/**
 * A template as a small lit circuit: its tools as machined chips joined by wires.
 * While the card is hovered (`lit`), the chips glow and light flows through the wires.
 */
export function TemplatePreview({ icons, lit }: { icons: readonly string[]; lit: boolean }) {
  const moving = useLightActive();
  const shown = icons.slice(0, PREVIEW_MAX);
  const more = icons.length - shown.length;
  return (
    <span className={cx(styles.preview, lit && styles.previewOn)} aria-hidden="true" data-testid="template-preview" data-lit={lit} data-tip="The tools this template uses, in order">
      {shown.map((icon, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <svg className={styles.link} viewBox="0 0 20 4" preserveAspectRatio="none">
              <line x1="0" y1="2" x2="20" y2="2" className={styles.linkCore} />
              {lit && moving && <line x1="0" y1="2" x2="20" y2="2" className={cx(styles.linkDash, LIGHT.flow)} data-flow="" />}
            </svg>
          )}
          <span className={styles.chip}>
            <Icon name={icon} size={14} />
          </span>
        </Fragment>
      ))}
      {more > 0 && <span className={styles.more}>+{more}</span>}
    </span>
  );
}
