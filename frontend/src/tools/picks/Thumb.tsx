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
  const [ref, src] = useLazyThumb<HTMLButtonElement>(item.path, size * 2);
  const name = item.camera || baseName(item.path);
  return (
    <button
      ref={ref}
      type="button"
      className={styles.thumb}
      style={{ width: size, height: size }}
      data-thumb=""
      data-state={item.state === NOT_THIS || item.state === REJECTED || item.state === PICKED ? item.state : undefined}
      data-current={current ? "" : undefined}
      aria-label={name}
      aria-current={current || undefined}
      data-tip={name}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
    >
      {src ? <img src={src} alt="" draggable={false} /> : null}
      <StateMark state={item.state} />
    </button>
  );
}
