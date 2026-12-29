/**
 * The strip (SPEC Phase 27 §4.2): the only chrome of Rounds. One 32 px line that never wraps; at narrow widths the
 * secondary counters and the limits move behind "More…".
 */
import { useState } from "react";
import { ConfirmDialog, Icon, IconButton, MenuButton, Stepper } from "@/components";
import { openVersionsOfOpen } from "../VersionsDialog";
import { useElementSize } from "@/lib/useElementSize";
import type { Screen } from "../rounds";
import { MAX_ROWS } from "../wall/layout";
import { SetList, type SetRow } from "./SetList";
import styles from "./Strip.module.css";

/** Counter level: "warn" from 90 % of the cap, "danger" at it. */
export function levelOf(n: number, cap: number): "ok" | "warn" | "danger" {
  if (cap <= 0) return "ok";
  if (n >= cap) return "danger";
  return n >= cap * 0.9 ? "warn" : "ok";
}

export interface StripProps {
  round: Screen;
  reached: number;
  onRound: (n: Screen) => void;
  /** The next round's tab, clickable before it's reached ("Next round → any time", SPEC §4.4): it runs the same check as the main button. */
  next?: { n: Screen; why: string; run: () => void } | null;
  /** The set or photo name shown while nothing is hovered; `hover` replaces it. */
  label: string;
  hover: string;
  /** "Changed since you finished…" */
  changed: boolean;
  /** Round 1 and 4: liked / cap. Rounds 2 and 3 use the set fields. */
  liked: number;
  cap: number;
  /** Round 1. */
  seen: number;
  total: number;
  /**
   * Rounds 2 and 3: "Set 7 of 31", the photos here, the secondary counters ("9 good enough", "210 good enough in all")
   * and the set list.
   */
  setInfo?: { label: string; here: number; extra: string[]; sets: SetRow[]; current: number; onJump: (key: number) => void; emptyTip: string };
  /** Round 4: how many are in the final. */
  inFinal: number;
  flash: boolean;
  rows: number;
  fit: boolean;
  onBigger: () => void;
  onSmaller: () => void;
  onFit: () => void;
  canUndo: boolean;
  onUndo: () => void;
  main: { label: string; why: string; onClick: () => void } | null;
  onClose: () => void;
  /** The limits (More…): Cap1, Cap3 = Target. */
  cap1: number;
  minCap1: number;
  maxCap1: number;
  target: number;
  onCap1: (n: number) => void;
  onTarget: (n: number) => void;
  /** Like / dislike / clear everything on screen (Rounds 2 and 3: the whole set). */
  onAllOnScreen: (what: "like" | "dislike" | "clear") => void;
  /** Show the one-time hint about dragging and ranges (Round 1); null when it isn't wanted. */
  hint: { onDismiss: () => void } | null;
  /** Dialog open state for the keys. */
  onDialog: (open: boolean) => void;
}

const TABS: { n: Screen; label: string }[] = [
  { n: 1, label: "Sweep" },
  { n: 2, label: "Good enough" },
  { n: 3, label: "Flaws" },
  { n: 4, label: "Final" },
  { n: 5, label: "Report" },
];

/** The "all in this set" menu entries of each round (Shift+A / D / S). */
const ALL_LABELS: Record<number, [string, string, string]> = {
  1: ["Like everything on screen (Shift+A)", "Dislike everything on screen (Shift+D)", "Clear everything on screen (Shift+S)"],
  2: ["Mark all in this set good enough (Shift+A)", "Mark all in this set not (Shift+D)", "Clear all in this set (Shift+S)"],
  3: ["Keep all in this set (Shift+A)", "Cut all in this set (Shift+D)", "Un-cut all in this set (Shift+S)"],
  4: ["Like everything on screen (Shift+A)", "Dislike everything on screen (Shift+D)", "Clear everything on screen (Shift+S)"],
};

const COMPACT_PX = 1040;

