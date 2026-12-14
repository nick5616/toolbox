/**
 * The peek of the wall (SPEC Phase 27 §4.1): one photo fit to the wall's window with the same two halves still
 * clickable. Held with Space or the middle button, or kept open with Shift+Space (then the arrows step).
 */
import { useRef, useState } from "react";
import { Icon } from "@/components";
import { useThumbState } from "@/lib/thumbs";
import { useElementSize } from "@/lib/useElementSize";
import { containRect } from "../Peek";
import { rotStyle } from "../wall/rotate";
import type { WallMode } from "./marks";
import styles from "./RoundsPeek.module.css";

/** The thumbnail tier of a peek. */
export const PEEK_TIER = 1600;

export interface RoundsPeekProps {
  path: string;
  name: string;
  /** Already turned (the wall's aspect); `rot` turns the picture inside. */
  aspect: number;
  rot?: number;
  /** The blue star of a super like. */
  star?: boolean;
  mark: number;
  mode: WallMode;
  /** Read-only walls show the photo without halves. */
  readOnly?: boolean;
  /** The wall's tile image (already loaded), shown until the big one arrives. */
  placeholder?: string;
  sticky: boolean;
  onHalf: (side: "left" | "right") => void;
  onClose: () => void;
}

export function RoundsPeek({ path, name, aspect, rot = 0, star = false, mark, mode, readOnly, placeholder, sticky, onHalf, onClose }: RoundsPeekProps) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const { width, height } = useElementSize(box);
  const t = useThumbState(path, PEEK_TIER);
  const kept = useRef(placeholder ?? "");
  if (t.status === "ok") kept.current = t.src;
  const r = containRect(width, height, aspect > 0 ? aspect : 1.5);
  const left = mode === "keep" ? "Keep" : "Like";
  const right = mode === "keep" ? "Cut" : "Dislike";
  const on = (side: "left" | "right") => (side === "left" ? (mode === "keep" ? mark !== -1 : mark === 1) : mark === -1);
  return (
    <div className={styles.peek} ref={setBox} data-testid="rounds-peek" role="dialog" aria-label={`${name}, full size`}>
      <div className={styles.photo} style={{ left: r.x, top: r.y, width: r.width, height: r.height }} data-mark={mark}>
        {kept.current ? <img src={kept.current} alt="" draggable={false} style={rotStyle(rot, r.width, r.height)} /> : null}
        {star && (
          <span className={styles.star} aria-hidden="true" data-testid="super-star">
            <Icon name="star" size={16} />
          </span>
        )}
        {!readOnly && (
          <>
            <button type="button" className={`${styles.half} ${styles.left}`} aria-label={`${left} ${name}`} aria-pressed={on("left")} onClick={() => onHalf("left")}>
              <Icon name="heart" size={32} />
            </button>
            <button type="button" className={`${styles.half} ${styles.right}`} aria-label={`${right} ${name}`} aria-pressed={on("right")} onClick={() => onHalf("right")}>
              <Icon name="x" size={32} />
            </button>
          </>
        )}
      </div>
      <div className={styles.caption}>
        {name}
        {sticky ? " · ← → to step, Esc to close" : ""}
      </div>
      {sticky && (
        <button type="button" className={styles.close} aria-label="Close the peek" onClick={onClose}>
          <Icon name="x" size={16} />
        </button>
      )}
    </div>
  );
}
