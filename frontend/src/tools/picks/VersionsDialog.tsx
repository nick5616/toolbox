/**
 * Versions of a session (docs/specs/project-history.md §6): what Picks kept of it, newest first, each with what
 * it held and a Restore. One dialog for the whole tool; the sessions list, the open session's menu and the
 * Rounds strip open it with `openVersions(id, name)`.
 */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { Button, ConfirmDialog, Modal } from "@/components";
import type { PicksVersionInfo, PicksVersionSummary } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { listVersions, restoreVersion } from "./actions";
import { usePicks } from "./store";
import styles from "./VersionsDialog.module.css";

interface VersionsState {
  /** The session whose versions are shown ("" = closed). */
  id: string;
  name: string;
  /** Counts restores, so the sessions list reloads. */
  restored: number;
  open: (id: string, name: string) => void;
  close: () => void;
  noteRestored: () => void;
}

export const useVersions = create<VersionsState>((set) => ({
  id: "",
  name: "",
  restored: 0,
  open: (id, name) => set({ id, name }),
  close: () => set({ id: "", name: "" }),
  noteRestored: () => set((s) => ({ restored: s.restored + 1 })),
}));

/** Opens the Versions dialog for a session. */
export function openVersions(id: string, name: string): void {
  useVersions.getState().open(id, name);
}

/** Versions… of the session on screen (the More menus). */
export function openVersionsOfOpen(): void {
  const s = usePicks.getState();
  if (s.id && s.doc) openVersions(s.id, s.doc.name);
}

const WHY: Record<string, string> = {
  auto: "Saved while you worked",
  "before-loss": "Before a big change",
  "before-restore": "Before a restore",
  "before-delete": "Before it was deleted",
  rescue: "A save that failed",
};

const ROUNDS = ["", "Sweep", "Good enough", "Flaws", "Final", "Report"];

/** What a version held, in one line. */
export function summaryLine(s: PicksVersionSummary): string {
  const parts: string[] = [];
  if (s.round > 0 || s.votes > 0) {
    const r = ROUNDS[s.round] ?? "";
    parts.push(`Rounds: ${r ? `${r} · ` : ""}${s.liked1} liked · ${s.goodEnough} good enough · ${s.survive} left after flaws · ${s.picked} picked`);
  }
  if (s.elimHeats > 0 || s.elimDone) parts.push(`Eliminate: ${s.elimHeats} ${s.elimHeats === 1 ? "heat" : "heats"}${s.elimDone ? ", done" : ""}`);
  if (s.ranked > 0) parts.push(`Ranked ${s.ranked}`);
  if (parts.length === 0) {
    if (s.pickedStates > 0 || s.rejected > 0) return `${s.pickedStates} picked · ${s.rejected} rejected`;
    return "Nothing decided yet";
  }
  return parts.join(" | ");
}

/** "2 hours ago" for the tooltip. */
export function relativeTime(ms: number, now: number): string {
  const sec = Math.max(0, Math.round((now - ms) / 1000));
  if (sec < 60) return "just now";
  const unit = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"} ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return unit(min, "minute");
  const hr = Math.round(min / 60);
  if (hr < 48) return unit(hr, "hour");
  return unit(Math.round(hr / 24), "day");
}

/** The dialog itself; mounted once by the view. */
export function VersionsDialog() {
  const id = useVersions((s) => s.id);
  const name = useVersions((s) => s.name);
  const [versions, setVersions] = useState<PicksVersionInfo[] | null>(null);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState<PicksVersionInfo | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setVersions(null);
    setError("");
    setAsking(null);
    if (!id) return;
    let live = true;
    listVersions(id).then(
      (v) => live && setVersions(v),
      (e) => live && (setError(toAppError(e).message), setVersions([])),
    );
    return () => {
      live = false;
    };
  }, [id]);

  if (!id) return null;
  const now = Date.now();
  return (
    <>
      <Modal title={name ? `Versions of "${name}"` : "Versions"} wide onClose={() => useVersions.getState().close()}>
        <div className={styles.list} data-testid="versions">
          {versions === null ? (
            <div className={styles.hint}>Loading…</div>
          ) : error ? (
            <div className={styles.hint}>{error}</div>
          ) : versions.length === 0 ? (
            <div className={styles.hint}>Nothing kept yet. Earlier versions appear here as you work.</div>
          ) : (
            versions.map((v) => (
              <div key={v.id} className={styles.row} data-testid="version-row">
                <span className={styles.when} data-tip={relativeTime(v.time, now)}>
                  {new Date(v.time).toLocaleString()}
                </span>
                <span className={styles.why}>{WHY[v.reason] ?? v.reason}</span>
                <span className={styles.summary} data-tip={summaryLine(v.summary)}>
                  {summaryLine(v.summary)}
                </span>
                <Button size="sm" variant="secondary" aria-disabled={busy || undefined} data-tip="Put this version back" onClick={() => !busy && setAsking(v)}>
                  Restore
                </Button>
              </div>
            ))
          )}
        </div>
      </Modal>
      <ConfirmDialog
        open={asking !== null}
        title="Put this version back?"
        body="What you have now is kept as a version too."
        confirmLabel="Restore"
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const v = asking;
          setAsking(null);
          if (!v) return;
          setBusy(true);
          void restoreVersion(id, v.id, v.time).then((ok) => {
            setBusy(false);
            if (ok) {
              useVersions.getState().noteRestored();
              useVersions.getState().close();
            }
          });
        }}
      />
    </>
  );
}
