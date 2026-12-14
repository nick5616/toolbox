import { memo, type MouseEvent } from "react";
import { Icon } from "@/components";
import { InboxKind, type InboxItem } from "@/lib/api";
import { displayPath } from "@/lib/displayPath";
import { DESTS, itemTitle, kindIcon, kindLabel, sourceLabel, whenLabel } from "./model";
import styles from "./InboxRow.module.css";

export interface InboxRowProps {
  item: InboxItem;
  now: number;
  selected: boolean;
  /** The model's suggestion ("" = none), shown as a violet chip. */
  suggestion: string;
  onDown: (e: MouseEvent, id: string) => void;
  onEnter: (id: string) => void;
}

/** Where a sorted item went, in words. */
export function routedLabel(routedTo: string): string {
  if (routedTo === "discard") return "Set aside";
  if (routedTo === "later") return "Later";
  if (routedTo === "board") return "Board";
  if (routedTo.startsWith("note:")) return "Note " + routedTo.slice(5).replace(/\.md$/, "");
  if (routedTo.startsWith("project:")) return routedTo.slice(8);
  return routedTo;
}

function InboxRowImpl({ item, now, selected, suggestion, onDown, onEnter }: InboxRowProps) {
  const sorted = item.doneAt > 0;
  const title = itemTitle(item);
  const transcribing = item.kind === InboxKind.InboxVoice && item.text === "";
  const sug = DESTS.find((d) => d.dest === suggestion);
  return (
    <div
      role="option"
      aria-selected={selected}
      aria-disabled={sorted || undefined}
      className={[styles.row, selected ? styles.selected : "", sorted ? styles.sorted : ""].filter(Boolean).join(" ")}
      onMouseDown={(e) => onDown(e, item.id)}
      onMouseEnter={() => onEnter(item.id)}
      data-tip={item.path ? displayPath(item.path) : item.url || undefined}
    >
      <span className={styles.kind} data-tip={kindLabel(item.kind)}>
        <Icon name={kindIcon(item.kind)} size={14} />
      </span>
      <span className={[styles.title, transcribing ? styles.pending : ""].filter(Boolean).join(" ")}>{title || "(empty)"}</span>
      {item.kind === InboxKind.InboxLink && item.text.trim() !== "" ? <span className={styles.url}>{item.url}</span> : null}
      {item.project ? <span className={styles.project}>{item.project}</span> : null}
      {sorted ? (
        <span className={styles.routed}>{routedLabel(item.routedTo)}</span>
      ) : sug ? (
        <span className={styles.suggest} data-tip={`The local model suggests: ${sug.label}. Press Tab to accept`}>
          <Icon name="sparkles" size={11} /> {sug.label}
        </span>
      ) : null}
      <span className={styles.source}>{sourceLabel(item)}</span>
      <span className={styles.when}>{whenLabel(item.createdAt, now)}</span>
    </div>
  );
}

export const InboxRow = memo(InboxRowImpl);
