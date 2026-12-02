/**
 * "Look closer" (docs/specs/picks-free.md §6): the inspected picture at full
 * resolution over the stage. An overlay filling its offset parent; it draws
 * only the visible source rectangle on a canvas (never a CSS-scaled full image),
 * so a 60 MP original pans smoothly. The view (zoom 0 = fit) lives in
 * `store.inspectView`, which the bridged pop-out mirrors.
 *
 * Keys: the store's `handleKey` owns them all except Space, which needs the
 * pointer. The component listens on `window` in the capture phase (so it runs
 * before the shell's bubble-phase listener), handles Space while the inspector
 * is open and stops the event there. The anchor is the last pointer position
 * over the picture (the box centre until the pointer has been there).
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import { Button, IconButton } from "@/components";
import { useElementSize } from "@/lib/useElementSize";
import { cachedThumb, loadThumb } from "@/lib/thumbs";
import { releaseImageUrl, wholeImageUrl } from "@/lib/wholeImage";
import { isFavorite } from "./labels";
import { PICKED, REJECTED, baseName } from "./logic";
import { placeOf } from "./order";
import { INSPECT_MAX_ZOOM, usePicks, type InspectView } from "./store";
import styles from "./Inspector.module.css";

// ---- view maths (pure) ----

/** Picture size (iw, ih) and box size (bw, bh), all in px. */
export interface Dims {
  iw: number;
  ih: number;
  bw: number;
  bh: number;
}

/** Screen px per picture px that fits the whole picture in the box. */
export function fitScale(d: Dims): number {
  if (d.iw <= 0 || d.ih <= 0 || d.bw <= 0 || d.bh <= 0) return 1;
  return Math.min(d.bw / d.iw, d.bh / d.ih);
}

/** The scale a view shows (zoom 0 = fit). */
export function effectiveScale(view: InspectView, d: Dims): number {
  return view.zoom > 0 ? view.zoom : fitScale(d);
}

