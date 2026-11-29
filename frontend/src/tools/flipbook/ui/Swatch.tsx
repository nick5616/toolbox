/**
 * An ink or paper swatch. `color` is document data (an ink or paper colour),
 * so it's set inline; everything around it comes from the tokens. A click
 * picks it, a double-click (or Enter on a picked one) asks to change it.
 */
import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cx } from "@/components/cx";
import styles from "./ui.module.css";

export interface SwatchProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "color" | "aria-label"> {
  /** "#rrggbb". */
  color: string;
  /** The tooltip and accessible name ("Tomato, ink 2"). */
  tip: string;
  selected?: boolean;
  small?: boolean;
  /** Double-click: change the colour. */
  onEdit?(): void;
}

export const Swatch = forwardRef<HTMLButtonElement, SwatchProps>(function Swatch({ color, tip, selected, small, onEdit, className, type = "button", ...rest }, ref) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={tip}
      aria-pressed={selected}
      data-tip={tip}
      className={cx(styles.swatch, selected && styles.selected, small && styles.small, className)}
      style={{ background: color }}
      onDoubleClick={onEdit}
      {...rest}
    />
  );
});
