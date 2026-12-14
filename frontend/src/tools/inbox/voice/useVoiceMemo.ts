import { useCallback, useEffect, useRef, useState } from "react";
import { useAppWindow } from "@/desktop/window/context";
import { useKeepAwake } from "@/desktop/window/hooks";
import { InboxService, type InboxItem } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { blobToBase64, newVoiceRecorder, VoiceError, type StopReason, type VoiceClip, type VoiceRecorder } from "./recorder";

export type VoicePhase = "idle" | "starting" | "recording" | "review" | "saving";

export interface VoiceMemo {
  phase: VoicePhase;
  /** Recording time so far, or the clip's length in review. */
  ms: number;
  /** The recorded clip while reviewing (for playback). */
  clip: VoiceClip | null;
  /** Why the recorder let go of the microphone by itself ("" = the user stopped it). */
  notice: string;
  error: string;
  /** True exactly while the microphone is on. */
  micOn: boolean;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  /** Saves the reviewed clip as an Inbox item. */
  save: () => Promise<InboxItem | null>;
  /** Throws the recording away. */
  discard: () => void;
}

const NOTICES: Record<StopReason, string> = {
  max: "Stopped at 5 minutes.",
  hidden: "Stopped because the window was hidden.",
  ended: "Stopped because the microphone was disconnected.",
  halt: "Stopped because the window went out of sight.",
};

/**
 * Voice memo state for the Inbox window (B0.3). The microphone is on only in
 * the "recording" phase; it is released when the user stops, after 5 minutes,
 * and whenever the window is minimised, asleep, hidden or covered. A recorded
 * clip lives in memory until the user presses Save; leaving the tool throws it
 * away.
 */
export function useVoiceMemo(): VoiceMemo {
  const [phase, setPhase] = useState<VoicePhase>("idle");
  const [ms, setMs] = useState(0);
  const [clip, setClip] = useState<VoiceClip | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const rec = useRef<VoiceRecorder | null>(null);
  const phaseRef = useRef<VoicePhase>("idle");
  phaseRef.current = phase;
  const offAuto = useRef<(() => void) | null>(null);

  const win = useAppWindow();
  const outOfSight = win ? !win.visible || win.minimized : false;
  useKeepAwake(phase === "recording" ? "Recording a voice memo" : null);

  const toReview = useCallback(async (reason: StopReason | "") => {
    const r = rec.current;
    if (!r) return;
    try {
      const c = await r.stop();
      setClip(c);
      setMs(c.ms);
      setNotice(reason ? NOTICES[reason] : "");
      setPhase("review");
    } catch (e) {
      setError(e instanceof VoiceError ? e.message : toAppError(e).message);
      setPhase("idle");
    } finally {
      offAuto.current?.();
      offAuto.current = null;
      rec.current = null;
    }
  }, []);

  const start = useCallback(async () => {
    if (phaseRef.current !== "idle") return;
    setError("");
    setNotice("");
    setClip(null);
    setMs(0);
    setPhase("starting");
    const r = newVoiceRecorder();
    rec.current = r;
    offAuto.current = r.onAutoStop((reason) => void toReview(reason));
    try {
      await r.start();
      setPhase("recording");
    } catch (e) {
      offAuto.current?.();
      offAuto.current = null;
      rec.current = null;
      setError(e instanceof VoiceError ? e.message : toAppError(e).message);
      setPhase("idle");
    }
  }, [toReview]);

  const stop = useCallback(async () => {
    if (phaseRef.current !== "recording") return;
    await toReview("");
  }, [toReview]);

  const discard = useCallback(() => {
    rec.current?.cancel();
    offAuto.current?.();
    offAuto.current = null;
    rec.current = null;
    setClip(null);
    setMs(0);
    setNotice("");
    setPhase("idle");
  }, []);

  const save = useCallback(async () => {
    const c = clip;
    if (!c || phaseRef.current !== "review") return null;
    setPhase("saving");
    setError("");
    try {
      const item = await InboxService.SaveVoiceMemo(await blobToBase64(c.blob), c.ext);
      setClip(null);
      setMs(0);
      setNotice("");
      setPhase("idle");
      return item;
    } catch (e) {
      setError(toAppError(e).message);
      setPhase("review");
      return null;
    }
  }, [clip]);

  // The elapsed time while recording.
  useEffect(() => {
    if (phase !== "recording") return;
    const began = Date.now();
    const t = setInterval(() => setMs(Date.now() - began), 250);
    return () => clearInterval(t);
  }, [phase]);

  // Out of sight: let go of the microphone now (the audio waits for Save or Discard).
  useEffect(() => {
    if (outOfSight && phaseRef.current === "recording") rec.current?.halt("halt");
  }, [outOfSight]);

  // Leaving the tool: the microphone off and nothing kept.
  useEffect(
    () => () => {
      rec.current?.cancel();
      offAuto.current?.();
    },
    [],
  );

  return { phase, ms, clip, notice, error, micOn: phase === "recording", start, stop, save, discard };
}
