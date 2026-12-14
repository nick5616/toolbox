/**
 * A small right-click menu for the desktop and its shortcuts and widgets
 * (Phase 28 §8). Closes on Escape, an outside press or a choice; arrow keys
 * move, Enter chooses.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components";
import styles from "./DesktopMenu.module.css";

export interface DesktopMenuItem {
  id: string;
  label: string;
  icon?: string;
  disabled?: boolean;
  /** A divider is drawn above it. */
  separator?: boolean;
  tip?: string;
  onSelect: () => void;
}

export interface DesktopMenuProps {
  x: number;
  y: number;
  label: string;
  items: DesktopMenuItem[];
  onClose: () => void;
}

export function DesktopMenu({ x, y, label, items, onClose }: DesktopMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [active, setActive] = useState(() => Math.max(0, items.findIndex((i) => !i.disabled)));

  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    setPos({ left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) });
  }, [x, y, items.length]);

  useEffect(() => {
    ref.current?.focus();
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("blur", onClose);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("blur", onClose);
    };
  }, [onClose]);

  const step = (dir: 1 | -1) => {
    let i = active;
    for (let n = 0; n < items.length; n++) {
      i = (i + dir + items.length) % items.length;
      if (!items[i]?.disabled) break;
    }
    setActive(i);
  };

  const choose = (it: DesktopMenuItem | undefined) => {
    if (!it || it.disabled) return;
    onClose();
    it.onSelect();
  };

  return (
    <div
      ref={ref}
      className={styles.menu}
      style={pos}
      role="menu"
      aria-label={label}
      tabIndex={-1}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          step(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          step(-1);
        } else if (e.key === "Enter") {
          e.preventDefault();
          choose(items[active]);
        }
      }}
    >
      {items.map((it, i) => (
        <div key={it.id} role="none">
          {it.separator ? <div className={styles.sep} role="separator" /> : null}
          <button
            type="button"
            role="menuitem"
            className={styles.item}
            data-active={i === active ? "" : undefined}
            disabled={it.disabled}
            data-tip={it.tip}
            data-tip-side="right"
            tabIndex={-1}
            onPointerEnter={() => setActive(i)}
            onClick={() => choose(it)}
          >
            <span className={styles.icon}>{it.icon ? <Icon name={it.icon} size={14} /> : null}</span>
            {it.label}
          </button>
        </div>
      ))}
    </div>
  );
}
