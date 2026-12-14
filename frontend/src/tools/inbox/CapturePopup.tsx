import { useCallback, useEffect, useRef } from "react";
import { Kbd } from "@/components";
import { on } from "@/lib/events";
import { CaptureBox, type CaptureBoxHandle } from "./CaptureBox";
import { system } from "./system";
import styles from "./CapturePopup.module.css";

/** How long "Saved" shows before the popup hides itself. */
export const CLOSE_AFTER_SAVE_MS = 500;

/**
 * The capture popup (`/?window=popup&view=capture`, opened by the capture
 * hotkey): one box that grows. Enter saves and closes, Esc closes. It never
 * sends keystrokes to other apps and has no microphone (voice memos live in
 * the Inbox window only).
 */
export default function CapturePopup() {
  const box = useRef<CaptureBoxHandle>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () =>
      on("window:show", (ev) => {
        if (ev.view !== "capture") return;
        if (timer.current) clearTimeout(timer.current);
        box.current?.reset();
        box.current?.focus();
      }),
    [],
  );
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const onSaved = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      box.current?.reset();
      system.hideSelf();
    }, CLOSE_AFTER_SAVE_MS);
  }, []);

  return (
    <div className={styles.root}>
      <CaptureBox ref={box} source="popup" onSaved={onSaved} onEscape={() => system.hideSelf()} />
      <footer className={styles.footer} aria-hidden="true">
        <span>
          <Kbd combo="Enter" /> save
        </span>
        <span>
          <Kbd combo="Escape" /> close
        </span>
      </footer>
    </div>
  );
}
