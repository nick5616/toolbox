/**
 * Latest results (Phase 28 §8.2): the last 12 outputs as thumbnails (4 × 3).
 * Drag one out (a file drag into any window, shortcut or taskbar button),
 * double-click or Enter opens it, right-click shows the kit's file actions
 * (Send to, Reveal, Open, Save a copy). The list is the Library store's
 * recent outputs, which `library:added` keeps current; nothing polls.
 */
import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { toast } from "@/components";
import { LibraryService } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { toAppError } from "@/lib/errors";
import { startPathsDrag } from "@/lib/fileDrag";
import { useLibrary, type OutputView } from "@/state/library";
import { FileActions } from "@/tools/_kit/FileActions";
import { fromOutput } from "@/views/library/items";
import { ItemThumb } from "@/views/library/previews/ItemThumb";
import { WidgetFrame } from "./WidgetFrame";
import styles from "./Widgets.module.css";

export const RESULTS_SHOWN = 12;

function useLatest(): OutputView[] {
  const items = useLibrary((s) => s.items);
  return useMemo(() => items.filter((o) => !o.missing).slice(0, RESULTS_SHOWN), [items]);
}

function open(o: OutputView): void {
  void LibraryService.Open(o.id).catch((e: unknown) => toast({ tone: "danger", title: toAppError(e).message }));
}

/** The right-click panel: the file's name and the kit's file actions, at the pointer. */
function ResultMenu({ o, x, y, onClose }: { o: OutputView; x: number; y: number; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && r.width > 0) setPos({ left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), top: Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) });
  }, [x, y]);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key);
    };
  }, [onClose]);
  return (
    <div ref={ref} className={styles.actionsPop} style={pos} role="dialog" aria-label={`Actions for ${o.name}`}>
      <span className={styles.actionsName} data-tip={displayPath(o.path)}>
        {o.name}
      </span>
      <div className={styles.actionsRow}>
        <FileActions outputId={o.id} path={o.path} moduleId={o.moduleId} />
      </div>
    </div>
  );
}

export function ResultsWidget() {
  const latest = useLatest();
  const [menu, setMenu] = useState<{ o: OutputView; x: number; y: number } | null>(null);
  const onContext = (e: ReactMouseEvent, o: OutputView) => {
    e.preventDefault();
    setMenu({ o, x: e.clientX, y: e.clientY });
  };
  return (
    <WidgetFrame id="results" empty={latest.length === 0}>
      <div className={styles.thumbs} role="list" aria-label="Latest results">
        {latest.map((o) => (
          <div
            key={o.id}
            role="listitem"
            tabIndex={0}
            className={styles.thumb}
            draggable
            aria-label={o.name}
            data-tip={`${o.name} — drag into a tool, double-click to open`}
            onDragStart={(e) => startPathsDrag(e, [o.path])}
            onDoubleClick={() => open(o)}
            onKeyDown={(e) => {
              if (e.key === "Enter") open(o);
              else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                setMenu({ o, x: r.left, y: r.bottom });
              }
            }}
            onContextMenu={(e) => onContext(e, o)}
          >
            <ItemThumb item={fromOutput(o)} />
          </div>
        ))}
      </div>
      {menu ? <ResultMenu o={menu.o} x={menu.x} y={menu.y} onClose={() => setMenu(null)} /> : null}
    </WidgetFrame>
  );
}
