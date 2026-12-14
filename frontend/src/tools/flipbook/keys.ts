/**
 * The studio's keyboard (SPEC §1.2 to §1.7). One window listener while the
 * studio is mounted on the host. Keys that hold (Q light table, V peek at the
 * Stage, H hand, → thumb flip) have a keyup half. Focus in a text field, a
 * select, a slider, a menu or a dialog leaves every key alone.
 */
import { useEffect, useRef } from "react";
import { useAppWindow } from "@/desktop/window/context";
import { isEditableTarget, useWindowKey } from "@/lib/shortcuts";
import { copyFrames, deleteFrames, duplicateFrames, flushNow, goTo, newFrame, nudgeHold, pasteFrames, redo, setView, undo } from "./actions";
import { getDesk } from "./deskApi";
import { useFlipbook } from "./store";
import type { ToolId } from "@/flipbook/types";

const TOOL_KEYS: Record<string, ToolId> = { p: "pen", e: "eraser", l: "line", g: "fill", s: "select", t: "stamp", i: "eyedropper" };

export interface StudioKeyActions {
  toggleStudio(): void;
  openExport(): void;
  setPeek(on: boolean): void;
}

const S = () => useFlipbook.getState();

/** True when a key should be left to the control that has focus. */
export function leaveKey(t: EventTarget | null): boolean {
  if (isEditableTarget(t)) return true;
  if (!(t instanceof HTMLElement)) return false;
  if (t.tagName === "SELECT" || (t.tagName === "INPUT" && (t as HTMLInputElement).type === "range")) return true;
  return t.closest("[role=menu], [role=dialog][aria-modal=true]") !== null;
}

export function useStudioKeys(actions: StudioKeyActions, when: boolean): void {
  const ref = useRef(actions);
  ref.current = actions;
  // The listeners are `useWindowKey`s (only the focused desktop window sees keys); the held-key state lives in the effect.
  const handlers = useRef<{ down(e: KeyboardEvent): void; up(e: KeyboardEvent): void; blur(): void } | null>(null);
  useWindowKey("keydown", (e) => handlers.current?.down(e), { when });
  useWindowKey("keyup", (e) => handlers.current?.up(e), { when });
  // A window that loses focus lets go of every held key (Q, V, H, the thumb flip).
  const focused = useAppWindow()?.focused ?? true;
  useEffect(() => {
    if (!focused) handlers.current?.blur();
  }, [focused]);
  useEffect(() => {
    if (!when) return;
    let flip: ReturnType<typeof setTimeout> | undefined;
    const stopFlip = () => {
      clearTimeout(flip);
      flip = undefined;
    };
    /** "Thumb flip": holding an arrow plays at the flipbook's speed. */
    const startFlip = (dir: 1 | -1) => {
      const step = () => {
        const s = S();
        const next = s.frameIndex + dir;
        if (next < 0 || next >= (s.doc?.frames.length ?? 0)) return stopFlip();
        goTo(next);
        const hold = S().doc?.frames[next]?.hold ?? 1;
        flip = setTimeout(step, (1000 / (S().doc?.fps ?? 8)) * hold);
      };
      const hold = S().doc?.frames[S().frameIndex]?.hold ?? 1;
      flip = setTimeout(step, (1000 / (S().doc?.fps ?? 8)) * hold);
    };

    const down = (e: KeyboardEvent) => {
      if (leaveKey(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      const inReel = e.target instanceof HTMLElement && e.target.closest("[role=listbox]") !== null;
      const s = S();
      if (mod) {
        if (k === "z") (e.preventDefault(), void (e.shiftKey ? redo() : undo()));
        else if (k === "y") (e.preventDefault(), void redo());
        else if (k === "s") (e.preventDefault(), void flushNow().catch(() => undefined));
        else if (k === "e") (e.preventDefault(), ref.current.openExport());
        else if (inReel && k === "c") (e.preventDefault(), void copyFrames(false));
        else if (inReel && k === "x") (e.preventDefault(), void copyFrames(true));
        else if (inReel && k === "v") (e.preventDefault(), void pasteFrames());
        return;
      }
      if (e.altKey) return;
      if (e.key === " ") {
        e.preventDefault();
        if (!e.repeat) S().setPlaying(!s.playing);
      } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        if (inReel) return; // the reel's listbox handles its own arrows
        e.preventDefault();
        const dir = e.key === "ArrowRight" ? 1 : -1;
        if (!e.repeat) {
          goTo(s.frameIndex + dir * (e.shiftKey ? 10 : 1));
        } else if (flip === undefined && !e.shiftKey) startFlip(dir);
      } else if (e.key === "Home" && !inReel) (e.preventDefault(), goTo(0));
      else if (e.key === "End" && !inReel) (e.preventDefault(), goTo((s.doc?.frames.length ?? 1) - 1));
      else if (e.key === "Escape") {
        const d = getDesk();
        if (s.shootOpen) s.patch({ shootOpen: false });
        else if (d && (d.active || d.hasSelection())) d.cancel();
        else if (s.panel) s.patch({ panel: "" });
        else if (s.soundOpen) s.patch({ soundOpen: false });
      } else if (e.key === "Enter") {
        const d = getDesk();
        if (d?.hasSelection()) (e.preventDefault(), d.commitSelection());
      } else if (e.key === "Delete" || e.key === "Backspace") {
        const d = getDesk();
        e.preventDefault();
        if (d?.hasSelection()) d.deleteSelection();
        else void deleteFrames();
      } else if (e.key === "+" || e.key === "=") void nudgeHold(1);
      else if (e.key === "-") void nudgeHold(-1);
      else if (k === "q") S().patch({ lightTable: true });
      else if (k === "v") ref.current.setPeek(true);
      else if (k === "n") void newFrame();
      else if (k === "d") void duplicateFrames();
      else if (k === "o") S().patch({ onionOn: !s.onionOn });
      else if (k === "w") setView({ swapped: !s.view.swapped });
      else if (k === "c") S().patch({ shootOpen: !s.shootOpen });
      else if (k === "m") S().patch({ soundOpen: !s.soundOpen });
      else if (k === "f") ref.current.toggleStudio();
      else if (k === "h") {
        /* held: the Desk reads this itself */
      } else if (k in TOOL_KEYS && !e.shiftKey) setView({ tool: TOOL_KEYS[k] as ToolId });
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === "q") S().patch({ lightTable: false });
      else if (k === "v") ref.current.setPeek(false);
      else if (e.key === "ArrowRight" || e.key === "ArrowLeft") stopFlip();
    };
    const blur = () => {
      stopFlip();
      S().patch({ lightTable: false });
      ref.current.setPeek(false);
    };
    handlers.current = { down, up, blur };
    window.addEventListener("blur", blur);
    return () => {
      stopFlip();
      handlers.current = null;
      window.removeEventListener("blur", blur);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [when]);
}
