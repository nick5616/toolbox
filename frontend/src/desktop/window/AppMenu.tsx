/**
 * The app-icon menu in a window's title bar (Phase 28 §5.1). It opens on the
 * left under the icon (MenuButton is right-anchored, for toolbars on the right),
 * is keyboard-driven (arrows, Home/End, Enter, Esc) and returns focus to the
 * icon when it closes.
 */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon, cx } from "@/components";
import styles from "./AppMenu.module.css";

export interface AppMenuItem {
  id: string;
  label: string;
  icon?: string;
  /** Shown on the right (a shortcut). */
  hint?: string;
  checked?: boolean;
  disabled?: boolean;
  /** Tooltip, e.g. why the item is disabled. */
  tip?: string;
  /** A divider before this item. */
  separator?: boolean;
  onSelect: () => void;
}

export interface AppMenuProps {
  label: string;
  trigger: ReactNode;
  items: () => AppMenuItem[];
  className?: string;
}

const MARGIN = 8;

export function AppMenu({ label, trigger, items, className }: AppMenuProps) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<AppMenuItem[]>([]);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState({ left: 0, top: 0, maxHeight: 400 });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);

  const toggle = () => {
    if (open) return close(false);
    const r = triggerRef.current?.getBoundingClientRect();
    const vh = document.documentElement.clientHeight;
    const vw = document.documentElement.clientWidth;
    if (r) setPos({ left: Math.max(MARGIN, Math.min(r.left, vw - 240 - MARGIN)), top: r.bottom + 4, maxHeight: Math.max(120, vh - r.bottom - 4 - MARGIN) });
    const next = items();
    setList(next);
    setActive(Math.max(0, next.findIndex((i) => !i.disabled)));
    setOpen(true);
  };

  useEffect(() => {
    if (open) menuRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (menuRef.current?.contains(t) || triggerRef.current?.contains(t)) return;
      close(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, close]);

  const select = (item: AppMenuItem) => {
    if (item.disabled) return;
    close(true);
    item.onSelect();
  };

  const step = (dir: 1 | -1, from = active) => {
    if (list.length === 0) return;
    let i = from;
    for (let n = 0; n < list.length; n++) {
      i = (i + dir + list.length) % list.length;
      if (!list[i]?.disabled) break;
    }
    setActive(i);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case "Escape":
        e.preventDefault();
        e.stopPropagation();
        close(true);
        break;
      case "ArrowDown":
        e.preventDefault();
        step(1);
        break;
      case "ArrowUp":
        e.preventDefault();
        step(-1);
        break;
      case "Home":
        e.preventDefault();
        step(1, -1);
        break;
      case "End":
        e.preventDefault();
        step(-1, 0);
        break;
      case "Enter":
      case " ": {
        e.preventDefault();
        const item = list[active];
        if (item) select(item);
        break;
      }
      case "Tab":
        close(false);
        break;
    }
  };

  return (
    <span className={cx(styles.root, className)}>
      <button
        ref={triggerRef}
        type="button"
        className={styles.trigger}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        data-tip={label}
        onClick={toggle}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            toggle();
          }
        }}
      >
        {trigger}
        <Icon name="chevron-down" size={10} className={styles.chevron} />
      </button>
      {open ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          tabIndex={-1}
          aria-label={label}
          aria-activedescendant={`${menuId}-${active}`}
          className={styles.menu}
          style={{ left: pos.left, top: pos.top, maxHeight: pos.maxHeight }}
          onKeyDown={onKeyDown}
        >
          {list.map((item, i) => (
            <div key={item.id} role="none">
              {item.separator ? <div className={styles.separator} role="separator" /> : null}
              <button
                id={`${menuId}-${i}`}
                type="button"
                role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                aria-checked={item.checked}
                aria-disabled={item.disabled || undefined}
                tabIndex={-1}
                data-tip={item.tip}
                className={cx(styles.item, i === active && styles.active)}
                onMouseEnter={() => !item.disabled && setActive(i)}
                onClick={() => select(item)}
              >
                <span className={styles.itemIcon}>{item.checked ? <Icon name="check" size={14} /> : item.icon ? <Icon name={item.icon} size={14} /> : null}</span>
                <span className={styles.itemLabel}>{item.label}</span>
                {item.hint ? <span className={styles.hint}>{item.hint}</span> : null}
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </span>
  );
}
