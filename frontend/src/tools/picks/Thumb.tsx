import type { ReactNode, RefObject } from "react";
import { Icon } from "@/components";
import { useLazyThumb } from "@/lib/thumbs";
import { LabelDots } from "./CardTools";
import { usePicks } from "./store";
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
  /**
   * The picture's index in the document. With it the thumbnail tells the store
   * where the pointer is (`setHover`, so keys act on it), shows its label dots
   * and carries `data-item`.
   */
  index?: number;
  /** Card tools (docs/specs/picks-free.md §7): rendered next to the button, never inside it. */
  tools?: ReactNode;
}

/** One lazy thumbnail with its state mark. Only mounted for pictures on screen. */
export function Thumb({ item, size, current, onClick, onDoubleClick, index, tools }: ThumbProps) {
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
  const button = (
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
  if (index === undefined && !tools) return button;
  // Tools and label dots sit beside the button (a button can't contain buttons).
  return (
    <span
      className={styles.thumbWrap}
      style={{ width: size, height: size }}
      data-card=""
      data-item={index}
      onPointerEnter={index === undefined ? undefined : () => usePicks.getState().setHover(index)}
      onPointerLeave={index === undefined ? undefined : () => usePicks.getState().setHover(-1)}
    >
      {button}
      {index !== undefined && size >= 80 && (
        <span className={styles.thumbDots}>
          <LabelDots item={index} />
        </span>
      )}
      {tools}
    </span>
  );
}
