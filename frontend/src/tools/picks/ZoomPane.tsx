import { useEffect, useRef, useState, type PointerEvent, type WheelEvent } from "react";
import { cachedThumb } from "@/lib/thumbs";
import { releaseImageUrl, wholeImageUrl } from "@/lib/wholeImage";
import { NOT_THIS, REJECTED, baseName, faceView, type Item, type View } from "./logic";
import { CardTools, LabelDots } from "./CardTools";
import { usePicks } from "./store";
import { StateMark } from "./Thumb";
import styles from "./Picks.module.css";

/** The whole picture for the loupe: the cached thumbnail at once, then the full image. */
export function useLoupeImage(path: string): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let off = false;
    let made = "";
    setUrl(cachedThumb(path, 1024) ?? "");
    void wholeImageUrl(path).then(
      (u) => {
        if (off) releaseImageUrl(u);
        else {
          made = u;
          setUrl(u);
        }
      },
      () => undefined,
    );
    return () => {
      off = true;
      if (made) releaseImageUrl(made);
    };
  }, [path]);
  return url;
}

/** The CSS transform of a view: the picture point (cx, cy) goes to the pane's centre. */
export function viewTransform(v: View): string {
  return `scale(${v.zoom}) translate(${(0.5 - v.cx) * 100}%, ${(0.5 - v.cy) * 100}%)`;
}

export interface ZoomPaneProps {
  item: Item;
  focused?: boolean;
  onClick?: () => void;
  /** Show the file name and stars along the bottom. */
  caption?: boolean;
  /**
   * The picture's index in the document. With it the pane tells the store the
   * pointer is on it (`setHover`), shows the card tools in its corner and the
   * label dots in its caption, and carries `data-item` (docs/specs/picks-free.md §7).
   */
  index?: number;
  /** The list the inspector walks from this pane (default: what the screen shows). */
  list?: number[];
}

/**
 * One picture with the shared zoom and pan (store.view). Wheel zooms, drag
 * pans, double-click fits; with "zoom to face" on, each pane shows its own
 * picture's face instead. Moving the view turns the face zoom off.
 */
export function ZoomPane({ item, focused, onClick, caption = true, index, list }: ZoomPaneProps) {
  const view = usePicks((s) => s.view);
  const zoomFace = usePicks((s) => s.zoomFace);
  const src = useLoupeImage(item.path);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const eff = zoomFace ? faceView(item) : view;

  const take = (patch: Partial<View>) => {
    const s = usePicks.getState();
    s.setView({ ...eff, ...patch });
    if (s.zoomFace) usePicks.setState({ zoomFace: false });
  };
  const onWheel = (e: WheelEvent) => take({ zoom: eff.zoom * Math.exp(-e.deltaY * 0.0015) });
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    onClick?.();
    if (eff.zoom <= 1) return;
    drag.current = { x: e.clientX, y: e.clientY };
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const img = e.currentTarget.querySelector("img")?.getBoundingClientRect();
    if (!img || img.width === 0 || img.height === 0) return;
    drag.current = { x: e.clientX, y: e.clientY };
    take({ cx: eff.cx - (e.clientX - d.x) / img.width, cy: eff.cy - (e.clientY - d.y) / img.height });
  };
  const onUp = () => {
    drag.current = null;
    setDragging(false);
  };

  const name = item.camera || baseName(item.path);
  return (
    <div
      className={[styles.pane, item.state === REJECTED && styles.dim40, item.state === NOT_THIS && styles.dim70, focused && styles.focusPane].filter(Boolean).join(" ")}
      data-testid="zoom-pane"
      data-path={item.path}
      data-state={item.state}
      data-dragging={dragging ? "" : undefined}
      data-card={index === undefined ? undefined : ""}
      data-item={index}
      onPointerEnter={index === undefined ? undefined : () => usePicks.getState().setHover(index)}
      onPointerLeave={index === undefined ? undefined : () => usePicks.getState().setHover(-1)}
      onWheel={onWheel}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onDoubleClick={() => usePicks.getState().resetView()}
    >
      {src ? <img className={styles.paneImg} src={src} alt={name} style={{ transform: viewTransform(eff) }} draggable={false} /> : null}
      <StateMark state={item.state} />
      {index !== undefined && <CardTools item={index} list={list} />}
      {caption && (
        <div className={styles.caption}>
          <span className={styles.captionName}>{name}</span>
          {index !== undefined && <LabelDots item={index} />}
          {item.stars > 0 && (
            <span className={styles.stars} aria-label={`${item.stars} stars`}>
              {"★".repeat(item.stars)}
            </span>
          )}
          {item.note && <span className={styles.noteCount}>{item.note}</span>}
        </div>
      )}
    </div>
  );
}
