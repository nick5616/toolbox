/**
 * The hover card of a taskbar button (Phase 28 §6.1): title and document, up
 * to 3 live jobs with Cancel, the last result with Reveal/Open, and whether
 * the app is asleep or in its own window. Not a screenshot: a webview can't
 * take one cheaply, and this is more useful.
 */
import { IconButton, Meter, toast, ToolGlyph } from "@/components";
import { LibraryService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { useJobs } from "@/state/jobs";
import { appMeta } from "../apps";
import { useDesktop } from "../store";
import { useWindowActiveJobs, useWindowResults } from "./hooks";
import type { TaskbarItem } from "./model";
import styles from "./Taskbar.module.css";

export const PREVIEW_DELAY_MS = 500;
const CARD_W = 288;

const fail = (e: unknown) => toast({ tone: "danger", title: toAppError(e).message });

export function PreviewCard({ item, rect, onEnter, onLeave }: { item: TaskbarItem; rect: DOMRect; onEnter: () => void; onLeave: () => void }) {
  const meta = appMeta(item.app);
  const w = useDesktop((s) => s.windows[item.id]);
  const jobs = useWindowActiveJobs(item.id);
  const last = useWindowResults(item.id, 1)[0];
  const left = Math.max(8, Math.min(window.innerWidth - CARD_W - 8, rect.left + rect.width / 2 - CARD_W / 2));
  const status = item.popped ? "In its own window" : w && !w.awake ? "Asleep" : w?.minimized ? "Open" : !w ? "Not open" : "";
  return (
    <div
      className={styles.preview}
      role="group"
      aria-label={`${meta?.name ?? item.app} preview`}
      style={{ left, bottom: Math.max(0, window.innerHeight - rect.top) + 8, width: CARD_W }}
      onPointerEnter={onEnter}
      onPointerLeave={onLeave}
      data-testid="taskbar-preview"
    >
      <div className={styles.previewHead}>
        <ToolGlyph id={item.app} icon={meta?.icon} size={20} />
        <span className={styles.previewTitle}>{meta?.name ?? item.app}</span>
        {status && <span className={styles.previewStatus}>{status}</span>}
      </div>
      {w?.doc && (
        <div className={styles.previewDoc} data-tip={w.doc.dirty ? "Has unsaved changes" : undefined}>
          {w.doc.name}
          {w.doc.dirty ? " •" : ""}
        </div>
      )}
      {jobs.slice(0, 3).map((j) => (
        <div key={j.id} className={styles.previewJob}>
          <span className={styles.previewJobTitle}>{j.title || j.inputs[0] || j.id}</span>
          <Meter size="sm" value={j.progress} status={j.status === "running" ? "running" : "queued"} label="Job progress" className={styles.previewMeter} />
          <IconButton size="sm" icon="x" label="Cancel job" onClick={() => void useJobs.getState().cancel(j.id).catch(fail)} />
        </div>
      ))}
      {jobs.length > 3 && <div className={styles.previewMore}>and {jobs.length - 3} more</div>}
      {last && (
        <div className={styles.previewResult}>
          <span className={styles.previewResultName} data-tip={last.path}>
            {last.name}
          </span>
          <button type="button" className={styles.textButton} onClick={() => void LibraryService.Reveal(last.id).catch(fail)}>
            Reveal
          </button>
          <button type="button" className={styles.textButton} onClick={() => void LibraryService.Open(last.id).catch(fail)}>
            Open
          </button>
        </div>
      )}
    </div>
  );
}