export interface Rects {
  /** Source rectangle in picture px. */
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  /** Destination rectangle in box px. */
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

/** The part of the picture the box shows, and where it goes in the box; null when nothing is visible. */
export function visibleRect(view: InspectView, d: Dims): Rects | null {
  if (d.iw <= 0 || d.ih <= 0 || d.bw <= 0 || d.bh <= 0) return null;
  const s = effectiveScale(view, d);
  const left = view.cx * d.iw - d.bw / (2 * s);
  const top = view.cy * d.ih - d.bh / (2 * s);
  const sx = Math.max(0, left);
  const sy = Math.max(0, top);
  const sw = Math.min(d.iw, left + d.bw / s) - sx;
  const sh = Math.min(d.ih, top + d.bh / s) - sy;
  if (sw <= 0 || sh <= 0) return null;
  return { sx, sy, sw, sh, dx: (sx - left) * s, dy: (sy - top) * s, dw: sw * s, dh: sh * s };
}

const MIN_ZOOM = 1 / 64;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keeps the picture from leaving the box: centred along an axis where it is smaller than the box, edges can't pull inside otherwise. */
export function clampView(view: InspectView, d: Dims): InspectView {
  if (view.zoom === 0) return { zoom: 0, cx: 0.5, cy: 0.5 };
  const zoom = clamp(view.zoom, MIN_ZOOM, INSPECT_MAX_ZOOM);
  const axis = (c: number, img: number, box: number) => {
    const shown = img * zoom;
    if (img <= 0 || shown <= box) return 0.5;
    const half = box / (2 * shown);
    return clamp(c, half, 1 - half);
  };
  return { zoom, cx: axis(view.cx, d.iw, d.bw), cy: axis(view.cy, d.ih, d.bh) };
}

/** Zooms to `scale` keeping the picture point under the box point (px, py) where it is. At or below fit it returns to fit. */
export function zoomAbout(view: InspectView, d: Dims, scale: number, px: number, py: number): InspectView {
  const fit = fitScale(d);
  const target = clamp(scale, MIN_ZOOM, INSPECT_MAX_ZOOM);
  if (target <= fit * 1.0001) return { zoom: 0, cx: 0.5, cy: 0.5 };
  const s = effectiveScale(view, d);
  const ux = view.cx * d.iw + (px - d.bw / 2) / s;
  const uy = view.cy * d.ih + (py - d.bh / 2) / s;
  return clampView({ zoom: target, cx: (ux - (px - d.bw / 2) / target) / d.iw, cy: (uy - (py - d.bh / 2) / target) / d.ih }, d);
}

/**
 * Space and double-click: fit -> 100 % at the point (twice the fit scale when
 * the picture is smaller than the box, so it always gets closer), anything
 * else -> fit.
 */
export function toggleFit100(view: InspectView, d: Dims, px: number, py: number): InspectView {
  if (view.zoom !== 0) return { zoom: 0, cx: 0.5, cy: 0.5 };
  const fit = fitScale(d);
  return zoomAbout(view, d, fit >= 1 ? fit * 2 : 1, px, py);
}

/** Pans by a drag of (dx, dy) box px (the picture follows the pointer). At fit there is nothing to pan. */
export function panBy(view: InspectView, d: Dims, dx: number, dy: number): InspectView {
  if (view.zoom === 0) return view;
  return clampView({ zoom: view.zoom, cx: view.cx - dx / (view.zoom * d.iw), cy: view.cy - dy / (view.zoom * d.ih) }, d);
}

/** The viewport as fractions (0..1) of the picture, for the navigator. */
export function navigatorRect(view: InspectView, d: Dims): { x: number; y: number; w: number; h: number } {
  const s = effectiveScale(view, d);
  const w = Math.min(1, d.bw / (s * d.iw));
  const h = Math.min(1, d.bh / (s * d.ih));
  return { x: clamp(view.cx - w / 2, 0, 1 - w), y: clamp(view.cy - h / 2, 0, 1 - h), w, h };
}

/** A click or drag at fractions (fx, fy) of the navigator centres the view there. */
export function navigatorCentre(view: InspectView, d: Dims, fx: number, fy: number): InspectView {
  const zoom = view.zoom === 0 ? fitScale(d) : view.zoom;
  return clampView({ zoom, cx: clamp(fx, 0, 1), cy: clamp(fy, 0, 1) }, d);
}

/**
 * The picture's pixel size for the view maths: the original's when decoded,
 * else the document's `w × h` when it matches the thumbnail's shape, else the
 * thumbnail's own (so zooming before the original arrives doesn't jump).
 */
export function pictureSize(item: { w?: number; h?: number } | undefined, thumb: { naturalWidth: number; naturalHeight: number } | null, full: { naturalWidth: number; naturalHeight: number } | null): { w: number; h: number } {
  if (full && full.naturalWidth > 0) return { w: full.naturalWidth, h: full.naturalHeight };
  const w = item?.w ?? 0;
  const h = item?.h ?? 0;
  if (thumb && thumb.naturalWidth > 0 && thumb.naturalHeight > 0) {
    if (w > 0 && h > 0 && Math.abs(w / h - thumb.naturalWidth / thumb.naturalHeight) < 0.02) return { w, h };
    return { w: thumb.naturalWidth, h: thumb.naturalHeight };
  }
  return { w: 0, h: 0 };
}

// ---- images ----

function decode(url: string, onLoad: (img: HTMLImageElement) => void): () => void {
  const img = new Image();
  let off = false;
  img.onload = () => {
    if (!off) onLoad(img);
  };
  img.src = url;
  return () => {
    off = true;
    img.onload = null;
  };
}

/** The thumbnail (at once, or when it arrives) and the original, as decoded images. */
function useInspectImages(path: string): { thumb: HTMLImageElement | null; full: HTMLImageElement | null; thumbUrl: string } {
  const [thumb, setThumb] = useState<HTMLImageElement | null>(null);
  const [full, setFull] = useState<HTMLImageElement | null>(null);
  const [thumbUrl, setThumbUrl] = useState("");
  useEffect(() => {
    let off = false;
    let made = "";
    const stop: Array<() => void> = [];
    setThumb(null);
    setFull(null);
    const quick = cachedThumb(path, 1024) ?? "";
    setThumbUrl(quick);
    if (quick) stop.push(decode(quick, setThumb));
    else
      void loadThumb(path, 1024, "", () => off).then((u) => {
        if (off || !u) return;
        setThumbUrl(u);
        stop.push(decode(u, setThumb));
      });
    void wholeImageUrl(path).then(
      (u) => {
        if (off) return releaseImageUrl(u);
        made = u;
        stop.push(decode(u, setFull));
      },
      () => undefined,
    );
    return () => {
      off = true;
      stop.forEach((f) => f());
      if (made) releaseImageUrl(made);
    };
  }, [path]);
  return { thumb, full, thumbUrl };
}

const HIDE_MS = 2000;

export function Inspector() {
  const open = usePicks((s) => s.inspect >= 0 && s.doc !== null);
  return open ? <InspectorBody /> : null;
}

function InspectorBody() {
  const inspect = usePicks((s) => s.inspect);
  const list = usePicks((s) => s.inspectList);
  const view = usePicks((s) => s.inspectView);
  const doc = usePicks((s) => s.doc);
  const item = doc?.items[inspect];
  const path = item?.path ?? "";
  const { thumb, full, thumbUrl } = useInspectImages(path);

  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const { width: bw, height: bh } = useElementSize(box);
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const [chrome, setChrome] = useState(true);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const anchor = useRef<{ x: number; y: number } | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const shown = full ?? thumb;
  const size = pictureSize(item, thumb, full);
  const dims: Dims = { iw: size.w, ih: size.h, bw, bh };
  const dimsRef = useRef(dims);
  dimsRef.current = dims;
  const fullReady = full !== null;
  // Zoom and pan work as soon as the size is known (the thumbnail is drawn scaled up until the original arrives).
  const ready = !!shown && size.w > 0 && size.h > 0;
  const readyRef = useRef(ready);
  readyRef.current = ready;

  // Chrome shows on any move or key, and hides after 2 s of nothing.
  const poke = () => {
    setChrome(true);
    if (hideTimer.current) clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setChrome(false), HIDE_MS);
  };
  useEffect(() => {
    poke();
    const onKey = () => poke();
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  const setView = (v: InspectView) => usePicks.getState().setInspectView(v);

  // A zoom at or below fit (the "-" key from the store, which can't know the fit scale) is fit.
  const fitNow = fitScale(dims);
  const zoomNow = usePicks((st) => st.inspectView.zoom);
  useEffect(() => {
    if (ready && zoomNow > 0 && zoomNow <= fitNow * 1.0001) setView({ zoom: 0, cx: 0.5, cy: 0.5 });
  }, [ready, zoomNow, fitNow]);

  // Space: fit <-> 100 % around the pointer. Capture phase + stopPropagation keeps the store's key map out of it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== " " || e.ctrlKey || e.altKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      e.preventDefault();
      e.stopPropagation();
      if (!readyRef.current) return;
      const d = dimsRef.current;
      const a = anchor.current ?? { x: d.bw / 2, y: d.bh / 2 };
      setView(toggleFit100(usePicks.getState().inspectView, d, a.x, a.y));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // The picture after this one: its thumbnail is cached before the arrow is pressed.
  useEffect(() => {
    if (list.length < 2 || !doc) return;
    const at = list.indexOf(inspect);
    const next = doc.items[list[(at + 1) % list.length] ?? -1];
    if (next && next.path !== path) void loadThumb(next.path, 1024);
  }, [inspect, list, doc, path]);

  // Draw the visible part at device resolution (no 2-D context in jsdom, and no size: nothing to do).
  useEffect(() => {
    const c = canvas.current;
    if (!c || !shown || bw <= 0 || bh <= 0) return;
    const raf = requestAnimationFrame(() => {
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(bw * dpr);
      const h = Math.round(bh * dpr);
      if (c.width !== w) c.width = w;
      if (c.height !== h) c.height = h;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      const r = visibleRect(view, dims);
      if (!r) return;
      ctx.imageSmoothingEnabled = effectiveScale(view, dims) <= 2;
      ctx.imageSmoothingQuality = "high";
      // `shown` may be the thumbnail: its pixels are a scaled copy of the picture's.
      const kx = shown.naturalWidth / dims.iw;
      const ky = shown.naturalHeight / dims.ih;
      ctx.drawImage(shown, r.sx * kx, r.sy * ky, r.sw * kx, r.sh * ky, r.dx * dpr, r.dy * dpr, r.dw * dpr, r.dh * dpr);
    });
    return () => cancelAnimationFrame(raf);
  }, [shown, view, bw, bh]); // eslint-disable-line react-hooks/exhaustive-deps

  const local = (e: { clientX: number; clientY: number }) => {
    const r = box?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const onWheel = (e: ReactWheelEvent) => {
    if (!ready) return;
    const p = local(e);
    anchor.current = p;
    const s = effectiveScale(view, dims);
    setView(zoomAbout(view, dims, s * Math.pow(1.25, -clamp(e.deltaY, -300, 300) / 100), p.x, p.y));
  };
  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !ready) return;
    drag.current = { x: e.clientX, y: e.clientY };
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    anchor.current = local(e);
    const d0 = drag.current;
    if (!d0) return;
    drag.current = { x: e.clientX, y: e.clientY };
    setView(panBy(usePicks.getState().inspectView, dims, e.clientX - d0.x, e.clientY - d0.y));
  };
  const onUp = () => {
    drag.current = null;
    setDragging(false);
  };

  const navView = (el: HTMLElement, e: { clientX: number; clientY: number }) => {
    const r = el.getBoundingClientRect();
    setView(navigatorCentre(usePicks.getState().inspectView, dims, (e.clientX - r.left) / (r.width || 1), (e.clientY - r.top) / (r.height || 1)));
  };

  const navW = useMemo(() => {
    const ar = dims.iw > 0 && dims.ih > 0 ? dims.iw / dims.ih : 1.5;
    return ar >= 1 ? 140 : Math.round(110 * ar);
  }, [dims.iw, dims.ih]);

  if (!item) return null;
  const s = usePicks.getState();
  const name = item.camera || baseName(item.path);
  const at = list.indexOf(inspect);
  const place = doc ? placeOf(doc, inspect) : -1;
  const scale = effectiveScale(view, dims);
  const zoomed = view.zoom !== 0 && scale > fitScale(dims) * 1.0001;
  const nav = zoomed && shown ? navigatorRect(view, dims) : null;
  const sizeText = size.w > 0 ? `${size.w} × ${size.h}` : "";
  const readout = view.zoom === 0 ? "Fit" : `${Math.round(scale * 100)} %`;
  const stars = item.stars;

  return (
    <div className={styles.root} role="dialog" aria-label="Look closer" data-testid="inspector" data-chrome={chrome ? "" : undefined} onPointerMove={poke}>
      <div
        ref={setBox}
        className={styles.box}
        data-dragging={dragging ? "" : undefined}
        data-zoomed={zoomed ? "" : undefined}
        data-testid="inspector-box"
        onWheel={onWheel}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={() => {
          anchor.current = null;
        }}
        onDoubleClick={(e) => {
          if (!ready) return;
          const p = local(e);
          setView(toggleFit100(usePicks.getState().inspectView, dims, p.x, p.y));
        }}
      >
        <canvas ref={canvas} className={styles.canvas} style={{ width: bw, height: bh }} />
        {!fullReady && shown && <span className={styles.loading}>Loading full size…</span>}
      </div>

      <div className={styles.top}>
        <span className={styles.name} data-tip={item.path}>
          {name}
        </span>
        <span className={styles.meta} data-testid="inspector-count">
          {at + 1} of {list.length}
        </span>
        {sizeText && <span className={styles.meta}>{sizeText}</span>}
        {place >= 0 && <span className={styles.meta}>#{place + 1} in your order</span>}
        <span className={styles.spacer} />
        <IconButton icon="x" label="Close" kbd="Esc" size="sm" onClick={() => s.closeInspect()} />
      </div>

      {list.length > 1 && (
        <>
          <IconButton className={`${styles.side} ${styles.sideLeft}`} icon="chevron-left" label="Previous picture" kbd="←" onClick={() => usePicks.getState().inspectStep(-1)} />
          <IconButton className={`${styles.side} ${styles.sideRight}`} icon="chevron-right" label="Next picture" kbd="→" onClick={() => usePicks.getState().inspectStep(1)} />
        </>
      )}

      {nav && thumbUrl && (
        <div
          className={styles.nav}
          style={{ width: navW, aspectRatio: `${dims.iw} / ${dims.ih}` }}
          data-testid="inspector-nav"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture?.(e.pointerId);
            navView(e.currentTarget, e);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 1) navView(e.currentTarget, e);
          }}
        >
          <img className={styles.navImg} src={thumbUrl} alt="" draggable={false} />
          <span className={styles.navRect} style={{ left: `${nav.x * 100}%`, top: `${nav.y * 100}%`, width: `${nav.w * 100}%`, height: `${nav.h * 100}%` }} />
        </div>
      )}

