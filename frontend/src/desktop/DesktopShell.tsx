/**
 * The main window's shell (Phase 28): the desktop.
 * Layout (a grid): an optional desktop-wide banner, the desktop area (surface,
 * widgets, windows) and the taskbar. The windows layer spans the area and the
 * taskbar so a full-screen window can cover both.
 *
 * W0 owns this file's structure and the slots (`<Surface/>`, `<Widgets/>`,
 * `<Taskbar/>`); W1–W3 fill the slots without editing it.
 */
import { lazy, Suspense, useEffect, useMemo, useRef } from "react";
import { LibraryPickerHost } from "@/blocks/library-picker";
import { Toaster } from "@/components";
import { setNavigator, useUI } from "@/state/ui";
import { shellOverlays } from "@/tools";
import { ToolsFolderBanner } from "@/views/setup/ToolsFolderBanner";
import { BatchResultsDialog } from "@/shell/BatchResultsDialog";
import { CommandPalette } from "@/shell/CommandPalette";
import { DropOverlay } from "@/shell/DropOverlay";
import { useFocusNotices } from "@/shell/focusShell";
import { ShortcutsOverlay } from "@/shell/ShortcutsOverlay";
import { useBuiltinCommands } from "@/shell/useBuiltinCommands";
import { useGlobalPaste } from "@/shell/useGlobalPaste";
import { useJobToasts } from "@/shell/useJobToasts";
import { usePipelineNotices } from "@/shell/usePipelineNotices";
import { useShellShortcuts } from "@/shell/useShellShortcuts";
import { isApp, windowIdOf } from "./apps";
import { useDesktop, useOrder } from "./store";
import { Surface } from "./surface/Surface";
import { Taskbar } from "./taskbar/Taskbar";
import { setDesktopMounted, setKeyTarget } from "./window/context";
import { AppWindow } from "./window/AppWindow";
import { MacStrip } from "./window/MacStrip";
import { Switcher } from "./switcher/Switcher";
import { Widgets } from "./widgets/Widgets";
import { useDesktopEffects } from "./useDesktopEffects";
import { useForge } from "@/forge/light";
import styles from "./DesktopShell.module.css";

const SetupView = lazy(() => import("@/views/setup/SetupView").then((m) => ({ default: m.SetupView })));

/**
 * Windows render in a stable DOM order (when they opened) and stack by z-index
 * from `order`. Re-ordering the DOM on focus would detach the window under the
 * pointer mid-click: the first click on a background window's controls was
 * lost, and a drag started on it didn't move.
 */
function WindowsLayer() {
  const order = useOrder();
  const stableKey = useDesktop((s) =>
    Object.values(s.windows)
      .sort((a, b) => a.openedAt - b.openedAt || a.id.localeCompare(b.id))
      .map((w) => w.id)
      .join("\u0000"),
  );
  const stable = useMemo(() => (stableKey ? stableKey.split("\u0000") : []), [stableKey]);
  return (
    <div className={styles.windows}>
      <MacStrip />
      {stable.map((id) => (
        <AppWindow key={id} id={id} index={Math.max(0, order.indexOf(id))} />
      ))}
    </div>
  );
}

/** Measures the desktop area and the whole shell into the store. */
function useMeasure(area: React.RefObject<HTMLElement | null>, screen: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const a = area.current;
    const s = screen.current;
    if (!a || !s) return;
    const measure = () => useDesktop.getState().setArea({ w: a.clientWidth, h: a.clientHeight }, { w: s.clientWidth, h: s.clientHeight });
    measure();
    if (typeof ResizeObserver === "undefined") return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    });
    ro.observe(a);
    ro.observe(s);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [area, screen]);
}

/** Opens windows for `navigate`/`handOff`, keeps `useUI.view` = the focused app, and opens the saved view at start. */
function useDesktopBridge() {
  useEffect(() => {
    setDesktopMounted(true);
    setKeyTarget(useDesktop.getState().focused);
    const off = setNavigator((view) => {
      if (view === "desktop") {
        useDesktop.getState().focusDesktop();
        return;
      }
      useDesktop.getState().open(view);
    });
    const sync = () => {
      const s = useDesktop.getState();
      const app = s.focused ? (s.windows[s.focused]?.app ?? null) : null;
      const view = app ?? "desktop";
      if (useUI.getState().view !== view && useUI.getState().view !== "setup") useUI.setState({ view });
    };
    const unsub = useDesktop.subscribe((s, p) => {
      if (s.focused !== p.focused || (s.focused && s.windows[s.focused]?.app !== p.windows[s.focused]?.app)) sync();
    });
    // First open: the last view, when it is an app and nothing was restored.
    const start = useUI.getState().view;
    if (Object.keys(useDesktop.getState().windows).length === 0 && start && isApp(start)) useDesktop.getState().open(start);
    sync();
    // Picks Rounds (and others) borrow full screen while leased.
    const unLease = useUI.subscribe((s, p) => {
      if (s.studioLease === p.studioLease) return;
      const d = useDesktop.getState();
      if (p.studioLease) d.endLease(windowIdOf(p.studioLease));
      if (s.studioLease) {
        const id = windowIdOf(s.studioLease);
        if (d.windows[id]) d.setMode(id, "fullscreen", { leased: true });
      }
    });
    return () => {
      off();
      unsub();
      unLease();
      setDesktopMounted(false);
    };
  }, []);
}

export function DesktopShell() {
  const areaRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const view = useUI((s) => s.view);
  const returnView = useUI((s) => s.returnView);
  // §24: an app on screen covers Home; Home stops drawing (and can't be tabbed into) behind it.
  const home = useDesktop((s) => s.focused === null);

  useBuiltinCommands();
  useShellShortcuts();
  useGlobalPaste();
  useJobToasts();
  useFocusNotices();
  usePipelineNotices();
  useDesktopBridge();
  useDesktopEffects();
  useForge();
  useMeasure(areaRef, screenRef);

  return (
    <div id="app-root" className={styles.root} data-file-drop-target data-desktop>
      <div className={styles.banner}>
        <ToolsFolderBanner />
      </div>
      <div ref={areaRef} className={styles.area} data-home={home ? "" : undefined} inert={!home}>
        <Surface />
        <Widgets />
      </div>
      <div ref={screenRef} className={styles.screen}>
        <WindowsLayer />
      </div>
      <div className={styles.bottom}>
        <Taskbar />
      </div>
      {view === "setup" ? (
        <Suspense fallback={null}>
          <SetupView
            overlay
            onClose={() => {
              const back = returnView === "setup" ? "desktop" : returnView;
              useUI.setState({ view: back });
              useUI.getState().navigate(back);
            }}
          />
        </Suspense>
      ) : null}
      <Switcher />
      <CommandPalette />
      <DropOverlay />
      <Suspense fallback={null}>
        {shellOverlays.map((Overlay, i) => (
          <Overlay key={i} />
        ))}
      </Suspense>
      <Toaster />
      <div className={styles.shellDialogs}>
        <ShortcutsOverlay />
        <BatchResultsDialog />
        <LibraryPickerHost />
      </div>
    </div>
  );
}
