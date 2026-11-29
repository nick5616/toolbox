import type { RefObject } from "react";
import { Icon } from "@/components";
import { useLazyThumb } from "@/lib/thumbs";
import { NOT_THIS, PICKED, REJECTED, SUGGESTED, baseName, type Item } from "./logic";
import styles from "./Picks.module.css";

/** The state mark on a picture: a filled check (picked), a cross (rejected) or a dashed ring (suggested). */
export function StateMark({ state }: { state: Item["state"] }) {
  if (state === PICKED) {
    return (
      <span className={styles.badge} data-state="picked" data-tip="Picked">
        <Icon name="check" size={12} />
      </span>
    );
  }
  if (state === REJECTED) {
    return (
      <span className={styles.badge} data-state="rejected" data-tip="Rejected">
        <Icon name="x" size={12} />
      </span>
    );
  }
  if (state === SUGGESTED) return <span className={styles.ring} data-state="suggested" data-tip="Suggested: press P to accept" />;
  return null;
}

export interface ThumbProps {
  item: Item;
  /** Box size in px. */
  size: number;
  current?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
}

/** One lazy thumbnail with its state mark. Only mounted for pictures on screen. */
export function Thumb({ item, size, current, onClick, onDoubleClick }: ThumbProps) {
  const [ref, src] = useLazyThumb<HTMLElement>(item.path, size * 2);
  const name = item.camera || baseName(item.path);
  const common = {
    className: styles.thumb,
    style: { width: size, height: size },
    "data-thumb": "",
    "data-state": item.state === NOT_THIS || item.state === REJECTED || item.state === PICKED ? item.state : undefined,
    "data-current": current ? "" : undefined,
    "data-tip": name,
  };
  const body = (
    <>
      {src ? <img src={src} alt="" draggable={false} /> : null}
      <StateMark state={item.state} />
    </>
  );
  // Inside another control (a setup row) a thumbnail is only a picture: a
  // button can't contain a button.
  if (!onClick && !onDoubleClick) {
    return (
      <span ref={ref as RefObject<HTMLSpanElement | null>} {...common} role="img" aria-label={name}>
        {body}
      </span>
    );
  }
  return (
    <button
      ref={ref as RefObject<HTMLButtonElement | null>}
      type="button"
      {...common}
      aria-label={name}
      aria-current={current || undefined}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {body}
    </button>
  );
}
