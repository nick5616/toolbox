/**
 * A desktop window (Phase 28 §5). W0: a plain frame with a title bar (icon,
 * title, the ToolHeader slot, minimise/maximise/close), a basic title-bar
 * drag, and the per-window providers. W1 replaces the frame (resize handles,
 * snapping, magnet, layouts, motion, sleeping card, app menu) but keeps the
 * providers and the `data-*` attributes.
 */
import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { ClickInHost, HeaderSlotProvider, Icon, IconButton, cx } from "@/components";
import { HeaderPresenceContext } from "@/components/ToolHeader";
import { WINDOW_CONTENT_ATTR } from "@/lib/viewport";
import { useModules } from "@/state/modules";
import { useToolPoppedOut } from "@/state/windows";
import { ConstituentDrawer } from "@/shell/ConstituentDrawer";
import { PipelineBanner } from "@/shell/PipelineBanner";
import { PoppedOutPlaceholder } from "@/shell/PoppedOutPlaceholder";
import { appMeta } from "../apps";
import { Z } from "../layers";
import { effectiveRect } from "../placement";
import { isWindowVisible, useDesktop, useWindow, WINDOW_Z_BASE } from "../store";
import type { WindowId } from "../types";
import { AppContent } from "./AppContent";
import { AppWindowContext, MutableWindowHandle } from "./context";
import styles from "./AppWindow.module.css";

