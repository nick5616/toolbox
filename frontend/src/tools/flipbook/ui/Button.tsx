/**
 * Flipbook's button (Phase 22 SPEC §3.1): chunky, a 2 px ink outline, a press
 * that drops 1 px. Every button has a tooltip (`tip`, read by the shell's
 * TooltipLayer) and, when icon-only, an `aria-label`. A disabled button stays
 * focusable and hoverable (`aria-disabled`) and says why in its tooltip.
 */
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { cx } from "@/components/cx";
import { Icon } from "@/components/Icon";
import { FlipIcon, type GlyphName } from "./icons";
import styles from "./ui.module.css";

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "disabled" | "aria-label"> {
  /** The tooltip (and the accessible name of an icon-only button). */
  tip: string;
  /** lucide icon name registered in components/Icon.tsx. */
  icon?: string;
  /** Shortcut shown in the tooltip ("P", "Ctrl+Z"). */
  kbd?: string;
  /** Label text; without it (and with `icon`) the button is square. */
  children?: ReactNode;
  variant?: "default" | "primary" | "ghost" | "danger";
  /** A toggle's state (`aria-pressed`); omit for plain buttons. */
  pressed?: boolean;
  disabled?: boolean;
  /** Why it's disabled (replaces the tooltip). */
  reason?: string;
  /** A small dot in the current ink (something is set on this control). */
  dot?: boolean;
  /** One of Flipbook's own hand-inked icons (ui/icons); wins over `icon`. */
  glyph?: GlyphName;
  /** The children are only a picture (a colour chip, a size number): the tooltip is the accessible name. */
  decorative?: boolean;
  iconSize?: number;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { tip, icon, glyph, decorative, kbd, children, variant = "default", pressed, disabled, reason, dot, iconSize = 18, className, onClick, type = "button", ...rest },
  ref,
) {
  const iconOnly = decorative === true || ((icon !== undefined || glyph !== undefined) && children === undefined);
  return (
    <button
      ref={ref}
      type={type}
      aria-label={iconOnly ? tip : undefined}
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      data-tip={disabled && reason ? `${tip} — ${reason}` : tip}
      data-tip-kbd={kbd}
      className={cx(styles.btn, iconOnly && styles.icon, pressed && styles.pressed, variant !== "default" && styles[variant], className)}
      onClick={(e) => {
        if (disabled) {
          e.preventDefault();
          return;
        }
        onClick?.(e);
      }}
      {...rest}
    >
      {glyph ? <FlipIcon name={glyph} size={iconSize + 2} /> : icon ? <Icon name={icon} size={iconSize} /> : null}
      {children}
      {dot ? <span className={styles.dot} aria-hidden="true" /> : null}
    </button>
  );
});
