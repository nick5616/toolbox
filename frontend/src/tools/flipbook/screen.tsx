/**
 * The two screens' shared pieces: the compositor-backed canvas hook and the
 * bezel that centres a screen in its area at the flipbook's aspect ratio.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Compositor } from "@/flipbook/types";
import { useElementSize } from "@/lib/useElementSize";
import { cx } from "@/components/cx";
import { engine } from "./engine";
import styles from "./screen.module.css";

/** Bezel (`--fb-bezel-width`) plus inset (`--fb-screen-inset`), both sides, in px. */
export const SCREEN_PAD = 2 * (10 + 6);

export interface CompositorCanvas {
  /** Attach to the <canvas>: a callback ref (with `.current`), so a canvas that mounts late still gets its compositor. */
  canvasRef: ((el: HTMLCanvasElement | null) => void) & { current: HTMLCanvasElement | null };
  comp: RefObject<Compositor | null>;
  /** Changes whenever the compositor is (re)made or its palette changed: redraw when it does. */
  ready: number;
  /** True when the WebGL compositor is in use. */
  gl: boolean;
}

/** A canvas with a compositor at the flipbook's size, palette kept current. */
export function useCompositorCanvas(w: number, h: number, paper: string, inks: readonly string[]): CompositorCanvas {
  const [el, setEl] = useState<HTMLCanvasElement | null>(null);
  const canvasRef = useMemo(() => {
    const fn = ((c: HTMLCanvasElement | null) => {
      fn.current = c;
      setEl(c);
    }) as CompositorCanvas["canvasRef"];
    fn.current = null;
    return fn;
  }, []);
  const comp = useRef<Compositor | null>(null);
  const [ready, setReady] = useState(0);
  const [gl, setGl] = useState(false);
  const palette = useRef({ paper, inks });
  palette.current = { paper, inks };

  useEffect(() => {
    const c = el;
    if (!c || w <= 0 || h <= 0) return;
    let made: ReturnType<typeof engine.createCompositor> | null = null;
    try {
      made = engine.createCompositor(c, w, h);
    } catch {
      made = null;
    }
    comp.current = made?.compositor ?? null;
    made?.compositor.setPalette(palette.current.paper, palette.current.inks);
    setGl(made?.gl ?? false);
    setReady((n) => n + 1);
    return () => {
      made?.compositor.dispose();
      comp.current = null;
    };
  }, [el, w, h]);

  // Keyed by value: a caller that builds a fresh `[]` every render must not loop.
  const paletteKey = `${paper}|${inks.join(",")}`;
  useEffect(() => {
    comp.current?.setPalette(palette.current.paper, palette.current.inks);
    setReady((n) => n + 1);
  }, [paletteKey]);

  return { canvasRef, comp, ready, gl };
}

export interface ScreenSize {
  width: number;
  height: number;
  /** Display pixels per canvas pixel. */
  zoom: number;
}

export function fitInto(areaW: number, areaH: number, w: number, h: number, whole: boolean): ScreenSize {
  const aw = Math.max(0, areaW - SCREEN_PAD);
  const ah = Math.max(0, areaH - SCREEN_PAD);
  if (aw <= 0 || ah <= 0 || w <= 0 || h <= 0) return { width: 0, height: 0, zoom: 1 };
  let z = Math.min(aw / w, ah / h);
  if (whole && z >= 1) z = Math.floor(z);
  return { width: Math.floor(w * z), height: Math.floor(h * z), zoom: z };
}

export interface ScreenProps {
  w: number;
  h: number;
  /** Whole-pixel zoom when the area is big enough (the Desk). */
  whole?: boolean;
  className?: string;
  /** The area's accessible name is on the child; this is for tests and styling. */
  testId?: string;
  children: (size: ScreenSize) => ReactNode;
}

/** A screen: the picture centred in its area, with the rounded bezel around it. */
export function Screen({ w, h, whole, className, testId, children }: ScreenProps) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const area = useElementSize(el);
  const size = fitInto(area.width, area.height, w, h, !!whole);
  return (
    <div ref={setEl} className={cx(styles.area, className)} data-testid={testId}>
      {size.width > 0 ? (
        <div className={styles.bezel} style={{ width: size.width + 2 * 10, height: size.height + 2 * 10 }}>
          <div className={styles.picture} style={{ width: size.width, height: size.height }}>
            {children(size)}
          </div>
        </div>
      ) : null}
    </div>
  );
}
