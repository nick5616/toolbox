/**
 * Notifications (Phase 28 §9): the last 30 toasts of this session, newest
 * first, so one you missed can be found again, with its actions (Reveal etc.).
 */
import { Icon, IconButton, cx } from "@/components";
import { useToastHistory, type ToastRecord, type ToastTone } from "@/components/toast";
import styles from "./Activity.module.css";

const ICONS: Record<ToastTone, string> = { neutral: "info", success: "check", warn: "triangle-alert", danger: "circle-alert" };

/** "just now", "3 min ago", "2 h ago". */
export function agoText(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

function Row({ n, now }: { n: ToastRecord; now: number }) {
  const tone = n.tone ?? "neutral";
  return (
    <li className={cx(styles.note, styles[tone])} data-testid="notification">
      <Icon name={ICONS[tone]} size={14} className={styles.noteIcon} />
      <div className={styles.noteBody}>
        <div className={styles.noteTitle}>{n.title}</div>
        {n.description && <div className={styles.noteDesc}>{n.description}</div>}
        {(n.action || n.secondaryAction) && (
          <div className={styles.noteActions}>
            {[n.action, n.secondaryAction].map((a) =>
              a ? (
                <button key={a.label} type="button" className={styles.noteAction} onClick={a.onClick}>
                  {a.label}
                </button>
              ) : null,
            )}
          </div>
        )}
      </div>
      <span className={styles.noteTime}>{agoText(n.at, now)}</span>
    </li>
  );
}

export function Notifications({ now = Date.now() }: { now?: number }) {
  const history = useToastHistory((s) => s.history);
  const clear = useToastHistory((s) => s.clear);
  return (
    <section className={styles.notifications} aria-label="Notifications">
      <div className={styles.sectionHead}>
        <span>Notifications</span>
        <span className={styles.spacer} />
        {history.length > 0 && <IconButton size="sm" icon="trash-2" label="Clear notifications" data-tip="Forget the notifications of this session" onClick={clear} />}
      </div>
      {history.length === 0 ? (
        <div className={styles.quiet}>Nothing yet this session.</div>
      ) : (
        <ul className={styles.notes}>
          {history.map((n) => (
            <Row key={n.id} n={n} now={now} />
          ))}
        </ul>
      )}
    </section>
  );
}
