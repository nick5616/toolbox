/**
 * The live terminal of one run (SPEC §9.3): the backlog first, then foundry:term
 * chunks merged by byte offset, so nothing is written twice or skipped. A chunk
 * ahead of what was written triggers a re-read of the backlog from where we are.
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components";
import { FoundryService } from "@/lib/api";
import { on } from "@/lib/events";
import { base64ToBytes } from "@/foundry/term/bytes";
import { TermMerge, type MergeResult } from "@/foundry/term/merge";
import { Xterm, type XtermHandle } from "./Xterm";
import styles from "./Terminal.module.css";

export interface RunLiveProps {
  runId: string;
  running: boolean;
  /** Filled with the terminal once it exists. */
  handleRef: { current: XtermHandle | null };
  onFollowChange: (following: boolean) => void;
  onShowTranscript: () => void;
}

export function RunLive({ runId, running, handleRef, onFollowChange, onShowTranscript }: RunLiveProps) {
  const [handle, setHandle] = useState<XtermHandle | null>(null);
  const [empty, setEmpty] = useState(false);
  const [error, setError] = useState("");
  const runningRef = useRef(running);
  runningRef.current = running;

  useEffect(() => {
    if (!handle) return;
    let cancelled = false;
    let inflight = false;
    let again = false;
    let gapTries = 0;
    const merge = new TermMerge();
    handle.reset();

    const apply = (r: MergeResult) => {
      if (cancelled) return;
      if (r.reset) handle.reset();
      if (r.write.length) handle.write(r.write);
      if (!r.gap) {
        gapTries = 0;
        return;
      }
      // A chunk is ahead of what we wrote: read the backlog again (a few tries, in case it lags the event).
      if (gapTries++ < 5) {
        const delay = gapTries === 1 ? 0 : 300;
        setTimeout(() => {
          if (!cancelled) void fetchFrom(merge.next);
        }, delay);
      }
    };

    const fetchFrom = async (from: number) => {
      if (inflight) {
        again = true;
        return;
      }
      inflight = true;
      try {
        const b = await FoundryService.TermBacklog(runId, from);
        if (cancelled) return;
        const bytes = base64ToBytes(b.data);
        if (!merge.ready && bytes.length === 0 && !b.live && !runningRef.current) setEmpty(true);
        setError("");
        apply(merge.applyBacklog(b.from, bytes));
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      } finally {
        inflight = false;
        if (again && !cancelled) {
          again = false;
          void fetchFrom(merge.next);
        }
      }
    };

    // Subscribe before reading the backlog; the merger holds early chunks until it arrives.
    const off = on("foundry:term", (c) => {
      if (c.runId !== runId) return;
      setEmpty(false);
      apply(merge.applyLive(c.seq, base64ToBytes(c.data)));
    });
    void fetchFrom(0);

    return () => {
      cancelled = true;
      off();
    };
  }, [handle, runId]);

  return (
    <div className={styles.live}>
      <Xterm
        label="Run terminal (read only)"
        readOnly
        onReady={(h) => {
          handleRef.current = h;
          setHandle(h);
        }}
        onFollowChange={onFollowChange}
      />
      {(empty || error) && (
        <div className={styles.overlay}>
          <p>{error ? `Couldn't read the terminal: ${error}` : "No live output is kept for this run any more."}</p>
          <Button size="sm" onClick={onShowTranscript}>
            Open the transcript
          </Button>
        </div>
      )}
    </div>
  );
}
