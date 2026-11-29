/**
 * The reel: a strip of frame thumbnails under the screens. A `listbox`:
 * arrows move, Shift+arrows extend, Home/End jump, Enter goes to the frame.
 * Click goes to a frame, Shift-click selects a range, drag moves frames, the
 * context menu has Cut/Copy/Paste/Duplicate/Delete/Reverse/Ping-pong/Set hold.
 * Holds show as wider tiles with "×2". Tiles flip in over 120 ms (off under
 * reduced motion).
 */
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from "react";
import { compositeFrame, scaleNearest } from "@/flipbook/composite/cpu";
import type { FlipDoc, FlipFrame } from "@/flipbook/types";
import { cx } from "@/components/cx";
import { useInView } from "@/lib/thumbs";
import { copyFrames, deleteFrames, duplicateFrames, goTo, hasFrameClip, moveFrames, newFrame, pasteFrames, pingPongFrames, reverseFrames, setHold } from "./actions";
import { buildFrame } from "./compose";
import { getSession } from "./session";
import { selectedRange, useFlipbook } from "./store";
import { Button, Menu, type MenuItemDef } from "./ui";
import styles from "./reel.module.css";

export const TILE_H = 52;

/** Pixels of a reel thumbnail by (frame, rev, palette): a bounded cache. */
const cache = new Map<string, { px: Uint8ClampedArray; w: number; h: number }>();
function remember(key: string, v: { px: Uint8ClampedArray; w: number; h: number }) {
  cache.set(key, v);
  if (cache.size > 600) cache.delete(cache.keys().next().value as string);
}

function Thumb({ doc, frame, index, projectId, tileW }: { doc: FlipDoc; frame: FlipFrame; index: number; projectId: string; tileW: number }) {
  const [ref, seen] = useInView<HTMLCanvasElement>();
  const key = `${frame.id}:${frame.rev}:${frame.paper ?? doc.paper}:${doc.inks.join("")}:${doc.layers.map((l) => (l.hidden ? 1 : 0)).join("")}`;
  useEffect(() => {
    const c = ref.current;
    const session = getSession();
    if (!c || !seen || !session) return;
    let cancelled = false;
    const draw = (v: { px: Uint8ClampedArray; w: number; h: number }) => {
      if (cancelled) return;
      c.width = v.w;
      c.height = v.h;
      try {
        c.getContext("2d")?.putImageData(new ImageData(v.px as Uint8ClampedArray<ArrayBuffer>, v.w, v.h), 0, 0);
      } catch {
        /* no canvas here (tests) */
      }
    };
    const hit = cache.get(key);
    if (hit) return draw(hit);
    void buildFrame({ projectId, doc, store: session.store }, index).then((f) => {
      if (!f || cancelled) return;
      const th = TILE_H;
      const tw = Math.max(1, Math.round((doc.width * th) / doc.height));
      const px = scaleNearest(compositeFrame(doc.width, doc.height, doc.inks, f, doc.paper), doc.width, doc.height, tw, th);
      const v = { px, w: tw, h: th };
      remember(key, v);
      draw(v);
    });
    return () => {
      cancelled = true;
    };
  }, [seen, key, doc, index, projectId, ref]);
  return <canvas ref={ref} className={styles.thumb} style={{ width: tileW }} aria-hidden="true" />;
}

export interface ReelProps {
  compact?: boolean;
}

