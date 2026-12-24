/**
 * Forge's runtime (Phase 28 Part B §B1): the light level on <html>, the
 * pointer's sheen position, and pausing animation while the page is hidden.
 * The vocabulary itself is CSS (`styles/forge.css`); these are the few things
 * that need script. Mounted once by the desktop (and OS windows).
 */
import { useEffect } from "react";
import { usePrefs, type LightLevel } from "@/desktop/prefs";

/** Class names of the light vocabulary (styles/forge.css). */
export const LIGHT = {
  chrome: "forge-chrome",
  sheen: "forge-sheen",
  pulse: "forge-pulse",
  run: "forge-run",
  flow: "forge-flow",
  flare: "forge-flare",
  rim: "forge-rim",
} as const;

/** The current light level, applied to <html data-light>. */
export function applyLightLevel(level: LightLevel, reduceMotion: boolean): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.light = level;
  if (reduceMotion) root.dataset.reduceMotion = "";
  else delete root.dataset.reduceMotion;
}

/** How far the pointer's light reaches (the gradient in styles/forge.css). */
const REACH_X = 420;
const REACH_Y = 300;

/** Plays a Flare on an element once (finished / arrived). */
export function flare(el: Element | null | undefined, color?: string): void {
  if (!(el instanceof HTMLElement)) return;
  if (color) el.style.setProperty("--flare-color", color);
  el.classList.remove(LIGHT.flare);
  // Force a reflow so re-adding the class restarts the animation.
  void el.offsetWidth;
  el.classList.add(LIGHT.flare);
  el.addEventListener("animationend", () => el.classList.remove(LIGHT.flare), { once: true });
}

/**
 * Keeps <html> in step with the light settings, writes the pointer position for
 * the sheen (at most once per frame, lively only, never under reduced motion)
 * and marks the page hidden so animations pause.
 */
export function useForge(): void {
  const level = usePrefs((s) => s.light);
  const reduce = usePrefs((s) => s.reduceMotion);

  useEffect(() => applyLightLevel(level, reduce), [level, reduce]);

  useEffect(() => {
    if (level !== "lively" || reduce) return;
    if (typeof window === "undefined" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const sheens = document.getElementsByClassName(LIGHT.sheen);
    const dark = (el: HTMLElement) => {
      el.style.removeProperty("--light-x");
      el.style.removeProperty("--light-y");
    };
    let raf = 0;
    let x = 0;
    let y = 0;
    const move = (e: PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        // Only the metal within the light's reach is told: on <html> every move of the
        // mouse worked out the style of everything on screen again.
        const near = [...sheens].map((el) => {
          const r = el.getBoundingClientRect();
          return r.width > 0 && x > r.left - REACH_X && x < r.right + REACH_X && y > r.top - REACH_Y && y < r.bottom + REACH_Y;
        });
        near.forEach((on, i) => {
          const el = sheens[i] as HTMLElement;
          if (on) {
            el.style.setProperty("--light-x", `${x}px`);
            el.style.setProperty("--light-y", `${y}px`);
          } else if (el.style.getPropertyValue("--light-x")) dark(el);
        });
      });
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      for (const el of [...sheens]) dark(el as HTMLElement);
    };
  }, [level, reduce]);

  useEffect(() => {
    const root = document.documentElement;
    const sync = () => {
      if (document.hidden) root.dataset.pageHidden = "";
      else delete root.dataset.pageHidden;
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
}
