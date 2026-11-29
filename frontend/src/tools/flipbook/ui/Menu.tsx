/**
 * A button that opens a small menu (card actions, the reel's context menu,
 * "More…"). Arrow keys move, Enter picks, Esc closes and returns focus. A
 * disabled item stays focusable and says why in its tooltip.
 */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { cx } from "@/components/cx";
import { Icon } from "@/components/Icon";
import { Button, type ButtonProps } from "./Button";
import styles from "./ui.module.css";

export interface MenuItemDef {
  id: string;
  label: string;
  icon?: string;
  /** Shown at the right ("Del", "Ctrl+C"). */
  kbd?: string;
  disabled?: boolean;
  reason?: string;
  danger?: boolean;
  onSelect(): void;
}

export interface MenuProps {
  /** The trigger's tooltip and accessible name. */
  tip: string;
  icon?: string;
  glyph?: ButtonProps["glyph"];
  items: readonly (MenuItemDef | "sep")[];
  label?: ReactNode;
  variant?: ButtonProps["variant"];
  className?: string;
  /** Which edge the menu lines up with. */
  align?: "start" | "end";
}

export function Menu({ tip, icon = "ellipsis", glyph, items, label, variant = "ghost", className, align = "end" }: MenuProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    list.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  const move = (dir: 1 | -1) => {
    const els = [...(list.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
    const i = els.indexOf(document.activeElement as HTMLElement);
    els[(i + dir + els.length) % els.length]?.focus();
  };

  return (
    <span ref={root} className={cx(styles.menuRoot, className)}>
      <Button
        ref={trigger}
        tip={tip}
        icon={glyph ? undefined : icon}
        {...(glyph ? { glyph } : {})}
        variant={variant}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => !o)}
      >
        {label}
      </Button>
      {open ? (
        <div
          id={id}
          ref={list}
          role="menu"
          aria-label={tip}
          className={cx(styles.menu, align === "start" && styles.menuStart)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              move(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              move(-1);
            } else if (e.key === "Escape") {
              e.stopPropagation();
              setOpen(false);
              trigger.current?.focus();
            }
          }}
        >
          {items.map((it, i) =>
            it === "sep" ? (
              <div key={`sep${i}`} role="separator" className={styles.menuSep} />
            ) : (
              <button
                key={it.id}
                type="button"
                role="menuitem"
                aria-disabled={it.disabled || undefined}
                data-tip={it.disabled && it.reason ? it.reason : undefined}
                className={cx(styles.menuItem, it.danger && styles.menuDanger)}
                onClick={() => {
                  if (it.disabled) return;
                  setOpen(false);
                  it.onSelect();
                }}
              >
                {it.icon ? <Icon name={it.icon} size={14} /> : <span className={styles.menuGap} />}
                <span className={styles.menuLabel}>{it.label}</span>
                {it.kbd ? <kbd className={styles.menuKbd}>{it.kbd}</kbd> : null}
              </button>
            ),
          )}
        </div>
      ) : null}
    </span>
  );
}
