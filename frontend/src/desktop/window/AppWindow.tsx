/**
 * A desktop window (Phase 28 §5): the frame, its title bar, eight resize
 * handles, the per-window providers and the tool inside.
 *
 * - Frames are positioned with left/top/width/height (never a transform), so
 *   `position: fixed` content keeps its containing block; drag and resize write
 *   those straight to the element (`useGestures`) and commit on release.
 * - Focus: the capture-phase pointerdown focuses the window without
 *   interfering with the click; DOM focus is restored on focus (§4.5).
 * - `--win-inset` (§11.3) is kept on the frame for full-cover overlays.
 * - Providers (per window): `AppWindowContext`, the title bar's header slot,
 *   `ClickInHost` + `ConstituentDrawer`, the pipeline banner and an error
 *   boundary (via `AppContent`).
 */
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { ClickInHost, ConfirmDialog, HeaderSlotProvider, cx } from "@/components";
import { HeaderPresenceContext } from "@/components/ToolHeader";
import { WINDOW_CONTENT_ATTR } from "@/lib/viewport";
import { WINDOW_DROP_PREFIX } from "@/shell/dropRouting";
import { useModules } from "@/state/modules";
import { useToolPoppedOut } from "@/state/windows";
import { ConstituentDrawer } from "@/shell/ConstituentDrawer";
import { PipelineBanner } from "@/shell/PipelineBanner";
import { PoppedOutPlaceholder } from "@/shell/PoppedOutPlaceholder";
import { appMeta } from "../apps";
import { Z } from "../layers";
import { animateMinimize, animateOpen, animateRestore, glide, shouldAnimateOpen, takeOpenFrom } from "../motion";
import { effectiveRect, RESIZE_DIRS, sameFrame } from "../placement";
import { macTop, useDesktop, useWindow, WINDOW_Z_BASE } from "../store";
import { isMac } from "@/lib/platform";
import type { Frame, WindowId } from "../types";
import { AppContent } from "./AppContent";
import { AppWindowContext } from "./context";
import { focusWindowDom, hasDomFocus, rememberFocus } from "./focus";
import { SleepingCard } from "./SleepingCard";
import { useSnapPreview } from "./snapPreview";
import { TitleBar } from "./TitleBar";
import { useFrameHandle } from "./useFrameHandle";
import { useWindowGestures } from "./useGestures";
import { writeInset } from "./winInset";
import styles from "./AppWindow.module.css";

/** The translucent zone shown under a window being dragged to an edge (§4.4). */
function SnapPreview({ id, frameEl, z }: { id: WindowId; frameEl: HTMLElement | null; z: number }) {
  const rect = useSnapPreview((s) => (s.id === id ? s.rect : null));
  const layer = frameEl?.parentElement;
  if (!rect || !layer) return null;
  return createPortal(
    <div className={styles.snapPreview} style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h, zIndex: z }} data-snap-preview aria-hidden="true" />,
    layer,
  );
}

