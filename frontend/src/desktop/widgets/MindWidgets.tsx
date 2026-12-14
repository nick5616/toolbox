/**
 * The second brain's four widgets (Part B §B2.8): Inbox, Next actions, Continue
 * (Later) and Resurface. Each is silent when it has nothing to say: no header,
 * no placeholder. Only the Inbox's count moves (Pulse, because those items
 * wait for you).
 */
import { useMemo, useState } from "react";
import { Icon, IconButton } from "@/components";
import { formatTimecode } from "@/lib/format";
import { useUI } from "@/state/ui";
import { dayKey, dismissedDay, dismissToday, pickResurface } from "./resurface";
import { useInboxOpen, useLaterContinue, useNextActions, useResurfaceCandidates } from "./useMindData";
import { WidgetFrame } from "./WidgetFrame";
import styles from "./Widgets.module.css";

/** The Inbox's open count; a click opens the Inbox. */
export function InboxWidget() {
  const open = useInboxOpen();
  if (open <= 0) return null;
  return (
    <WidgetFrame id="inbox" empty={false} count={open}>
      <div className={styles.row}>
        <button type="button" className={styles.main} data-tip="Open the Inbox" onClick={() => useUI.getState().navigate("inbox")}>
          <Icon name="inbox" size={16} className={styles.rowIcon} />
          <span className={styles.text}>
            <span className={styles.name}>{open === 1 ? "1 thing to sort" : `${open} things to sort`}</span>
            <span className={styles.meta}>Waiting in your Inbox</span>
          </span>
        </button>
      </div>
    </WidgetFrame>
  );
}

/** The first open action of each active project; a click opens the project. */
export function ActionsWidget() {
  const actions = useNextActions(5);
  if (actions.length === 0) return null;
  return (
    <WidgetFrame id="actions" empty={false}>
      {actions.map((a) => (
        <div key={`${a.projectId}:${a.actionId}`} className={styles.row}>
          <button
            type="button"
            className={styles.main}
            data-tip={`Open ${a.projectName}`}
            onClick={() => useUI.getState().handOff({ moduleId: "workbench", inputs: [], project: { id: a.projectId } })}
          >
            <Icon name="list-checks" size={16} className={styles.rowIcon} />
            <span className={styles.text}>
              <span className={styles.name}>{a.text}</span>
              <span className={styles.meta}>{a.projectName}</span>
            </span>
          </button>
        </div>
      ))}
    </WidgetFrame>
  );
}

const LATER_KINDS: Record<string, string> = { link: "Link", video: "Video", pdf: "PDF", file: "File", note: "Note" };

/** The Later item in progress; a click opens Later. */
export function LaterWidget() {
  const item = useLaterContinue();
  if (!item) return null;
  const kind = LATER_KINDS[item.kind] ?? "Item";
  const at = item.positionMs > 0 ? ` · from ${formatTimecode(item.positionMs / 1000)}` : "";
  return (
    <WidgetFrame id="later" empty={false}>
      <div className={styles.row}>
        <button type="button" className={styles.main} data-tip="Open Later" onClick={() => useUI.getState().navigate("later")}>
          <Icon name="play" size={16} className={styles.rowIcon} />
          <span className={styles.text}>
            <span className={styles.name}>{item.title || item.url || item.path}</span>
            <span className={styles.meta}>{`${kind}${at}`}</span>
          </span>
        </button>
      </div>
    </WidgetFrame>
  );
}

/** One older note or board, chosen by the date; dismissible for the day. */
export function ResurfaceWidget() {
  const candidates = useResurfaceCandidates();
  const [gone, setGone] = useState(() => dismissedDay());
  const now = Date.now();
  const pick = useMemo(() => pickResurface(candidates, now), [candidates, now]);
  if (!pick || gone === dayKey(now)) return null;
  const open = () =>
    useUI.getState().handOff(pick.kind === "note" ? { moduleId: "notes", inputs: [], project: { id: pick.id } } : { moduleId: "boards", inputs: [], project: { id: pick.id } });
  return (
    <WidgetFrame id="resurface" empty={false}>
      <div className={styles.row}>
        <button type="button" className={styles.main} data-tip={pick.kind === "note" ? "Open this note" : "Open this board"} onClick={open}>
          <Icon name={pick.kind === "note" ? "notebook" : "layout-grid"} size={16} className={styles.rowIcon} />
          <span className={styles.text}>
            <span className={styles.name}>{pick.title}</span>
            <span className={styles.meta}>{pick.kind === "note" ? "A note you haven't seen in a while" : "A board you haven't seen in a while"}</span>
          </span>
        </button>
        <span className={styles.rowActions}>
          <IconButton
            size="sm"
            icon="x"
            label="Not today"
            data-tip="Not today"
            onClick={() => {
              dismissToday(now);
              setGone(dayKey(now));
            }}
          />
        </span>
      </div>
    </WidgetFrame>
  );
}