/** Keeps the window's handle in step with the store and its content size. */
function useHandle(id: WindowId, root: HTMLElement | null): MutableWindowHandle {
  const w = useWindow(id);
  const focused = useDesktop((s) => s.focused === id);
  const visible = useDesktop((s) => isWindowVisible(s, id));
  const resizing = useDesktop((s) => s.interacting === id);
  const handle = useMemo(
    () =>
      new MutableWindowHandle({
        id,
        app: w?.app ?? id,
        focused: false,
        visible: true,
        resizing: false,
        mode: w?.mode ?? "normal",
        minimized: false,
        size: { w: 0, h: 0 },
        root: null,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id],
  );
  const hidden = typeof document !== "undefined" && document.hidden;
  useEffect(() => {
    if (!w) return;
    handle.update({ app: w.app, focused, visible: visible && !hidden, resizing, mode: w.mode, minimized: w.minimized, root });
  }, [handle, w, focused, visible, resizing, root, hidden]);
  useEffect(() => {
    const onVis = () => handle.update({ visible: !document.hidden && isWindowVisible(useDesktop.getState(), id) });
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [handle, id]);
  useEffect(() => {
    if (!root || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => handle.update({ size: { w: root.clientWidth, h: root.clientHeight } }));
    });
    ro.observe(root);
    handle.update({ size: { w: root.clientWidth, h: root.clientHeight } });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [handle, root]);
  return handle;
}

function AppWindowImpl({ id, index }: { id: WindowId; index: number }) {
  const w = useWindow(id);
  const area = useDesktop((s) => s.area);
  const screen = useDesktop((s) => s.screen);
  const focused = useDesktop((s) => s.focused === id);
  const byId = useModules((s) => s.byId);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [, setHeaders] = useState(0);
  const reportHeader = useCallback((present: boolean) => setHeaders((n) => Math.max(0, n + (present ? 1 : -1))), []);
  const handle = useHandle(id, root);
  const frameRef = useRef<HTMLElement>(null);
  const titleId = useId();
  const poppedOut = useToolPoppedOut(w?.app ?? id);

  if (!w) return null;
  const meta = appMeta(w.app, byId);
  const rect = effectiveRect(w, area, screen);
  const full = w.mode === "fullscreen";
  const style: CSSProperties = {
    left: rect.x,
    top: rect.y,
    width: rect.w,
    height: rect.h,
    zIndex: full ? Z.fullscreen : WINDOW_Z_BASE + index,
    visibility: w.minimized ? "hidden" : undefined,
  };
  const desk = useDesktop.getState;

  // W0's basic drag (W1 replaces it): pointer capture, direct style writes, commit on release.
  const onTitleDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button !== 0 || w.mode !== "normal") return;
    if ((e.target as HTMLElement).closest("button, input, select, textarea, a, [data-no-drag]")) return;
    const el = frameRef.current;
    if (!el) return;
    const start = { px: e.clientX, py: e.clientY, x: rect.x, y: rect.y };
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    desk().setInteracting(id);
    let raf = 0;
    let last = { x: start.x, y: start.y };
    const move = (ev: PointerEvent) => {
      last = { x: start.x + ev.clientX - start.px, y: Math.max(0, start.y + ev.clientY - start.py) };
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        el.style.left = `${last.x}px`;
        el.style.top = `${last.y}px`;
      });
    };
    const up = () => {
      cancelAnimationFrame(raf);
      target.removeEventListener("pointermove", move);
      target.removeEventListener("pointerup", up);
      target.removeEventListener("pointercancel", up);
      desk().setInteracting(null);
      desk().commitFrame(id, { x: last.x, y: last.y, w: rect.w, h: rect.h });
    };
    target.addEventListener("pointermove", move);
    target.addEventListener("pointerup", up);
    target.addEventListener("pointercancel", up);
  };

  const title = meta?.name ?? w.app;
  return (
    <section
      ref={frameRef}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className={cx(styles.frame, focused && styles.active, w.mode !== "normal" && styles.flush, full && styles.full)}
      style={style}
      data-window={id}
      data-app={w.app}
      onPointerDownCapture={() => desk().focus(id)}
    >
      {full ? null : (
        <header className={styles.titlebar} onPointerDown={onTitleDown} onDoubleClick={(e) => !(e.target as HTMLElement).closest("button") && desk().toggleMaximize(id)}>
          <Icon name={meta?.icon ?? "app-window"} size={16} className={styles.icon} />
          <h2 id={titleId} className={styles.title}>
            {title}
            {w.doc ? <span className={styles.doc}> — {w.doc.name}</span> : null}
            {w.doc?.dirty ? <span className={styles.dirty}> •</span> : null}
          </h2>
          <div ref={setSlot} className={styles.slot} data-testid="header-slot" />
          <div className={styles.controls}>
            <IconButton size="sm" icon="picture-in-picture-2" label="Pop out" data-tip="Open in its own window" onClick={() => void desk().popOut(id)} />
            <IconButton size="sm" icon="minus" label="Minimise" onClick={() => desk().minimize(id)} />
            <IconButton size="sm" icon={w.mode === "maximized" ? "minimize-2" : "maximize-2"} label={w.mode === "maximized" ? "Restore" : "Maximise"} onClick={() => desk().toggleMaximize(id)} />
            <IconButton size="sm" icon="x" label="Close" onClick={() => void desk().close(id)} />
          </div>
        </header>
      )}
      <div ref={setRoot} className={styles.content} {...{ [WINDOW_CONTENT_ATTR]: id }} data-file-drop-target>
        <AppWindowContext.Provider value={handle}>
          <HeaderPresenceContext.Provider value={reportHeader}>
            <HeaderSlotProvider value={full ? null : slot}>
              <PipelineBanner view={w.app} />
              <ClickInHost className={styles.host}>
                <main className={styles.view}>
                  {poppedOut ? <PoppedOutPlaceholder windowKey={poppedOut} /> : w.awake ? <AppContent app={w.app} /> : <SleepingCard id={id} />}
                </main>
                <ConstituentDrawer view={w.app} />
              </ClickInHost>
            </HeaderSlotProvider>
          </HeaderPresenceContext.Provider>
        </AppWindowContext.Provider>
      </div>
    </section>
  );
}

/** W0's sleeping card (W1 replaces it with §4.7's). */
function SleepingCard({ id }: { id: WindowId }) {
  const w = useWindow(id);
  const byId = useModules((s) => s.byId);
  if (!w) return null;
  return (
    <button type="button" className={styles.sleeping} onClick={() => useDesktop.getState().wake(id)}>
      <Icon name={appMeta(w.app, byId)?.icon ?? "app-window"} size={28} />
      <span>{appMeta(w.app, byId)?.name ?? w.app}</span>
      {w.doc ? <span>{w.doc.name}</span> : null}
      <span className={styles.sleepHint}>Asleep · Click to wake</span>
    </button>
  );
}

export const AppWindow = memo(AppWindowImpl);