      <div className={styles.bottom} role="toolbar" aria-label="Picture controls">
        <IconButton icon="maximize-2" label="Fit" size="sm" pressed={view.zoom === 0} onClick={() => setView({ zoom: 0, cx: 0.5, cy: 0.5 })} />
        <Button
          size="sm"
          variant="ghost"
          aria-disabled={!ready || undefined}
          data-tip="Show at 100 %: one picture pixel per screen pixel"
          onClick={() => ready && setView(zoomAbout(usePicks.getState().inspectView, dims, 1, dims.bw / 2, dims.bh / 2))}
        >
          100 %
        </Button>
        <span className={styles.readout} data-testid="inspector-zoom">
          {readout}
        </span>
        <span className={styles.sep} />
        <Button size="sm" variant={item.state === PICKED ? "primary" : "secondary"} icon="check" aria-pressed={item.state === PICKED} data-tip="Pick" data-tip-kbd="P" onClick={() => s.togglePick([inspect])}>
          Pick
        </Button>
        <Button size="sm" variant={item.state === REJECTED ? "danger" : "secondary"} icon="x" aria-pressed={item.state === REJECTED} data-tip="Reject" data-tip-kbd="X" onClick={() => s.toggleReject([inspect])}>
          Reject
        </Button>
        <IconButton icon="heart" label={isFavorite(item) ? "Remove from Favorites" : "Favorite"} kbd="F" size="sm" pressed={isFavorite(item)} className={isFavorite(item) ? styles.favOn : undefined} onClick={() => s.toggleLabelOn([inspect], "fav")} />
        <Button size="sm" variant="ghost" icon="tag" data-tip="Labels" data-tip-kbd="T" onClick={() => s.openLabelMenu([inspect])}>
          Labels…
        </Button>
        <span className={styles.stars} role="group" aria-label="Stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              className={styles.star}
              data-on={n <= stars ? "" : undefined}
              aria-label={`${n} ${n === 1 ? "star" : "stars"}`}
              aria-pressed={n === stars}
              data-tip={n === stars ? `${n} ${n === 1 ? "star" : "stars"}: click again to clear` : `${n} ${n === 1 ? "star" : "stars"}`}
              data-tip-kbd={String(n)}
              onClick={() => s.starsAt(inspect, n === stars ? 0 : n)}
            >
              {n <= stars ? "★" : "☆"}
            </button>
          ))}
        </span>
      </div>
    </div>
  );
}
