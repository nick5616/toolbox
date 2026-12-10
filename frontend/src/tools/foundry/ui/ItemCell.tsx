/** One queue row (SPEC §8.2, about 44 px): glyph, ID, title, project, stage, what the agent is doing, cost, loop hint. */
import { memo, type CSSProperties, type DragEvent } from "react";
import { FoundryStage, type FoundryItem } from "@/lib/api";
import { STAGE_LABEL, isGate, isRunning } from "@/foundry/state";
import { stageTone } from "@/foundry/selectors";
import { GateGlyph, KindGlyph, StageGlyph } from "./glyphs";
import { usd } from "./kit";
import styles from "./queue.module.css";

export const CELL_HEIGHT = 48;

export interface ItemCellProps {
  item: FoundryItem;
  projectName: string;
  selected: boolean;
  /** The latest run's live activity ("editing src/app.ts"), "" when none. */
  activity: string;
  /** The latest run's kind, for its glyph. */
  runKind: string;
  maxFixLoops: number;
  /** A queued item can be dragged to reorder. */
  draggable: boolean;
  dropEdge: "" | "before" | "after";
  style: CSSProperties;
  onSelect: (id: string) => void;
  onOpen: (id: string) => void;
  onDragStart: (e: DragEvent<HTMLDivElement>, id: string) => void;
  onDragOver: (e: DragEvent<HTMLDivElement>, id: string) => void;
  onDrop: (e: DragEvent<HTMLDivElement>, id: string) => void;
  onDragEnd: () => void;
}

/** The loop hint: "fix 2/3" while fixing, "round 2" while reworking. */
export function loopHint(item: FoundryItem, maxFixLoops: number): string {
  if (item.stage === FoundryStage.StageFixing) return `fix ${Math.max(1, item.fixLoops)}/${maxFixLoops}`;
  if (item.stage === FoundryStage.StageReworking) return `round ${Math.max(1, item.round)}`;
  return "";
}

/** The second line's status text: what is happening or what is being waited for. */
export function statusLine(item: FoundryItem, activity: string): string {
  if (item.stage === FoundryStage.StageStuck) return item.problem?.message || "Needs you";
  if (isRunning(item.stage)) return activity || item.waiting || "";
  return item.waiting || "";
}

function ItemCellView(p: ItemCellProps) {
  const { item } = p;
  const tone = stageTone(item.stage);
  const hint = loopHint(item, p.maxFixLoops);
  const status = statusLine(item, p.activity);
  const running = isRunning(item.stage);
  return (
    <div
      role="option"
      aria-selected={p.selected}
      tabIndex={p.selected ? 0 : -1}
      id={`fd-item-${item.id}`}
      className={styles.cell}
      style={p.style}
      data-tone={tone}
      data-selected={p.selected}
      data-needs={tone === "sunstone" || tone === "ember"}
      data-running={running}
      data-drop={p.dropEdge || undefined}
      data-testid={`item-${item.id}`}
      draggable={p.draggable}
      onClick={() => p.onSelect(item.id)}
      onDoubleClick={() => p.onOpen(item.id)}
      onDragStart={(e) => p.onDragStart(e, item.id)}
      onDragOver={(e) => p.onDragOver(e, item.id)}
      onDrop={(e) => p.onDrop(e, item.id)}
      onDragEnd={p.onDragEnd}
    >
      <span className={styles.glyph} data-tone={tone} data-running={running}>
        {isGate(item.stage) ? <GateGlyph size={22} decorative /> : <StageGlyph stage={item.stage} size={22} decorative />}
      </span>
      <span className={styles.main}>
        <span className={styles.top}>
          <span className={styles.id}>{item.id}</span>
          <span className={styles.title}>{item.title || item.request.split("\n")[0]}</span>
          {item.quick && (
            <span className={styles.quick} data-tip="Quick: Sonnet writes a short spec">
              quick
            </span>
          )}
        </span>
        <span className={styles.sub}>
          <span className={styles.project}>{p.projectName}</span>
          <span className={styles.stage} data-tone={tone}>
            {STAGE_LABEL[item.stage]}
          </span>
          {hint && <span className={styles.hint}>{hint}</span>}
          {status && (
            <span className={styles.activity} data-tip={status}>
              {running && p.runKind && <KindGlyph kind={p.runKind} size={12} decorative />}
              <span className={styles.activityText}>{status}</span>
            </span>
          )}
        </span>
      </span>
      {item.cost.usd > 0 && (
        <span className={styles.cost} data-tip="Cost of this item so far (notional on a Max plan)">
          {usd(item.cost.usd)}
        </span>
      )}
    </div>
  );
}

export const ItemCell = memo(ItemCellView);