function AppWindowImpl({ id, index }: { id: WindowId; index: number }) {
  const w = useWindow(id);
  const area = useDesktop((s) => s.area);
  const screen = useDesktop((s) => s.screen);
  const focused = useDesktop((s) => s.focused === id);
  const closeAsk = useDesktop((s) => s.closeRequest === id);
  const byId = useModules((s) => s.byId);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [frameEl, setFrameEl] = useState<HTMLElement | null>(null);
  const [, setHeaders] = useState(0);
  // The tool's header already names the document: the title bar doesn't repeat it.
  const docName = useDesktop((s) => s.windows[id]?.doc?.name ?? "");
  const [slotNamesDoc, setSlotNamesDoc] = useState(false);
  useEffect(() => {
    if (!slot || !docName || typeof MutationObserver === "undefined") {
      setSlotNamesDoc(false);
      return;
    }
    const check = () => {
      const inputs = Array.from(slot.querySelectorAll("input")).map((i) => i.value);
      setSlotNamesDoc((slot.textContent ?? "").includes(docName) || inputs.includes(docName));
    };
    check();
    const mo = new MutationObserver(check);
    mo.observe(slot, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["value"] });
    return () => mo.disconnect();
  }, [slot, docName]);
  const reportHeader = useCallback((present: boolean) => setHeaders((n) => Math.max(0, n + (present ? 1 : -1))), []);
  const handle = useFrameHandle(id, root);
  const visible = useSyncExternalStore(handle.subscribe, () => handle.getInfo().visible, () => true);
  const frameRef = useRef<HTMLElement | null>(null);
  const rootRef = useRef<HTMLElement | null>(null);
  const liveRef = useRef<Frame | null>(null);
  const prevArea = useRef(area);
  const titleId = useId();
  const poppedOut = useToolPoppedOut(w?.app ?? id);
  const gestures = useWindowGestures(id, frameRef, rootRef, liveRef);

  const minimized = w?.minimized ?? false;
  const [hidden, setHidden] = useState(minimized);
  const prevMin = useRef(minimized);
  const pendingRestore = useRef(false);

  const setFrame = useCallback((el: HTMLElement | null) => {
    frameRef.current = el;
    setFrameEl(el);
  }, []);
  const setContent = useCallback((el: HTMLElement | null) => {
    rootRef.current = el;
    setRoot(el);
  }, []);

  const top = macTop();
  const rect = w ? effectiveRect(w, area, screen, top) : null;

  // Open: from the launcher's rect (once per mounted window; restored sessions don't animate).
  const openedOnce = useRef(false);
  useEffect(() => {
    const el = frameRef.current;
    if (!el || openedOnce.current) return; // StrictMode runs effects twice
    openedOnce.current = true;
    const from = takeOpenFrom(id);
    if (!useDesktop.getState().windows[id]?.minimized && shouldAnimateOpen(id)) animateOpen(el, from);
  }, [id]);

  // Minimise / restore animations, then hide for good.
  useLayoutEffect(() => {
    if (prevMin.current === minimized) return;
    prevMin.current = minimized;
    const el = frameRef.current;
    if (minimized) {
      void animateMinimize(el, id).then(() => {
        if (useDesktop.getState().windows[id]?.minimized) setHidden(true);
      });
    } else {
      el?.getAnimations?.().forEach((a) => a.cancel());
      pendingRestore.current = true;
      setHidden(false);
    }
  }, [minimized, id]);
  useLayoutEffect(() => {
    if (hidden || !pendingRestore.current) return;
    pendingRestore.current = false;
    animateRestore(frameRef.current, id);
  }, [hidden, id]);

  // Where the frame is: glide when the window manager moved it, and keep `--win-inset` current.
  const rx = rect?.x;
  const ry = rect?.y;
  const rw = rect?.w;
  const rh = rect?.h;
  useLayoutEffect(() => {
    const el = frameRef.current;
    if (!el || rx === undefined || ry === undefined || rw === undefined || rh === undefined) return;
    const next: Frame = { x: rx, y: ry, w: rw, h: rh };
    const prev = liveRef.current;
    const resized = prevArea.current.w !== area.w || prevArea.current.h !== area.h;
    prevArea.current = area;
    if (prev && !sameFrame(prev, next) && !resized && useDesktop.getState().interacting !== id) glide(el, prev, next);
    liveRef.current = next;
    writeInset(el, rootRef.current);
  }, [rx, ry, rw, rh, area, id, w?.mode, w?.minimized, root]);

  // Content layout changes (a title bar appearing, the toolbar wrapping) move the content box.
  useEffect(() => {
    if (!root || typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => writeInset(frameRef.current, root));
    });
    ro.observe(root);
    const onResize = () => writeInset(frameRef.current, root);
    window.addEventListener("resize", onResize);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [root]);

  // DOM focus follows window focus (§4.5): back to where it was, else the content root.
  const wasFocused = useRef(false);
  useEffect(() => {
    if (focused && !wasFocused.current && !hasDomFocus(id)) focusWindowDom(id);
    wasFocused.current = focused;
  }, [focused, id]);

  if (!w || !rect) return null;
  const meta = appMeta(w.app, byId);
  const full = w.mode === "fullscreen";
  const flush = w.mode !== "normal";
  const z = full ? Z.fullscreen : WINDOW_Z_BASE + index;
  const style: CSSProperties = {
    left: rect.x,
    top: rect.y,
    width: rect.w,
    height: rect.h,
    zIndex: z,
    visibility: hidden && minimized ? "hidden" : undefined,
  };
  const handles = w.mode === "normal" && !w.snap;
  const keepReasons = Object.values(w.keepAwake);

  const onPointerDownCapture = () => {
    const s = useDesktop.getState();
    if (s.focused === id && s.order[s.order.length - 1] === id && !s.windows[id]?.minimized) return; // already focused: no store write
    s.focus(id);
  };

  return (
    <section
      ref={setFrame}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      className={cx(styles.frame, focused && styles.active, focused && !full && !flush && "forge-rim", flush && styles.flush, full && styles.full)}
      style={style}
      data-window={id}
      data-app={w.app}
      data-active={focused ? "true" : undefined}
      data-window-hidden={visible ? undefined : ""}
      data-mode={w.mode}
      data-asleep={w.awake ? undefined : "true"}
      onPointerDownCapture={onPointerDownCapture}
      onBlur={(e) => rememberFocus(id, e.target as HTMLElement)}
    >
      <div className={styles.inner}>
        {full ? <h2 id={titleId} className={styles.srTitle}>{meta?.name ?? w.app}</h2> : <TitleBar id={id} titleId={titleId} setSlot={setSlot} gestures={gestures} trafficLights={isMac && w.mode === "maximized"} hideDoc={slotNamesDoc} />}
        <div ref={setContent} id={`${WINDOW_DROP_PREFIX}${id}`} className={styles.content} tabIndex={-1} {...{ [WINDOW_CONTENT_ATTR]: id }} data-file-drop-target>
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
          <ConfirmDialog
            open={closeAsk}
            title={`Close ${meta?.name ?? w.app}?`}
            body={keepReasons.length > 0 ? keepReasons.join(". ") : "This window is still busy."}
            confirmLabel="Close anyway"
            tone="danger"
            onConfirm={() => {
              useDesktop.getState().cancelCloseRequest();
              void useDesktop.getState().close(id);
            }}
            onCancel={() => useDesktop.getState().cancelCloseRequest()}
          />
        </div>
      </div>
      {handles
        ? RESIZE_DIRS.map((dir) => <div key={dir} className={cx(styles.handle, styles[`h_${dir}`])} data-resize={dir} onPointerDown={gestures.onHandlePointerDown(dir)} />)
        : null}
      <SnapPreview id={id} frameEl={frameEl} z={z} />
    </section>
  );
}

export const AppWindow = memo(AppWindowImpl);
