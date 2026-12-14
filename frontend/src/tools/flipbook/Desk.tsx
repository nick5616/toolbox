/**
 * The Desk: the screen you draw on. A focusable canvas with the current frame,
 * onion skin and tracing guide (Desk only), whole-pixel zoom, pan, and the
 * pointer input that drives `deskController`. Never anything animated on the
 * canvas itself (SPEC §3.1).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Rect } from "@/flipbook/api";
import type { ComposeFrame, OnionFrames } from "@/flipbook/types";
import { useAppWindow } from "@/desktop/window/context";
import { useWindowKey } from "@/lib/shortcuts";
import { useElementSize } from "@/lib/useElementSize";
import { buildFrame, buildOnion, type ComposeCtx } from "./compose";
import { getDesk, setDesk } from "./deskApi";
import { createDeskController, type DeskHost, type Overlay } from "./deskController";
import { fitZoom, layerName, resolveZoom, stepZoom, ZOOM_STEPS, type Zoom } from "./doc";
import { commitInk, hint as showHint, setView } from "./actions";
import { SCREEN_PAD, useCompositorCanvas } from "./screen";
import { getSession } from "./session";
import { findStamp } from "./stamps";
import { selectedRange, useFlipbook } from "./store";
import { Button, Menu, Tray, TraySeparator, type MenuItemDef } from "./ui";
import styles from "./desk.module.css";
import screen from "./screen.module.css";

const S = () => useFlipbook.getState();

function SelectionBar({ onMakeStamp }: { onMakeStamp(): void }) {
  return (
    <Tray label="Selection" className={styles.selBar}>
      <Button glyph="swap" tip="Flip left to right" onClick={() => deskDo((c) => c.flip("h"))} />
      <Button icon="arrow-down-up" tip="Flip top to bottom" onClick={() => deskDo((c) => c.flip("v"))} />
      <Button icon="rotate-cw" tip="Rotate 90 degrees" onClick={() => deskDo((c) => c.rotate(90))} />
      <Button icon="zoom-in" tip="Scale up 2× (pixel-crisp)" onClick={() => deskDo((c) => c.scale(2))} />
      <Button icon="zoom-out" tip="Scale down to half" onClick={() => deskDo((c) => c.scale(0.5))} />
      <TraySeparator />
      <Button icon="step-forward" tip="Copy to the next frame" onClick={() => deskDo((c) => void c.copyToNextFrame())} />
      <Button icon="copy" tip="Paste onto the selected frames (Shift-click the reel to pick a range)" onClick={() => deskDo((c) => void c.pasteOntoRange())} />
      <Button glyph="stamp" tip="Make stamp: keep this selection as a stamp" onClick={onMakeStamp} />
      <TraySeparator />
      <Button icon="trash-2" tip="Delete the selection" kbd="Del" onClick={() => deskDo((c) => c.deleteSelection())} />
      <Button icon="check" tip="Put it down" kbd="Enter" variant="primary" onClick={() => deskDo((c) => c.commitSelection())} />
    </Tray>
  );
}

function deskDo(fn: (c: NonNullable<ReturnType<typeof getDesk>>) => void): void {
  const c = getDesk();
  if (c) fn(c);
}

export interface DeskProps {
  /** The selection became a stamp request (the Stamps panel owns the naming). */
  onMakeStamp(): void;
}

