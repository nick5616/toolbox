/**
 * The camera / microphone error panel (Phase 22 SPEC §9): the four cases
 * (denied, notFound, inUse, failed), each with what to do about it. Shown inside
 * Shoot mode and the Sound drawer; it never crashes the tool.
 */
import { toast } from "@/components";
import type { CameraError } from "@/flipbook/types";
import { FlipbookService } from "@/lib/api";
import { toAppError } from "@/lib/errors";
import { isMac } from "@/lib/platform";
import { Button } from "../ui";
import styles from "./DeviceError.module.css";

export type DeviceKind = "camera" | "microphone";

export interface DeviceErrorCopy {
  title: string;
  hint: string;
  /** Show "Open <kind> settings". */
  settings: boolean;
  retry: boolean;
}

/** What the panel says for an error (exported for tests). */
export function deviceErrorCopy(kind: DeviceKind, error: Pick<CameraError, "code" | "message">, mac = isMac): DeviceErrorCopy {
  switch (error.code) {
    case "denied":
      return {
        title: `Toolbox isn't allowed to use the ${kind}.`,
        hint: mac
          ? `Allow Toolbox in System Settings → Privacy & Security → ${kind === "camera" ? "Camera" : "Microphone"}.`
          : `Turn on "Let desktop apps access your ${kind}" in Windows Settings.`,
        settings: true,
        retry: true,
      };
    case "notFound":
      return { title: `No ${kind} found`, hint: `Plug one in, then try again.`, settings: false, retry: true };
    case "inUse":
      return { title: `The ${kind} is being used by another app.`, hint: "Close the other app, then try again.", settings: false, retry: true };
    default:
      return { title: error.message || `The ${kind} didn't start.`, hint: "", settings: false, retry: true };
  }
}

export interface DeviceErrorPanelProps {
  kind: DeviceKind;
  error: Pick<CameraError, "code" | "message">;
  onRetry(): void;
  className?: string;
}

export function DeviceErrorPanel({ kind, error, onRetry, className }: DeviceErrorPanelProps) {
  const copy = deviceErrorCopy(kind, error);
  const openSettings = () => {
    FlipbookService.OpenPrivacySettings(kind).catch((e: unknown) => toast({ title: toAppError(e).message, tone: "danger" }));
  };
  return (
    <div role="alert" className={`${styles.panel} ${className ?? ""}`} data-testid={`${kind}-error`} data-code={error.code}>
      <strong className={styles.title}>{copy.title}</strong>
      {copy.hint ? <p className={styles.hint}>{copy.hint}</p> : null}
      <div className={styles.actions}>
        {copy.settings ? (
          <Button icon="settings" variant="primary" tip={`Open the system's ${kind} privacy settings`} onClick={openSettings}>
            Open {kind} settings
          </Button>
        ) : null}
        {copy.retry ? (
          <Button icon="refresh-cw" tip={`Ask for the ${kind} again`} onClick={onRetry}>
            Try again
          </Button>
        ) : null}
      </div>
    </div>
  );
}