export function Reel({ compact }: ReelProps) {
  const doc = useFlipbook((s) => s.doc);
  const id = useFlipbook((s) => s.id);
  const frameIndex = useFlipbook((s) => s.frameIndex);
  const anchor = useFlipbook((s) => s.anchor);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const range = selectedRange({ anchor, frameIndex });
  const n = doc?.frames.length ?? 0;
  const baseW = doc ? Math.max(24, Math.round((doc.width * TILE_H) / doc.height)) : 40;

  // Keep the current tile in view.
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${frameIndex}"]`)?.scrollIntoView?.({ inline: "nearest", block: "nearest" });
  }, [frameIndex]);

  const items = useMemo<(MenuItemDef | "sep")[]>(
    () => [
      { id: "cut", label: "Cut", icon: "scissors", kbd: "Ctrl+X", onSelect: () => void copyFrames(true) },
      { id: "copy", label: "Copy", icon: "copy", kbd: "Ctrl+C", onSelect: () => void copyFrames(false) },
      { id: "paste", label: "Paste", kbd: "Ctrl+V", disabled: !hasFrameClip(), reason: "Copy or cut frames first", onSelect: () => void pasteFrames() },
      "sep",
      { id: "dup", label: "Duplicate", kbd: "D", onSelect: () => void duplicateFrames() },
      { id: "del", label: "Delete", icon: "trash-2", kbd: "Del", danger: true, onSelect: () => void deleteFrames() },
      "sep",
      { id: "rev", label: "Reverse", onSelect: () => void reverseFrames() },
      { id: "pp", label: "Ping-pong", onSelect: () => void pingPongFrames() },
      { id: "h1", label: "Set hold: ×1", onSelect: () => void setHold(1) },
      { id: "h2", label: "Set hold: ×2 (on twos)", onSelect: () => void setHold(2) },
      { id: "h3", label: "Set hold: ×3", onSelect: () => void setHold(3) },
      { id: "h4", label: "Set hold: ×4", onSelect: () => void setHold(4) },
    ],
    // The paste item depends on the clip, which changes with each copy.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [menu],
  );

  if (!doc) return null;

  const key = (e: KeyboardEvent) => {
    const ext = e.shiftKey;
    const step = (d: number) => {
      e.preventDefault();
      goTo(frameIndex + d, ext);
    };
    if (e.key === "ArrowRight") step(1);
    else if (e.key === "ArrowLeft") step(-1);
    else if (e.key === "Home") {
      e.preventDefault();
      goTo(0, ext);
    } else if (e.key === "End") {
      e.preventDefault();
      goTo(n - 1, ext);
    } else if (e.key === "Enter") {
      e.preventDefault();
      goTo(frameIndex);
      document.querySelector<HTMLElement>('[data-testid="desk"]')?.focus();
    } else if (e.key === "a" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      useFlipbook.getState().patch({ anchor: 0, frameIndex: n - 1 });
    }
  };

  const click = (i: number) => (e: MouseEvent) => goTo(i, e.shiftKey);
  const onDrop = (i: number) => (e: DragEvent) => {
    e.preventDefault();
    setOver(null);
    setDragFrom(null);
    const len = range.to - range.from + 1;
    if (dragFrom === null || (i >= range.from && i <= range.to)) return;
    void moveFrames(i > range.to ? i - len + 1 : i);
  };

  return (
    <div className={cx(styles.reel, compact && styles.compact)} data-testid="reel">
      <div
        ref={list}
        role="listbox"
        aria-label="Reel: the frames, in order"
        aria-multiselectable="true"
        aria-orientation="horizontal"
        tabIndex={0}
        className={styles.list}
        onKeyDown={key}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu({ x: e.clientX, y: e.clientY });
        }}
      >
        {doc.frames.map((f, i) => {
          const selected = i >= range.from && i <= range.to;
          const w = baseW + (Math.min(f.hold, 6) - 1) * 10;
          return (
            <div
              key={f.id}
              role="option"
              aria-selected={selected}
              aria-label={`Frame ${i + 1}${f.hold > 1 ? `, held ${f.hold} ticks` : ""}`}
              data-index={i}
              data-current={i === frameIndex || undefined}
              className={cx(styles.tile, selected && styles.selected, i === frameIndex && styles.current, over === i && styles.over)}
              style={{ width: w }}
              draggable
              onClick={click(i)}
              onDragStart={(e) => {
                if (!selected) goTo(i);
                setDragFrom(i);
                e.dataTransfer.setData("text/x-flipbook-frames", `${range.from}-${range.to}`);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (dragFrom === null) return;
                e.preventDefault();
                setOver(i);
              }}
              onDragLeave={() => setOver(null)}
              onDrop={onDrop(i)}
              onDragEnd={() => {
                setDragFrom(null);
                setOver(null);
              }}
            >
              <Thumb doc={doc} frame={f} index={i} projectId={id} tileW={w} />
              <span className={styles.num}>{i + 1}</span>
              {f.hold > 1 ? <span className={styles.hold}>×{f.hold}</span> : null}
            </div>
          );
        })}
        <Button icon="plus" tip="New frame after this one" kbd="N" className={styles.add} onClick={() => void newFrame()} />
      </div>
      {menu ? <ContextMenu at={menu} items={items} onClose={() => setMenu(null)} /> : null}
      <Menu tip="Frame actions" items={items} className={styles.more} align="start" />
    </div>
  );
}

/** The reel's right-click menu, at the pointer. */
function ContextMenu({ at, items, onClose }: { at: { x: number; y: number }; items: readonly (MenuItemDef | "sep")[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="menu"
      aria-label="Frame actions"
      className={styles.context}
      style={{ left: at.x, top: at.y }}
      onKeyDown={(e) => {
        const els = [...(ref.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
        const i = els.indexOf(document.activeElement as HTMLElement);
        if (e.key === "ArrowDown") els[(i + 1) % els.length]?.focus();
        else if (e.key === "ArrowUp") els[(i - 1 + els.length) % els.length]?.focus();
        else if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      {items.map((it, i) =>
        it === "sep" ? (
          <div key={`s${i}`} role="separator" className={styles.sep} />
        ) : (
          <button
            key={it.id}
            type="button"
            role="menuitem"
            aria-disabled={it.disabled || undefined}
            data-tip={it.disabled ? it.reason : undefined}
            className={cx(styles.item, it.danger && styles.danger)}
            onClick={() => {
              if (it.disabled) return;
              onClose();
              it.onSelect();
            }}
          >
            <span>{it.label}</span>
            {it.kbd ? <kbd>{it.kbd}</kbd> : null}
          </button>
        ),
      )}
    </div>
  );
}
