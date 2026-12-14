import { useEffect, useState } from "react";
import { Badge, Button } from "@/components";
import { MAX_MEMO_MS } from "./recorder";
import type { VoiceMemo } from "./useVoiceMemo";
import styles from "./VoiceBar.module.css";

export function formatClock(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The red badge that shows while the microphone is on (CLAUDE.md: always visible). */
export function MicBadge() {
  return (
    <Badge tone="danger" className={styles.mic} tip="The microphone is on. It stops when you stop, after 5 minutes, or when this window is hidden">
      Mic on
    </Badge>
  );
}

/** Object URL for playing a clip back while reviewing it. */
function useClipUrl(blob: Blob | null): string {
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!blob || typeof URL.createObjectURL !== "function") {
      setUrl("");
      return;
    }
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => {
      if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(u);
    };
  }, [blob]);
  return url;
}

/**
 * Recording controls: Record, then Stop; after a stop (or an automatic stop)
 * Save or Discard. Nothing is kept until Save.
 */
export function VoiceBar({ voice, onSaved }: { voice: VoiceMemo; onSaved?: () => void }) {
  const url = useClipUrl(voice.clip?.blob ?? null);
  const { phase } = voice;

  if (phase === "idle" && !voice.error) return null;

  return (
    <div className={styles.bar} role="group" aria-label="Voice memo">
      {phase === "recording" || phase === "starting" ? (
        <>
          <MicBadge />
          <span className={styles.clock} role="timer" aria-label="Recording time">
            {formatClock(voice.ms)} <span className={styles.max}>/ {formatClock(MAX_MEMO_MS)}</span>
          </span>
          <span className={styles.spacer} />
          <Button size="sm" variant="primary" icon="square" loading={phase === "starting"} data-tip="Stop recording. You can listen back before saving" onClick={() => void voice.stop()}>
            Stop
          </Button>
        </>
      ) : null}
      {phase === "review" || phase === "saving" ? (
        <>
          <span className={styles.clock}>{formatClock(voice.ms)}</span>
          {url ? <audio className={styles.audio} controls src={url} aria-label="Listen back" /> : null}
          {voice.notice ? <span className={styles.notice}>{voice.notice}</span> : null}
          <span className={styles.spacer} />
          <Button size="sm" variant="ghost" icon="trash-2" disabled={phase === "saving"} data-tip="Throw this recording away" onClick={voice.discard}>
            Discard
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon="check"
            loading={phase === "saving"}
            data-tip="Save to the Inbox folder and write down what was said"
            onClick={() =>
              void voice.save().then((it) => {
                if (it) onSaved?.();
              })
            }
          >
            Save
          </Button>
        </>
      ) : null}
      {voice.error ? (
        <span className={styles.error} role="alert">
          {voice.error}
        </span>
      ) : null}
    </div>
  );
}
