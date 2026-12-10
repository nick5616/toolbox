/**
 * An interactive terminal on a pseudo-terminal Go opened (Take the wheel, the
 * project shell). Keys go to FoundryService.PtyWrite, resizes to PtyResize,
 * output arrives as foundry:pty events for this ptyId. F5 uses it for project
 * shells; TerminalTab uses it for Take the wheel.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components";
import { FoundryService } from "@/lib/api";
import { on } from "@/lib/events";
import { base64ToBytes, textToBase64 } from "@/foundry/term/bytes";
import { Tablet } from "./kit";
import { Xterm, type XtermHandle } from "./Xterm";
import styles from "./PtyPane.module.css";

export interface PtyPaneProps {
  ptyId: string;
  /** The user closed the session (or acknowledged that it ended). */
  onClose: () => void;
  /** The label of the button shown once the session has ended and of the close button. */
  closeLabel?: string;
  /** The session ended by itself. */
  onExit?: (code: number) => void;
  /** Exposes the terminal (copy, focus) to the host. */
  onReady?: (h: XtermHandle) => void;
  /** Calls PtyClose before onClose (default). TerminalTab does it itself. */
  closeOnClose?: boolean;
  label?: string;
}

export function PtyPane({ ptyId, onClose, closeLabel = "Close", onExit, onReady, closeOnClose = true, label = "Interactive terminal" }: PtyPaneProps) {
  const handle = useRef<XtermHandle | null>(null);
  const backlog = useRef<Uint8Array[]>([]);
  const [ended, setEnded] = useState<{ code: number } | null>(null);
  const exitRef = useRef(onExit);
  exitRef.current = onExit;

  useEffect(() => {
    backlog.current = [];
    setEnded(null);
    return on("foundry:pty", (c) => {
      if (c.ptyId !== ptyId) return;
      if (c.data) {
        const bytes = base64ToBytes(c.data);
        if (handle.current) handle.current.write(bytes);
        else backlog.current.push(bytes);
      }
      if (c.exited) {
        setEnded({ code: c.code });
        exitRef.current?.(c.code);
      }
    });
  }, [ptyId]);

  const ready = useCallback(
    (h: XtermHandle) => {
      handle.current = h;
      for (const b of backlog.current) h.write(b);
      backlog.current = [];
      h.focus();
      onReady?.(h);
    },
    [onReady],
  );

  const send = useCallback(
    (data: string) => {
      void FoundryService.PtyWrite(ptyId, textToBase64(data)).catch(() => undefined);
    },
    [ptyId],
  );
  const resize = useCallback(
    (s: { cols: number; rows: number }) => {
      void FoundryService.PtyResize(ptyId, s.cols, s.rows).catch(() => undefined);
    },
    [ptyId],
  );
  const close = async () => {
    if (closeOnClose) await FoundryService.PtyClose(ptyId).catch(() => undefined);
    onClose();
  };

  return (
    <div className={styles.pane}>
      <div className={styles.term}>
        <Xterm label={label} onReady={ready} onData={send} onResize={resize} />
      </div>
      {ended && (
        <Tablet
          tone="pearl"
          title={`Session ended (code ${ended.code})`}
          actions={
            <Button size="sm" onClick={() => void close()}>
              {closeLabel}
            </Button>
          }
        />
      )}
    </div>
  );
}
