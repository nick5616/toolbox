/**
 * The picture, and the loop that draws it. It draws only while it can be seen,
 * follows the window's size and pixel ratio, holds the pointer through a drag
 * and hands arrow keys to the scene while it has focus.
 */
import { useEffect, useRef, useState } from "react";
import { useAppWindow } from "@/desktop/window/context";
import type { EffectController } from "./controller";
import type { Scene, ScenePointer } from "./types";

/** A scene may also say a line about what is under the pointer. */
export type CaptionScene = Scene & { caption?(): string; cursor?(): string };

const HZ = 60;
const KEEP = 20 * HZ;
const BANDS = { rms: 0, low: 1, mid: 2, high: 3 } as const;

export function useReducedMotion(): boolean {
  const q = typeof window !== "undefined" && typeof window.matchMedia === "function" ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  const [on, setOn] = useState(q?.matches ?? false);
  useEffect(() => {
    if (!q) return;
    const f = () => setOn(q.matches);
    q.addEventListener?.("change", f);
    return () => q.removeEventListener?.("change", f);
  }, [q]);
  return on;
}

export interface SceneCanvasProps {
  controller: EffectController;
  className?: string;
  label: string;
  /** Called with the scene's caption when it changes. */
  onCaption?(text: string): void;
  /** The picture was touched (a host may want to start playing). */
  onTouch?(): void;
}

export function SceneCanvas({ controller, className, label, onCaption, onTouch }: SceneCanvasProps) {
  const holder = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const win = useAppWindow();
  const hidden = win?.visible === false;
  const [failed, setFailed] = useState("");
  const caption = useRef(onCaption);
  caption.current = onCaption;
  const touch = useRef(onTouch);
  touch.current = onTouch;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const wake = useRef<() => void>(() => undefined);

  useEffect(() => {
    wake.current();
  }, [hidden]);

  useEffect(() => {
    const box = holder.current;
    if (!box) return;
    // a canvas of its own each time: a disposed WebGL context can't come back
    const canvas = document.createElement("canvas");
    canvas.tabIndex = 0;
    canvas.setAttribute("role", "application");
    canvas.setAttribute("aria-label", label);
    canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;outline:none";
    box.prepend(canvas);
    setFailed("");

    let scene: CaptionScene | null = null;
    let gone = false;
    let raf = 0;
    let last = 0;
    let onScreen = true;
    let said = "";
    const ring = [new Float32Array(KEEP), new Float32Array(KEEP), new Float32Array(KEEP), new Float32Array(KEEP)] as const;
    let head = 0;
    let carry = 0;
    const empty = new Float32Array(128);
    let lastT = -1;

    const size = () => {
      const r = box.getBoundingClientRect();
      if (!scene || r.width < 2 || r.height < 2) return;
      scene.resize(Math.round(r.width), Math.round(r.height), Math.min(2, window.devicePixelRatio || 1));
    };

    const draw = (now: number) => {
      raf = 0;
      if (gone || !scene) return;
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / HZ;
      last = now;
      const clock = controller.clock();
      const levels = controller.levels();
      // remember the input so the picture can look back 20 s
      carry += clock.playing && clock.t !== lastT ? dt * HZ : 0;
      lastT = clock.t;
      while (carry >= 1) {
        carry -= 1;
        head = (head + 1) % KEEP;
        ring[0][head] = levels.in.rms;
        ring[1][head] = levels.in.low;
        ring[2][head] = levels.in.mid;
        ring[3][head] = levels.in.high;
      }
      scene.frame({
        t: clock.t,
        dt,
        playing: clock.playing,
        beat: clock.beat,
        bpm: clock.bpm,
        in: levels.in,
        out: levels.out,
        meters: controller.meters() ?? empty,
        ago(band, secondsAgo) {
          const back = Math.max(0, Math.min(KEEP - 2, secondsAgo * HZ));
          const i = Math.floor(back);
          const f = back - i;
          const a = ring[BANDS[band]];
          return a[(head - i + KEEP) % KEEP]! * (1 - f) + a[(head - i - 1 + KEEP * 2) % KEEP]! * f;
        },
      });
      const c = scene.caption?.() ?? "";
      if (c !== said) {
        said = c;
        caption.current?.(c);
      }
      tick();
    };
    const tick = () => {
      if (!raf && !gone && scene && onScreen && !hiddenRef.current && !document.hidden) raf = requestAnimationFrame(draw);
    };
    wake.current = () => {
      last = 0;
      tick();
    };

    const host = controller.sceneHost(reduced);
    controller.effect
      .loadScene()
      .then((make) => {
        if (gone) return;
        scene = make(canvas, host);
        size();
        tick();
      })
      .catch((e: unknown) => {
        if (!gone) setFailed(e instanceof Error ? e.message : "The picture didn't load");
      });

    const at = (e: PointerEvent | WheelEvent, kind: ScenePointer["kind"], dx: number, dy: number, wheel = 0): boolean => {
      if (!scene) return false;
      const r = canvas.getBoundingClientRect();
      return scene.pointer({
        kind,
        x: (e.clientX - r.left) / r.width,
        y: (e.clientY - r.top) / r.height,
        dx: dx / r.width,
        dy: dy / r.height,
        pressure: "pressure" in e ? e.pressure : 0,
        shift: e.shiftKey,
        wheel,
      });
    };
    let held = false;
    let px = 0;
    let py = 0;
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      canvas.focus({ preventScroll: true });
      canvas.setPointerCapture?.(e.pointerId);
      held = true;
      px = e.clientX;
      py = e.clientY;
      touch.current?.();
      canvas.style.cursor = at(e, "down", 0, 0) ? "grabbing" : "default";
      wake.current();
    };
    const move = (e: PointerEvent) => {
      const dx = held ? e.clientX - px : 0;
      const dy = held ? e.clientY - py : 0;
      px = e.clientX;
      py = e.clientY;
      const taken = at(e, held ? "move" : "hover", dx, dy);
      if (!held) canvas.style.cursor = scene?.cursor?.() ?? (taken ? "grab" : "default");
    };
    const up = (e: PointerEvent) => {
      if (!held) return;
      held = false;
      at(e, "up", 0, 0);
      canvas.style.cursor = "grab";
    };
    const wheel = (e: WheelEvent) => {
      if (at(e, "wheel", 0, 0, Math.sign(e.deltaY))) e.preventDefault();
    };
    const key = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (scene?.key?.(e.key, e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        touch.current?.();
        wake.current();
      }
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    canvas.addEventListener("keydown", key); // the picture's own keys, while it has focus

    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(size) : null;
    ro?.observe(box);
    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver((es) => {
            onScreen = es.some((x) => x.isIntersecting);
            if (onScreen) wake.current();
          })
        : null;
    io?.observe(box);
    const vis = () => wake.current();
    document.addEventListener("visibilitychange", vis);

    return () => {
      gone = true;
      if (raf) cancelAnimationFrame(raf);
      ro?.disconnect();
      io?.disconnect();
      document.removeEventListener("visibilitychange", vis);
      scene?.dispose();
      canvas.remove();
    };
  }, [controller, reduced, label]);

  return (
    <div ref={holder} className={className}>
      {failed ? <p role="alert">{failed}</p> : null}
    </div>
  );
}