export function Desk({ onMakeStamp }: DeskProps) {
  const id = useFlipbook((s) => s.id);
  const doc = useFlipbook((s) => s.doc);
  const frameIndex = useFlipbook((s) => s.frameIndex);
  const view = useFlipbook((s) => s.view);
  const onionOn = useFlipbook((s) => s.onionOn);
  const light = useFlipbook((s) => s.lightTable);
  const zoom = useFlipbook((s) => s.zoom);
  const inkTick = useFlipbook((s) => s.inkTick);
  const hintText = useFlipbook((s) => s.hint);
  const w = doc?.width ?? 0;
  const h = doc?.height ?? 0;
  const { canvasRef, comp, ready, gl } = useCompositorCanvas(w, h, doc?.paper ?? "#ffffff", doc?.inks ?? []);
  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const size = useElementSize(area);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [hasSel, setHasSel] = useState(false);
  const [handHeld, setHandHeld] = useState(false);
  const frameRef = useRef<ComposeFrame | null>(null);
  const onionRef = useRef<OnionFrames | undefined>(undefined);
  const penSeen = useRef(false);
  const panning = useRef<{ x: number; y: number; px: number; py: number } | null>(null);

  const fit = fitZoom(size.width - SCREEN_PAD, size.height - SCREEN_PAD, w, h);
  const z = resolveZoom(zoom, size.width - SCREEN_PAD, size.height - SCREEN_PAD, w, h);
  const dw = Math.floor(w * z);
  const dh = Math.floor(h * z);

  const paint = useCallback(() => {
    const f = frameRef.current;
    if (f) comp.current?.drawFrame("desk", f, onionRef.current);
  }, [comp]);

  const ctl = useMemo(() => {
    let redrawOverlay: () => void = () => undefined;
    const host: DeskHost = {
      doc: () => S().doc,
      view: () => S().view,
      frameIndex: () => S().frameIndex,
      store: () => getSession()?.store ?? null,
      selectMode: () => S().selectMode,
      stamp: () => {
        const d = findStamp(S().stampId);
        return d ? { bmp: d.bmp, user: !!d.user } : null;
      },
      range: () => selectedRange(S()),
      setInk: (i) => setView({ ink: i }),
      commit: commitInk,
      redraw: () => {
        paintRef.current();
        redrawOverlay();
      },
      changed: (frame, layer, bmp, r: Rect) => comp.current?.uploadRect(frame, layer, bmp, r.x, r.y, r.w, r.h),
      hint: showHint,
      selection: (has) => setHasSel(has),
    };
    const c = createDeskController(host);
    redrawOverlay = () => setOverlay(c.overlay());
    return c;
  }, [comp]);
  const paintRef = useRef(paint);
  paintRef.current = paint;

  useEffect(() => {
    setDesk(ctl);
    return () => {
      ctl.commitSelection();
      setDesk(null);
    };
  }, [ctl]);

  // Leaving the selection tool or the frame puts a floating selection down.
  useEffect(() => {
    if (view.tool !== "select") ctl.commitSelection();
  }, [view.tool, ctl]);
  useEffect(() => () => ctl.commitSelection(), [frameIndex, ctl]);

  // Rebuild what the Desk shows: the frame, its guide and the onion skin.
  useEffect(() => {
    const session = getSession();
    if (!doc || !session) return;
    let cancelled = false;
    const ctx: ComposeCtx = { projectId: id, doc, store: session.store };
    void (async () => {
      const fr = doc.frames[frameIndex];
      if (!fr) return;
      // Every layer must be decoded so strokes have a bitmap to draw into.
      await Promise.all(doc.layers.map((l) => session.store.get(fr.id, l.id)));
      const f = await buildFrame(ctx, frameIndex, { photo: true, guide: true, guideOpacity: view.guideOpacity });
      let onion: OnionFrames | undefined;
      if (light && frameIndex > 0) {
        const prev = await buildFrame(ctx, frameIndex - 1, { photo: view.onion.photos });
        if (prev) onion = { frames: [{ frame: prev, side: "before", distance: 1 }], opacity: 1, tint: false, photos: view.onion.photos };
      } else onion = await buildOnion(ctx, frameIndex, view, onionOn);
      if (cancelled) return;
      frameRef.current = f;
      onionRef.current = onion;
      paint();
    })();
    return () => {
      cancelled = true;
    };
  }, [doc, id, frameIndex, view.onion, view.guideOpacity, onionOn, light, inkTick, ready, paint, view]);

  // Zoom changed: recentre.
  useEffect(() => setPan({ x: 0, y: 0 }), [zoom, w, h]);

  // Ctrl+wheel steps the zoom (a native listener: React's wheel handler is passive).
  useEffect(() => {
    if (!area) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      S().patch({ zoom: stepZoom(S().zoom, e.deltaY < 0 ? 1 : -1, fit) });
    };
    area.addEventListener("wheel", onWheel, { passive: false });
    return () => area.removeEventListener("wheel", onWheel);
  }, [area, fit]);

  // Hold H to pan.
  const holdH = (down: boolean) => (e: KeyboardEvent) => {
    if (e.key.toLowerCase() === "h" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      setHandHeld(down);
    }
  };
  useWindowKey("keydown", holdH(true));
  useWindowKey("keyup", holdH(false));
  // Losing the window's focus lets go of the hand.
  const winFocused = useAppWindow()?.focused ?? true;
  useEffect(() => {
    if (!winFocused) setHandHeld(false);
  }, [winFocused]);

  const toCanvas = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current?.getBoundingClientRect();
    if (!r || r.width === 0) return { x: 0, y: 0 };
    return { x: ((e.clientX - r.left) * w) / r.width, y: ((e.clientY - r.top) * h) / r.height };
  };
  const pressureOf = (e: React.PointerEvent | PointerEvent): number => (e.pointerType === "pen" ? (e.pressure > 0 ? e.pressure : 0.5) : 1);

  const capture = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* a pointer that is already gone */
    }
  };
  const handing = view.tool === "hand" || handHeld;
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "pen") penSeen.current = true;
    else if (e.pointerType === "touch" && penSeen.current) return; // palm rejection
    e.currentTarget.focus();
    if (e.button === 1 || (e.button === 0 && handing)) {
      e.preventDefault();
      capture(e);
      panning.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
      return;
    }
    if (e.button !== 0) return;
    capture(e);
    ctl.down({ ...toCanvas(e), pressure: pressureOf(e) }, { alt: e.altKey, shift: e.shiftKey });
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = panning.current;
    if (p) {
      setPan({ x: p.px + e.clientX - p.x, y: p.py + e.clientY - p.y });
      return;
    }
    if (!ctl.active) return;
    const native = e.nativeEvent;
    const events = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [native]) ctl.move({ ...toCanvas(ev), pressure: pressureOf(ev) }, { alt: e.altKey, shift: e.shiftKey });
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (panning.current) {
      panning.current = null;
      return;
    }
    ctl.up({ alt: e.altKey, shift: e.shiftKey });
  };

  const layerLabel = doc ? layerName(doc, view.layer) : "";
  const label = `Desk, frame ${frameIndex + 1} of ${doc?.frames.length ?? 0}, layer ${layerLabel}`;
  const zoomItems: MenuItemDef[] = (["fit", ...ZOOM_STEPS] as Zoom[]).map((s) => ({
    id: String(s),
    label: s === "fit" ? `Fit (${Math.round(fit * 100) / 100}×)` : `${s}×`,
    onSelect: () => S().patch({ zoom: s }),
  }));

  return (
    <div ref={setArea} className={styles.area} data-testid="desk-area">
      <div className={styles.shift} style={{ transform: `translate(${pan.x}px, ${pan.y}px)` }}>
        <div className={screen.bezel} style={{ width: dw + 20, height: dh + 20 }}>
          <div
            className={styles.picture}
            style={{ width: dw, height: dh, cursor: handing ? "grab" : view.tool === "eyedropper" ? "copy" : "crosshair" }}
            tabIndex={0}
            role="application"
            aria-label={label}
            aria-roledescription="drawing surface"
            data-testid="desk"
            data-tool={view.tool}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onContextMenu={(e) => e.preventDefault()}
          >
            <canvas ref={canvasRef} width={w} height={h} className={screen.canvas} />
            {overlay ? (
              <svg className={styles.overlay} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
                {overlay.kind === "lasso" ? (
                  <polyline points={overlay.pts.map((p) => `${p.x},${p.y}`).join(" ")} className={styles.ants} />
                ) : (
                  <rect x={overlay.r.x} y={overlay.r.y} width={overlay.r.w} height={overlay.r.h} className={styles.ants} />
                )}
              </svg>
            ) : null}
          </div>
        </div>
      </div>
      {hintText ? (
        <div className={styles.hint} role="status">
          {hintText}
        </div>
      ) : null}
      {hasSel ? <SelectionBar onMakeStamp={onMakeStamp} /> : null}
      <div className={styles.zoom}>
        <Menu tip="Zoom" icon="zoom-in" label={zoom === "fit" ? `Fit ${Math.round(z * 100) / 100}×` : `${zoom}×`} items={zoomItems} variant="default" align="start" />
        {!gl && w * h > 1280 * 720 ? <span className={styles.note}>Drawing is slower here: this computer can't use WebGL 2.</span> : null}
      </div>
    </div>
  );
}
