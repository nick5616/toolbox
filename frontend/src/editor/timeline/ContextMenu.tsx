/** A small right-click menu for the tracks (Phase 9 SPEC §14.5). Closes on Escape, outside press or a choice. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "@/components";
import { viewportRect } from "@/lib/viewport";
import { useWindowKey } from "@/lib/shortcuts";
import styles from "./ContextMenu.module.css";

export interface ContextItem {
  id: string;
  label: string;
  icon?: string;
  disabled?: boolean;
  /** A divider is drawn above it. */
  separator?: boolean;
  /** Tooltip text for the item. */
  tip?: string;
  onSelect: () => void;
}

export interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextItem[];
  onClose: () => void;
}

export function ContextMenu({ x, y, items, onClose }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const v = viewportRect(ref.current);
    setPos({ left: Math.max(v.left + 4, Math.min(x, v.right - r.width - 4)), top: Math.max(v.top + 4, Math.min(y, v.bottom - r.height - 4)) });
  }, [x, y, items.length]);

  useWindowKey(
    "keydown",
    (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    },
    { capture: true },
  );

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

  return (
    <div ref={ref} className={styles.menu} style={pos} role="menu" tabIndex={-1} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it) => (
        <div key={it.id} role="none">
          {it.separator && <div className={styles.sep} role="separator" />}
          <button
            type="button"
            role="menuitem"
            className={styles.item}
            disabled={it.disabled}
            data-tip={it.tip}
            data-tip-side="right"
            onClick={() => {
              onClose();
              it.onSelect();
            }}
          >
            <span className={styles.icon}>{it.icon && <Icon name={it.icon} size={14} />}</span>
            {it.label}
          </button>
        </div>
      ))}
    </div>
  );
}