export function Strip(p: StripProps) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const { width } = useElementSize(el);
  const compact = width > 0 && width < COMPACT_PX;
  const [limits, setLimits] = useState(false);
  const capped = p.round === 1 || p.round === 4;
  const level = capped ? levelOf(p.liked, p.cap) : "ok";
  const wall = p.round >= 1 && p.round <= 4;
  const setRound = p.round === 2 || p.round === 3;
  const all = ALL_LABELS[p.round] ?? ALL_LABELS[1];

  const secondary: string[] = [];
  if (p.round === 1) secondary.push(`seen ${Math.min(p.total, p.seen + 1).toLocaleString()} of ${p.total.toLocaleString()}`);
  if (setRound && p.setInfo) secondary.push(...p.setInfo.extra);
  if (p.round === 4) secondary.push(`${p.inFinal} in the final`);

  const moreItems = () => [
    ...(compact ? secondary.map((t, i) => ({ id: `s${i}`, label: t, disabled: true, onSelect: () => undefined })) : []),
    ...(wall && all
      ? [
          { id: "all-like", label: all[0], icon: "heart", onSelect: () => p.onAllOnScreen("like") },
          { id: "all-dislike", label: all[1], icon: "x", onSelect: () => p.onAllOnScreen("dislike") },
          { id: "all-clear", label: all[2], icon: "eraser", onSelect: () => p.onAllOnScreen("clear") },
        ]
      : []),
    { id: "versions", label: "Versions…", icon: "history", onSelect: () => openVersionsOfOpen() },
    { id: "limits", label: "Limits: like cap and picks…", icon: "settings", onSelect: () => openLimits() },
  ];
  const openLimits = () => {
    setLimits(true);
    p.onDialog(true);
  };
  const closeLimits = () => {
    setLimits(false);
    p.onDialog(false);
  };

  return (
    <div className={styles.strip} ref={setEl} role="toolbar" aria-label="Rounds" data-testid="rounds-strip" data-compact={compact ? "" : undefined}>
      <div className={styles.tabs} role="tablist">
        {TABS.map((t) => {
          const early = !!p.next && p.next.n === t.n && t.n > p.reached;
          const reachable = t.n === 5 || t.n <= p.reached || (early && p.next?.why === "");
          return (
            <button
              key={t.n}
              type="button"
              role="tab"
              className={styles.tab}
              aria-selected={p.round === t.n}
              aria-disabled={!reachable || undefined}
              data-tip={reachable ? undefined : early && p.next ? p.next.why : "Not reached yet"}
              onClick={() => {
                if (!reachable) return;
                if (early && p.next) p.next.run();
                else p.onRound(t.n);
              }}
            >
              {t.n < 5 ? `${t.n} ${t.label}` : t.label}
            </button>
          );
        })}
      </div>
      <span className={styles.name} data-testid="strip-name">
        {p.changed ? <span className={styles.changed}>Changed since you finished. Finish again to update your picks.</span> : p.hover || p.label}
      </span>
      {p.hint && !compact && !p.hover && (
        <button type="button" className={styles.hint} data-testid="strip-hint" data-tip="Got it" onClick={p.hint.onDismiss}>
          Drag across photos to mark many · Shift+click for a range · Shift+A everything on screen
          <Icon name="x" size={11} />
        </button>
      )}
      {capped && (
        <span className={styles.counter} data-level={level} data-flash={p.flash ? "" : undefined} role="status" data-testid="strip-liked" aria-label={`${p.liked} of ${p.cap} ${p.round === 1 ? "liked" : "picked"}`}>
          <Icon name="heart" size={13} /> {p.liked.toLocaleString()} / {p.cap.toLocaleString()}
        </span>
      )}
      {setRound && p.setInfo && (
        <>
          <SetList sets={p.setInfo.sets} current={p.setInfo.current} label={p.setInfo.label} onJump={p.setInfo.onJump} emptyTip={p.setInfo.emptyTip} />
          <span className={styles.counter} data-level="ok" data-testid="strip-liked">
            <Icon name="heart" size={13} /> {p.setInfo.here} here
          </span>
        </>
      )}
      {!compact &&
        secondary.map((t) => (
          <span key={t} className={styles.secondary}>
            {t}
          </span>
        ))}
      <span className={styles.spacer} />
      {wall && (
        <span className={styles.group}>
          <IconButton icon="minus" label="Smaller photos, more of them" kbd="-" size="sm" aria-disabled={p.rows >= MAX_ROWS || undefined} onClick={p.onSmaller} />
          <IconButton icon="plus" label="Bigger photos, fewer of them" kbd="=" size="sm" aria-disabled={p.rows <= 1 || undefined} onClick={p.onBigger} />
          {p.round !== 1 && <IconButton icon="maximize" label="Fit: as big as everything fits on one screen" size="sm" pressed={p.fit} onClick={p.onFit} />}
        </span>
      )}
      {wall && <IconButton icon="undo-2" label={p.canUndo ? "Undo the last vote" : "Nothing to undo"} kbd="Ctrl+Z" size="sm" aria-disabled={!p.canUndo || undefined} onClick={() => p.canUndo && p.onUndo()} />}
      {wall && <MenuButton label="More" icon="ellipsis" variant="ghost" size="sm" data-tip="More: counters and limits" items={moreItems} />}
      {p.main && (
        <button type="button" className={styles.main} aria-disabled={!!p.main.why || undefined} data-tip={p.main.why || undefined} onClick={() => !p.main?.why && p.main?.onClick()} data-testid="strip-main">
          {p.main.label}
        </button>
      )}
      <IconButton icon="x" label="Leave Rounds" kbd="Esc" size="sm" onClick={p.onClose} />
      <ConfirmDialog
        open={limits}
        title="Limits"
        confirmLabel="Done"
        onCancel={closeLimits}
        onConfirm={closeLimits}
        body={
          <div className={styles.limits}>
            <label className={styles.limit}>
              <span>Round 1 like cap</span>
              <Stepper value={p.cap1} min={p.minCap1} max={p.maxCap1} aria-label="Round 1 like cap" onChange={p.onCap1} />
            </label>
            <label className={styles.limit}>
              <span>Final picks (the session's target)</span>
              <Stepper value={p.target} min={1} max={500} aria-label="Final picks" onChange={p.onTarget} />
            </label>
          </div>
        }
      />
    </div>
  );
}
