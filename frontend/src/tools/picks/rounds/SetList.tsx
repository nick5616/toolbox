/** Round 2's set list: "Set 7 of 31 ▾" opens every set with its counts; a click jumps. */
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/components";
import styles from "./Strip.module.css";

export interface SetRow {
  key: number;
  name: string;
  liked: number;
  going: number;
  visited: boolean;
}

export interface SetListProps {
  /** Every set in shooting order, including those without likes (dimmed). */
  sets: SetRow[];
  current: number;
  /** "Set 7 of 31" (position among the sets with likes). */
  label: string;
  onJump: (key: number) => void;
}

export function SetList({ sets, current, label, onJump }: SetListProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopImmediatePropagation();
      setOpen(false);
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  return (
    <div className={styles.setList} ref={box}>
      <button type="button" className={styles.setButton} aria-haspopup="listbox" aria-expanded={open} data-tip="Every set: jump to one" onClick={() => setOpen((o) => !o)}>
        {label}
        <Icon name="chevron-down" size={14} />
      </button>
      {open && (
        <ul className={styles.setPop} role="listbox" aria-label="Sets">
          {sets.map((s) => (
            <li key={s.key} role="option" aria-selected={s.key === current}>
              <button
                type="button"
                className={styles.setRow}
                data-current={s.key === current ? "" : undefined}
                data-dim={s.liked === 0 ? "" : undefined}
                aria-disabled={s.liked === 0 || undefined}
                data-tip={s.liked === 0 ? "No likes in round 1: nothing to look at" : undefined}
                onClick={() => {
                  if (s.liked === 0) return;
                  setOpen(false);
                  onJump(s.key);
                }}
              >
                <span className={styles.setCheck}>{s.visited && <Icon name="check" size={12} />}</span>
                <span className={styles.setName}>{s.name}</span>
                <span className={styles.setCounts}>
                  {s.liked} liked · {s.going} going on
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
